"""Temettü listesi: BIST hisseleri için son 5 yılın temettüleri ve son 3 yılın FAVÖK / net dönem kârı.

Kurallar
  - Temettü başına verim = hisse başı brüt temettü ÷ ödeme (hak kullanım) tarihinden önceki son kapanış.
  - Bir yılda birden çok temettü varsa o yılın verimi, o yılki verimlerin ORTALAMASIDIR (toplamı değil).
  - Tutarlar ve fiyatlar Yahoo'nun bedelsiz bölünmeye göre düzeltilmiş serisidir; ikisi aynı bazda olduğundan
    verim doğrudur, ama TL tutar o günkü ilan edilen tutardan farklı görünebilir.
  - Trend: yıllık değişim. "usd" bazı, enflasyon etkisini azaltmak için tutarları dolara çevirip karşılaştırır;
    "nominal" bazı raporlanan para birimindeki tutarları karşılaştırır.
"""
from __future__ import annotations

from bisect import bisect_left
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from .directory import clean_bist_name
from .data.kap import by_symbol as kap_by_symbol
from .ingest import fx_table
from .data.currency import FxTable
from .models import CorporateAction, FinancialFact, PriceBar, Security

YEARS_BACK = 5            # bu yıl dahil
FIN_YEARS = 3
# Bankalarda FAVÖK kavramı anlamlı değildir (faiz gelir/gideri esas faaliyettir).
NO_EBITDA = {"AKBNK", "GARAN", "ISCTR", "YKBNK", "HALKB", "VAKBN", "SKBNK", "TSKB"}
DISCLAIMER = ("Geçmiş temettü ve finansal veriler gelecekteki ödemeler için güvence değildir. Veriler Yahoo "
              "Finance kaynaklıdır ve eksik olabilir; yatırım tavsiyesi değildir.")


def change(prev: float | None, cur: float | None) -> float | None:
    """Yıllık değişim oranı. Önceki dönem sıfır veya negatifse yön ±1 olarak döner (zarardan kâra = +1)."""
    if prev is None or cur is None:
        return None
    if prev > 0:
        return (cur - prev) / prev
    if cur == prev:
        return 0.0
    return 1.0 if cur > prev else -1.0


def tone(changes: list[float | None]) -> float | None:
    """Hücre tonu -1…+1: değişimlerin ortalaması; işaretler çelişiyorsa 0 (nötr)."""
    vals = [c for c in changes if c is not None]
    if not vals:
        return None
    if any(v > 0 for v in vals) and any(v < 0 for v in vals):
        return 0.0
    return max(-1.0, min(1.0, sum(vals) / len(vals) / 0.5))   # ±%50 değişim = tam renk


def usd_end(fx: FxTable | None, f: FinancialFact | None) -> float | None:
    """Tutarın dönem sonu (yıl sonu / çeyrek sonu) kuruyla ABD doları karşılığı."""
    if f is None or f.currency is None:
        return None
    if f.currency == "USD":
        return f.value
    if fx is None:
        return None
    to_try, usd_try = fx.to_try_on(f.currency, f.period_end), fx.to_try_on("USD", f.period_end)
    return f.value * to_try / usd_try if to_try and usd_try else None


def _q(d: date) -> int:
    return (d.month - 1) // 3 + 1


def _metric(cur: FinancialFact | None, prev: FinancialFact | None, fx: FxTable | None) -> dict | None:
    if cur is None:
        return None
    cu, pu = usd_end(fx, cur), usd_end(fx, prev)
    return {"value": cur.value, "usd": cu, "prev": prev.value if prev else None, "prev_usd": pu,
            "change_nominal": change(prev.value if prev else None, cur.value), "change_usd": change(pu, cu)}


def _tone_of(cells: list[dict | None], basis: str) -> float | None:
    return tone([c.get(f"change_{basis}") if c else None for c in cells])


