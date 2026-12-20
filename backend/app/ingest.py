"""Veri yükleme: kaynaklardan çekip veritabanına yazar. Her işlem tekrar çalıştırılabilir."""
import re
from datetime import date, datetime, timedelta

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from .data import sec, yahoo
from .data.currency import FxTable, detect_reporting_currency
from .data.http import FetchError
from .data.universe import us_common_stocks, yahoo_symbol
from .models import CorporateAction, FinancialFact, FxRate, MacroPoint, PriceBar, Security

FX_PAIRS = {"USD": "TRY=X", "EUR": "EURTRY=X"}
MACRO_SERIES = {"US10Y": "^TNX"}   # ABD 10 yıllık tahvil faizi (%): iskonto oranının risksiz bileşeni


def log(msg: str) -> None:
    print(msg, flush=True)


# ---------------------------------------------------------------- kurlar
def load_fx(s: Session) -> None:
    for ccy, ysym in FX_PAIRS.items():
        rows = yahoo.fx_history(ysym)
        s.execute(delete(FxRate).where(FxRate.base == ccy, FxRate.quote == "TRY"))
        s.execute(insert(FxRate), [{"base": ccy, "quote": "TRY", "day": d, "rate": r} for d, r in rows])
        log(f"  kur {ccy}/TRY: {len(rows)} gün ({rows[0][0]} → {rows[-1][0]}, son {rows[-1][1]:.4f})")
    for key, ysym in MACRO_SERIES.items():
        rows = yahoo.fx_history(ysym)
        s.execute(delete(MacroPoint).where(MacroPoint.key == key))
        s.execute(insert(MacroPoint), [{"key": key, "day": d, "value": v} for d, v in rows])
        log(f"  {key}: {len(rows)} gün, son {rows[-1][1]:.3f}")
    s.commit()


def fx_table(s: Session) -> FxTable:
    series: dict[str, list] = {}
    for r in s.scalars(select(FxRate).where(FxRate.quote == "TRY")):
        series.setdefault(r.base, []).append((r.day, r.rate))
    return FxTable(series)


# ---------------------------------------------------------------- hisseler
def upsert_security(s: Session, symbol: str, market: str, **fields) -> Security:
    sec_row = s.scalars(select(Security).where(Security.symbol == symbol)).one_or_none()
    if sec_row is None:
        sec_row = Security(symbol=symbol, market=market, yahoo_symbol=yahoo_symbol(symbol, market),
                           price_currency="TRY" if market == "BIST" else "USD")
        s.add(sec_row)
    for k, v in fields.items():
        if v is not None:
            setattr(sec_row, k, v)
    s.flush()
    return sec_row


def load_us_universe(s: Session) -> int:
    """Tüm ABD hisselerini (yalnızca ad/borsa) listeye ekler; veri çekmez."""
    stocks = us_common_stocks()
    for st in stocks:
        upsert_security(s, st["symbol"], "US", name=st["name"], exchange=st["exchange"])
    s.commit()
    return len(stocks)


def load_prices(s: Session, security: Security) -> int:
    try:
        data = yahoo.daily_bars(security.yahoo_symbol)
    except FetchError as e:
        if "HTTP 404" not in str(e):
            raise
        data = {"bars": []}  # sembol Yahoo'da yok (kod değişmiş veya işlem görmüyor)
    bars = data["bars"]
    if not bars:
        security.is_active = False
        _note(security, "Yahoo'dan fiyat gelmedi; pasife alındı")
        s.commit()
        return 0
    s.execute(delete(PriceBar).where(PriceBar.security_id == security.id))
    s.execute(insert(PriceBar), [{**b, "security_id": security.id} for b in bars])
    s.execute(delete(CorporateAction).where(CorporateAction.security_id == security.id))
    actions = {(a["kind"], a["day"]): a for a in
               [{"kind": "split", "day": x["day"], "value": x["ratio"]} for x in data.get("splits", [])]
               + [{"kind": "dividend", "day": x["day"], "value": x["amount"]} for x in data.get("dividends", [])]}
    if actions:
        s.execute(insert(CorporateAction), [{**a, "security_id": security.id} for a in actions.values()])
    security.name = security.name or data.get("name")
    security.exchange = security.exchange or data.get("exchange")
    if data.get("currency"):
        security.price_currency = data["currency"]
    security.last_price, security.last_price_date = bars[-1]["close"], bars[-1]["day"]
    security.prices_updated_at = datetime.utcnow()
    security.is_active = True
    s.commit()
    return len(bars)


REFRESH_AFTER_HOURS = 12