def _prior_period(qf, facts, metric: str, annual: str, year: int, reported: list[int], fx=None):
    """Geçen yılın aynı dönemi (örn. ilk 9 ay) -> (değer, USD karşılığı) ya da None.
    Yahoo yalnızca son ~5 çeyreği verdiği için önce çeyrekler toplanır; eksikse yıllık değerden
    açıklanmamış çeyrekler (örn. 4. çeyrek) çıkarılır."""
    direct = [qf.get((metric, year, q)) for q in reported]
    if direct and all(direct):
        us = [usd_end(fx, x) for x in direct]
        return sum(x.value for x in direct), (sum(us) if all(u is not None for u in us) else None)
    fy = facts.get((annual, year))
    rest = [qf.get((metric, year, q)) for q in (1, 2, 3, 4) if q not in reported]
    if fy is None or not rest or not all(rest):
        return None
    fu, ru = usd_end(fx, fy), [usd_end(fx, x) for x in rest]
    usd = (fu - sum(ru)) if fu is not None and all(u is not None for u in ru) else None
    return fy.value - sum(x.value for x in rest), usd


def quarters_block(sec: Security, qf: dict[tuple[str, int, int], FinancialFact], year: int,
                   facts: dict | None = None, fx: FxTable | None = None) -> dict:
    facts = facts or {}
    """Bu yılın çeyrekleri (açıklanmamış olanlar boş) ve önceki yılın aynı çeyreğine göre değişim.
    ytd: açıklanan çeyreklerin toplamı, geçen yılın aynı çeyreklerinin toplamıyla karşılaştırılır."""
    no_ebitda = sec.symbol in NO_EBITDA
    quarters, reported = [], []
    for q in (1, 2, 3, 4):
        cells = {}
        for key, metric in (("revenue", "q_revenue"), ("ebitda", "q_ebitda"), ("net_income", "q_net_income")):
            cur, prev = qf.get((metric, year, q)), qf.get((metric, year - 1, q))
            cells[key] = None if (key == "ebitda" and no_ebitda) else _metric(cur, prev, fx)
        done = any(cells[k] for k in cells)
        if done:
            reported.append(q)
        quarters.append({"q": q, "reported": done, **cells,
                         "tone_nominal": _tone_of(list(cells.values()), "nominal"),
                         "tone_usd": _tone_of(list(cells.values()), "usd")})
    ytd = {}
    for key, metric, annual in (("revenue", "q_revenue", "revenue"), ("ebitda", "q_ebitda", "ebitda"),
                                ("net_income", "q_net_income", "net_income")):
        cur = [qf.get((metric, year, q)) for q in reported]
        prev = _prior_period(qf, facts, metric, annual, year - 1, reported, fx)
        if not reported or (key == "ebitda" and no_ebitda) or any(x is None for x in cur) or prev is None:
            ytd[key] = None
            continue
        us = [usd_end(fx, x) for x in cur]
        cv, cu = sum(x.value for x in cur), (sum(us) if all(u is not None for u in us) else None)
        ytd[key] = {"value": cv, "usd": cu, "prev": prev[0], "prev_usd": prev[1],
                    "change_nominal": change(prev[0], cv),
                    "change_usd": change(prev[1], cu) if prev[1] is not None and cu is not None else None}
    ytd["tone_nominal"] = tone([(ytd[k] or {}).get("change_nominal") for k in ("revenue", "ebitda", "net_income")])
    ytd["tone_usd"] = tone([(ytd[k] or {}).get("change_usd") for k in ("revenue", "ebitda", "net_income")])
    return {"year": year, "reported": reported, "quarters": quarters, "ytd": ytd}


def _price_before(days: list[date], closes: list[float], d: date) -> float | None:
    i = bisect_left(days, d)          # d'den önceki son işlem günü
    return closes[i - 1] if i > 0 else None