def ensure_prices(s: Session, symbol: str, now: datetime | None = None) -> Security | None:
    """İstek üzerine fiyat: hisse veritabanında yoksa ve sembol dizinindeyse eklenir; fiyatı hiç
    yüklenmemişse veya REFRESH_AFTER_HOURS'tan eskiyse Yahoo'dan yüklenir. Ağ hatasında eldeki
    kayıt döner (yoksa None). Dizinde olmayan kod eklenmez (rastgele kayıt açılmasın)."""
    from .directory import lookup
    sym = symbol.upper()
    sec_row = s.scalars(select(Security).where(Security.symbol == sym)).one_or_none()
    if sec_row is None:
        hit = lookup(sym)
        if hit is None:
            return None
        sec_row = upsert_security(s, sym, hit[0], name=hit[2])
        s.commit()
    now = now or datetime.utcnow()
    stale = sec_row.prices_updated_at is None or (now - sec_row.prices_updated_at).total_seconds() > REFRESH_AFTER_HOURS * 3600
    if stale and sec_row.is_active:
        try:
            load_prices(s, sec_row)
        except FetchError:
            s.rollback()
    return sec_row


# ---------------------------------------------------------------- finansallar
def _write_facts(s: Session, security: Security, rows: list[dict], fx: FxTable) -> int:
    quarterly = [r for r in rows if r["metric"].startswith("q_")]
    rows = _add_derived([r for r in rows if not r["metric"].startswith("q_")]) + quarterly
    s.execute(delete(FinancialFact).where(FinancialFact.security_id == security.id))
    payload = []
    for r in rows:
        if r["metric"].startswith("q_"):   # çeyrek akışı: yalnızca o çeyreğin ortalama kuru
            start, end, ccy = r["period_end"] - timedelta(days=91), r["period_end"], r.get("currency")
            to_try, usd_try = fx.to_try_avg(ccy, start, end), fx.to_try_avg("USD", start, end)
            v_try = r["value"] * to_try if to_try else None
            v_usd = r["value"] if ccy == "USD" else (v_try / usd_try if v_try is not None and usd_try else None)
        else:
            v_usd, v_try = fx.convert(r["metric"], r["value"], r.get("currency"), r["period_end"])
        payload.append({
            "security_id": security.id, "metric": r["metric"], "period_end": r["period_end"],
            "fiscal_year": r["fiscal_year"], "value": r["value"], "currency": r.get("currency"),
            "value_usd": v_usd, "value_try": v_try, "source": r["source"],
            "source_tag": r.get("tag"), "filed": r.get("filed"), "quality_flag": r.get("quality_flag"),
        })
    if payload:
        s.execute(insert(FinancialFact), payload)
    security.financials_updated_at = datetime.utcnow()
    s.commit()
    return len(payload)


def _add_derived(rows: list[dict]) -> list[dict]:
    """Eksik ama hesaplanabilen kalemler: serbest nakit akışı, toplam borç, toplam yükümlülük."""
    idx = {(r["metric"], r["period_end"]): r for r in rows}
    ends = sorted({r["period_end"] for r in rows})
    extra = []

    def val(m, d):
        r = idx.get((m, d))
        return r["value"] if r else None

    for d in ends:
        base = next(r for r in rows if r["period_end"] == d)
        common = {"period_end": d, "fiscal_year": base["fiscal_year"], "source": "derived"}
        ccy = next((r.get("currency") for r in rows if r["period_end"] == d and r.get("currency")), None)
        ocf, capex = val("operating_cash_flow", d), val("capex", d)
        if ("free_cash_flow", d) not in idx and ocf is not None and capex is not None:
            extra.append({**common, "metric": "free_cash_flow", "value": ocf + capex, "currency": ccy,
                          "tag": "operating_cash_flow + capex"})
        parts = [val(m, d) for m in ("long_term_debt", "current_debt", "short_term_borrowings")]
        if ("total_debt", d) not in idx and any(p is not None for p in parts):
            extra.append({**common, "metric": "total_debt", "value": sum(p or 0 for p in parts),
                          "currency": ccy, "tag": "long_term_debt + current_debt + short_term_borrowings"})
        op, da = val("operating_income", d), val("depreciation_amortization", d)
        pt, ie = val("pretax_income", d), val("interest_expense", d)
        if ("ebitda", d) not in idx and da is not None:
            if op is not None:
                extra.append({**common, "metric": "ebitda", "value": op + abs(da), "currency": ccy,
                              "tag": "operating_income + depreciation_amortization"})
            elif pt is not None and ie is not None:  # esas faaliyet kârını raporlamayanlar (XOM, JNJ)
                extra.append({**common, "metric": "ebitda", "value": pt + abs(ie) + abs(da), "currency": ccy,
                              "tag": "pretax_income + interest_expense + depreciation_amortization"})
        assets, equity = val("total_assets", d), val("equity", d)
        if ("total_liabilities", d) not in idx and assets is not None and equity is not None:
            extra.append({**common, "metric": "total_liabilities", "value": assets - equity,
                          "currency": ccy, "tag": "total_assets - equity"})
    return rows + extra


def load_financials_us(s: Session, security: Security, cik_map: dict[str, str], fx: FxTable) -> int:
    # Güncel SEC listesi önce gelir: şirket yeni CIK almış olabilir (ör. holding yapısına geçiş).
    cik = cik_map.get(security.symbol) or security.cik
    if not cik:
        _note(security, "SEC CIK numarası bulunamadı; finansallar yüklenmedi")
        s.commit()
        return 0
    rows, facts = sec.merged_annual_facts(cik)
    security.cik = cik
    entity = facts.get("entityName", "")
    if security.name and not _names_match(entity, security.name):
        _note(security, f"SEC şirket adı ({entity}) liste adıyla uyuşmuyor; CIK'i doğrulayın")
    for r in rows:
        r["source"] = "sec"
        if r["metric"] == "capex":  # Yahoo ile aynı işaret: yatırım harcaması negatif
            r["value"] = -abs(r["value"])
    ccys = {r["currency"] for r in rows if r.get("currency")}
    security.reporting_currency = "USD" if ccys <= {"USD"} else ",".join(sorted(ccys))
    security.reporting_currency_source = "label"
    security.shares_outstanding = sec.latest_shares_outstanding(facts) or security.shares_outstanding
    return _write_facts(s, security, rows, fx)


def load_financials_bist(s: Session, security: Security, fx: FxTable) -> int:
    raw = yahoo.annual_fundamentals(security.yahoo_symbol)
    if not raw:
        _note(security, "Yahoo'dan finansal veri gelmedi")
        s.commit()
        return 0
    monetary_labels = [r["label_currency"] for r in raw
                       if r["metric"] not in ("shares_diluted", "shares_outstanding")]
    ccy, src, note = detect_reporting_currency(security.symbol, monetary_labels, default="TRY")
    security.reporting_currency, security.reporting_currency_source = ccy, src
    if note:
        _note(security, note)
    flag = "currency_inferred" if src == "inferred" and note else None
    rows = []
    for r in raw:
        monetary = r["metric"] not in ("shares_diluted", "shares_outstanding")
        rows.append({
            "metric": r["metric"], "period_end": r["period_end"], "fiscal_year": r["period_end"].year,
            "value": r["value"], "currency": ccy if monetary else None, "source": "yahoo",
            "tag": f"yahoo:{r['yahoo_type']}",
            "quality_flag": flag if monetary and r["label_currency"] != ccy else None,
        })
    shares = [r for r in rows if r["metric"] == "shares_outstanding"]
    if shares:
        security.shares_outstanding = max(shares, key=lambda r: r["period_end"])["value"]
    try:   # çeyreklik veri yoksa yıllık akış bozulmasın
        for r in yahoo.quarterly_fundamentals(security.yahoo_symbol):
            rows.append({"metric": r["metric"], "period_end": r["period_end"], "fiscal_year": r["period_end"].year,
                         "value": r["value"], "currency": ccy, "source": "yahoo", "tag": "yahoo:quarterly",
                         "quality_flag": None})
    except FetchError as e:
        _note(security, f"Çeyreklik veri alınamadı: {e}")
    return _write_facts(s, security, rows, fx)


# ---------------------------------------------------------------- yardımcılar
def _note(security: Security, msg: str) -> None:
    notes = [n for n in (security.data_notes or "").split("\n") if n]
    if msg not in notes:
        notes.append(msg)
    security.data_notes = "\n".join(notes)


_STOP = {"inc", "corp", "corporation", "co", "company", "the", "plc", "ltd", "holdings", "group",
         "class", "common", "stock", "shares", "and", "com", "new"}


def _names_match(a: str, b: str) -> bool:
    """Gevşek ad karşılaştırması: 'Exxon Mobil Corp' ile 'ExxonMobil Holdings' eşleşir."""
    def words(x):
        return [w for w in re.findall(r"[a-z0-9]+", x.lower()) if w not in _STOP and len(w) > 1]
    wa, wb = words(a), words(b)
    if set(wa) & set(wb):
        return True
    ja, jb = "".join(wa), "".join(wb)
    return bool(ja and jb) and (ja.startswith(jb[:6]) or jb.startswith(ja[:6]))


def load_symbols(s: Session, us: list[str], bist: list[str]) -> list[dict]:
    """Seçilen hisseler için fiyat + finansal yükler, özet satırları döndürür."""
    if not s.scalar(select(FxRate.id).limit(1)):
        log("Döviz kurları yükleniyor...")
        load_fx(s)
    fx = fx_table(s)
    cik_map = sec.ticker_to_cik() if us else {}
    summary = []
    for market, symbols in (("US", us), ("BIST", bist)):
        for sym in symbols:
            security = upsert_security(s, sym, market)
            s.commit()
            row = {"symbol": sym, "market": market}
            try:
                row["bars"] = load_prices(s, security)
                if not row["bars"]:
                    row["error"] = "fiyat yok, pasife alındı"
                elif market == "US":
                    row["facts"] = load_financials_us(s, security, cik_map, fx)
                else:
                    row["facts"] = load_financials_bist(s, security, fx)
            except FetchError as e:
                s.rollback()
                row["error"] = str(e)
            log(f"  {market:4} {sym:6} fiyat:{row.get('bars', '-'):>5}  finansal:{row.get('facts', '-'):>4}"
                + (f"  HATA {row['error']}" if "error" in row else ""))
            summary.append(row)
    return summary