def merge_kap(divs: list[tuple[date, float]], kap: dict | None, splits: list[tuple[date, float]],
              today: date) -> list[tuple[date, float, str]]:
    """Yahoo temettülerini KAP bildirimleriyle birleştirir. Aynı temettü (hak kullanım günü ±10 gün) ikisinde de
    varsa Yahoo değeri korunur ("yahoo+kap"); yalnızca KAP'ta olan eklenir ("kap"). KAP tutarı o günkü nominal
    tutardır; Yahoo serisi bedelsize göre düzeltili olduğundan, sonraki bölünmelerle bölünerek aynı bazaya çekilir."""
    out = [(d, a, "yahoo") for d, a in divs]
    if not kap:
        return out
    for p in kap.get("payments", []):
        ex = date.fromisoformat(p["ex_date"])
        if ex > today:
            continue
        hit = next((i for i, (d, _, _) in enumerate(out) if out[i][2] != "kap" and abs((d - ex).days) <= 10), None)
        if hit is not None:
            d, a, _ = out[hit]
            out[hit] = (d, a, "yahoo+kap")
            continue
        factor = 1.0
        for sd, ratio in splits:
            if sd > ex:
                factor *= ratio
        out.append((ex, p["gross_tl"] / factor, "kap"))
    return sorted(out)


def build_row(sec: Security, divs: list[tuple[date, float]], bars: list[tuple[date, float]],
              facts: dict[tuple[str, int], FinancialFact], today: date, last_fy: int | None = None,
              qfacts: dict | None = None, fx: FxTable | None = None, kap: dict | None = None,
              splits: list[tuple[date, float]] | None = None) -> dict | None:
    days, closes = [b[0] for b in bars], [b[1] for b in bars]
    years = list(range(today.year - YEARS_BACK + 1, today.year + 1))
    by_year: dict[int, list[dict]] = {y: [] for y in years}
    events = merge_kap(divs, kap, splits or [], today)
    for d, amt, source in events:
        if d.year not in by_year:
            continue
        px = _price_before(days, closes, d)
        by_year[d.year].append({"date": d.isoformat(), "amount": round(amt, 4),
                                "price": round(px, 4) if px else None,
                                "yield": (amt / px) if px else None, "source": source})
    if not any(by_year.values()):
        return None
    out_years = []
    none_years = set((kap or {}).get("none_years", []))
    for y in years:
        pays = by_year[y]
        ys = [p["yield"] for p in pays if p["yield"] is not None]
        # KAP'ta karşılığı: "none" = genel kurul kâr payı dağıtılmamasına karar verdi; "absent" = KAP'ta bildirim yok
        kap_state = None if not kap else ("none" if (y in none_years and not pays) else ("absent" if not pays else None))
        out_years.append({"year": y, "payments": pays, "yield": sum(ys) / len(ys) if ys else None,
                          "total": round(sum(p["amount"] for p in pays), 4), "kap": kap_state})
    paid = [o["yield"] for o in out_years if o["yield"] is not None]
    # 5 yıllık ortalama: temettü ödenmeyen yıl %0 sayılır (düzenli ödeyenler öne çıksın).
    avg5 = sum(paid) / YEARS_BACK
    last_fy = last_fy or max((fy for (_, fy) in facts), default=None)
    fin = []
    if last_fy:
        for fy in range(last_fy - FIN_YEARS + 1, last_fy + 1):
            cell = {"year": fy}
            for key, metric in (("ebitda", "ebitda"), ("net_income", "net_income")):
                cur, prev = facts.get((metric, fy)), facts.get((metric, fy - 1))
                if key == "ebitda" and sec.symbol in NO_EBITDA:
                    cur = prev = None
                cu, pu = usd_end(fx, cur), usd_end(fx, prev)
                cell[key] = None if cur is None else {
                    "value": cur.value, "usd": cu, "prev": prev.value if prev else None, "prev_usd": pu,
                    "change_nominal": change(prev.value if prev else None, cur.value),
                    "change_usd": change(pu, cu)}
            for basis in ("nominal", "usd"):
                cell[f"tone_{basis}"] = tone([(cell[k] or {}).get(f"change_{basis}") for k in ("ebitda", "net_income")])
            fin.append(cell)
    start = date(today.year - YEARS_BACK + 1, 1, 1)
    wk = [(d, c) for d, c in bars if d >= start]
    prices = [[d.isoformat(), round(c, 2)] for d, c in wk[::5]]      # haftalık kapanış (bölünmeye göre düzeltilmiş)
    if wk and prices and prices[-1][0] != wk[-1][0].isoformat():
        prices.append([wk[-1][0].isoformat(), round(wk[-1][1], 2)])
    return {"symbol": sec.symbol, "prices": prices, "name": clean_bist_name(sec.name or sec.symbol), "price": sec.last_price, "price_day": sec.last_price_date,
            "currency": sec.reporting_currency or "TRY", "years": out_years,
            "paid_years": len(paid), "kap_checked": bool(kap),
            "last_paid_year": max((o["year"] for o in out_years if o["yield"] is not None), default=None), "avg_yield": avg5, "avg_paid_yield": sum(paid) / len(paid) if paid else None,
            "last_yield": paid[-1] if paid else None, "financials": fin,
            "quarterly": quarters_block(sec, qfacts or {}, today.year, facts, fx),
            "ebitda_note": "Banka: FAVÖK gösterilmez" if sec.symbol in NO_EBITDA else None}


def dividend_list(s: Session, today: date | None = None, kap_cache: dict | None = None) -> dict:
    today = today or date.today()
    start = date(today.year - YEARS_BACK + 1, 1, 1)
    fx = fx_table(s)
    kap_all = kap_by_symbol(kap_cache) if kap_cache is not None else {}
    rows, loaded = [], []
    for sec in s.scalars(select(Security).where(Security.market == "BIST", Security.is_active.is_(True))):
        divs = [(a.day, a.value) for a in s.scalars(
            select(CorporateAction).where(CorporateAction.security_id == sec.id, CorporateAction.kind == "dividend",
                                          CorporateAction.day >= start).order_by(CorporateAction.day))]
        if not divs and not (kap_all.get(sec.symbol) or {}).get("payments"):
            continue
        bars = [(b.day, b.close) for b in s.execute(
            select(PriceBar.day, PriceBar.close).where(PriceBar.security_id == sec.id).order_by(PriceBar.day))]
        facts = {(f.metric, f.fiscal_year): f for f in s.scalars(
            select(FinancialFact).where(FinancialFact.security_id == sec.id,
                                        FinancialFact.metric.in_(["ebitda", "net_income", "revenue"])))}
        qfacts = {(f.metric, f.period_end.year, _q(f.period_end)): f for f in s.scalars(
            select(FinancialFact).where(FinancialFact.security_id == sec.id, FinancialFact.metric.startswith("q_")))}
        splits = [(a.day, a.value) for a in s.scalars(select(CorporateAction).where(
            CorporateAction.security_id == sec.id, CorporateAction.kind == "split"))]
        loaded.append((sec, divs, bars, facts, qfacts, splits))
    # Herkes için aynı 3 mali yıl: şirketlerin çoğunun açıkladığı son yıl (bir şirket geç kalmışsa o hücre boş kalır).
    ends = [max((fy for (_, fy) in f), default=0) for _, _, _, f, _, _ in loaded]
    last_fy = max(set(ends), key=lambda e: (ends.count(e), e)) if ends and max(ends) else None
    for sec, divs, bars, facts, qfacts, splits in loaded:
        row = build_row(sec, divs, bars, facts, today, last_fy, qfacts, fx, kap_all.get(sec.symbol), splits)
        if row:
            rows.append(row)
    rows.sort(key=lambda r: -(r["avg_yield"] or 0))
    return {"as_of": today.isoformat(), "market": "BIST", "quarter_year": today.year, "years": [today.year - YEARS_BACK + 1 + i for i in range(YEARS_BACK)],
            "source": "Yahoo Finance", "disclaimer": DISCLAIMER, "rows": rows}
