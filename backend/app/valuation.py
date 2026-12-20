"""Değerleme motoru: F/K, PD/DD, FD/FAVÖK, temettü verimi, dağıtım oranı ve yardımcı oranlar.

İlkeler
  - Açıklanabilir: her çarpan formülü, girdileri (değer, dönem, kaynak etiketi) ve notuyla döner.
  - Uydurmaz: hesaplanamayan ya da anlamsız olan çarpan için sayı yerine durum ve neden döner
    (zarar, negatif özkaynak, bankada FD/FAVÖK, tutarsız hisse adedi, eksik kalem).
  - Para birimi: piyasa değeri fiyat para biriminden (TRY/USD) şirketin raporlama para birimine
    çevrilir (THYAO: fiyat TL, finansallar USD). Bugünkü çarpanda güncel kur, geçmiş çarpanlarda
    dönem sonu kuru kullanılır.
  - Hisse bölünmesi: Yahoo fiyatları bölünmeye göre geriye dönük düzeltilmiştir. Geçmiş hisse
    adetleri, raporun verildiği tarihten sonraki bölünmelerle bugünkü adede çevrilir.
  - Dönem: finansallar son açıklanan YILLIK rapordur (çeyreklik/son 12 ay henüz yok, TODO).
    Temettü verimi ise son 12 ayda ödenen hisse başı temettüden hesaplanır.

Bu modül veritabanını bilmez: `ValuationInputs` ile beslenir (bkz. `load_inputs`), böylece
testlerde sentetik veriyle denetlenebilir.
"""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass, field
from datetime import date, timedelta
from statistics import median
from typing import Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from .data.currency import FxTable
from .models import CorporateAction, FinancialFact, PriceBar, Security

# Bankalar, sigorta ve aracı kurumlar: borç bu şirketlerin hammaddesidir; FD/FAVÖK ve
# net borç/FAVÖK anlamsızdır. TODO: SEC SIC kodu ve KAP sektör bilgisiyle otomatik.
FINANCIALS = {
    "AKBNK", "GARAN", "HALKB", "ISCTR", "SKBNK", "TSKB", "VAKBN", "YKBNK", "ALBRK", "QNBTR",
    "TURSG", "AKGRT", "ANSGR", "ISMEN",
    "JPM", "BAC", "WFC", "C", "GS", "MS", "BRK.B", "BRK.A", "SCHW", "USB", "PNC", "AXP",
}
# Holdingler: konsolide tablolarında banka olabilir; çarpanlar iştirak yapısı nedeniyle yanıltıcı olabilir.
HOLDINGS = {"KCHOL", "SAHOL", "AGHOL", "DOHOL", "ALARK", "GSDHO"}

SHARE_TOLERANCE = (0.67, 1.5)   # güncel adet / (son yıl seyreltilmiş adet × bölünme) bu aralıkta olmalı
STALE_DAYS = 550                # son yıllık rapor bundan eskiyse uyarı


@dataclass
class Fact:
    value: float
    period_end: date
    source: str
    tag: str | None = None
    filed: date | None = None
    quality_flag: str | None = None
    value_usd: float | None = None   # USD karşılığı (büyüme ve USD bazlı modeller için)


@dataclass
class ValuationInputs:
    symbol: str
    market: str                         # US | BIST
    price: float
    price_day: date
    price_currency: str
    reporting_currency: str
    shares_outstanding: float | None
    facts: dict[int, dict[str, Fact]]   # mali yıl -> kalem -> değer (raporlama para birimi)
    closes: list[tuple[date, float]]    # bölünmeye göre düzeltilmiş kapanışlar (artan)
    splits: list[tuple[date, float]] = field(default_factory=list)
    dividends: list[tuple[date, float]] = field(default_factory=list)
    to_try: Callable[[str, date], float | None] = lambda c, d: 1.0 if c == "TRY" else None
    is_financial: bool = False
    is_holding: bool = False


# ---------------------------------------------------------------- yardımcılar
def _metric(key: str, label: str, unit: str, value: float | None, status: str, formula: str,
            inputs: list[dict], note: str | None = None) -> dict:
    """status: ok | negative (payda ≤ 0) | not_meaningful | unavailable"""
    return {"key": key, "label": label, "unit": unit, "value": value, "status": status,
            "formula": formula, "inputs": inputs, "note": note}


def _inp(label: str, value: float | None, unit: str, period: str | None = None, source: str | None = None) -> dict:
    return {"label": label, "value": value, "unit": unit, "period": period, "source": source}


def _fact_inp(label: str, f: Fact | None, unit: str, fy: int) -> dict:
    if f is None:
        return _inp(label, None, unit, f"{fy}", None)
    src = {"sec": "SEC 10-K", "yahoo": "Yahoo Finance", "derived": "hesaplandı"}.get(f.source, f.source)
    return _inp(label, f.value, unit, f"{fy} (dönem sonu {f.period_end.isoformat()})",
                f"{src}{' · ' + f.tag if f.tag else ''}")


def split_factor(splits: list[tuple[date, float]], after: date) -> float:
    """`after` gününden SONRA gerçekleşen bölünmelerin çarpımı (eski adet -> bugünkü adet)."""
    k = 1.0
    for d, r in splits:
        if d > after:
            k *= r
    return k


def reference_shares(inp: ValuationInputs, F: dict[str, Fact]) -> tuple[float | None, str]:
    """Yıllık rapordan bugünkü bazda hisse adedi. SEC adetleri rapor tarihinden sonraki bölünmelerle
    düzeltilir; Yahoo (BIST) adetleri zaten bugünkü bazdadır."""
    def adj(f: Fact) -> float:
        return 1.0 if f.source == "yahoo" else split_factor(inp.splits, f.filed or f.period_end)
    if (f := F.get("shares_diluted")) and f.value > 0:
        return f.value * adj(f), "yıllık ortalama seyreltilmiş adet"
    if (f := F.get("shares_outstanding")) and f.value > 0:
        return f.value * adj(f), "yıl sonu dolaşımdaki adet"
    ni, eps = F.get("net_income"), F.get("eps_diluted")
    if ni and eps and eps.value and ni.value / eps.value > 0:
        return ni.value / eps.value * adj(eps), "net kâr / seyreltilmiş hisse başı kâr"
    return None, ""


def close_on(closes: list[tuple[date, float]], day: date) -> tuple[date, float] | None:
    i = bisect_right([d for d, _ in closes], day) - 1
    if i < 0 or (day - closes[i][0]).days > 10:   # o güne yakın fiyat yoksa (ör. veri başlamadan önce)
        return None
    return closes[i]


def ttm_dividends(divs: list[tuple[date, float]], end: date) -> tuple[float, int]:
    start = end - timedelta(days=365)
    xs = [a for d, a in divs if start < d <= end]
    return sum(xs), len(xs)


def fx_rate(inp: ValuationInputs, day: date) -> float | None:
    """1 birim fiyat para birimi kaç birim raporlama para birimi."""
    if inp.price_currency == inp.reporting_currency:
        return 1.0
    a, b = inp.to_try(inp.price_currency, day), inp.to_try(inp.reporting_currency, day)
    return a / b if a and b else None


def _ratio(num: float | None, den: float | None) -> float | None:
    return num / den if num is not None and den not in (None, 0) else None


# ---------------------------------------------------------------- anlık değerleme
def compute(inp: ValuationInputs, history_years: int | None = None) -> dict:
    notes: list[str] = []
    years = sorted(inp.facts)
    fy = next((y for y in reversed(years) if "net_income" in inp.facts[y] or "equity" in inp.facts[y]), None)
    rc, pc = inp.reporting_currency, inp.price_currency
    out = {"symbol": inp.symbol, "price": inp.price, "price_day": inp.price_day.isoformat(),
           "price_currency": pc, "reporting_currency": rc, "fiscal_year": fy,
           "basis": "Son yıllık rapor; temettü verimi son 12 ay", "market_cap": None,
           "market_cap_currency": rc, "metrics": [], "history": [], "medians": {}, "notes": notes}
    if fy is None:
        notes.append("Finansal veri yok; çarpan hesaplanamadı.")
        return out

    F = inp.facts[fy]
    prev = inp.facts.get(fy - 1, {})
    g = F.get
    period_end = next(iter(F.values())).period_end
    if (inp.price_day - period_end).days > STALE_DAYS:
        notes.append(f"Son yıllık rapor {period_end.isoformat()} tarihli; çarpanlar eski veriye dayanıyor.")
    if inp.market == "BIST" and rc == "TRY" and fy >= 2023:
        notes.append("TMS 29: 2023 sonrası TL finansallar enflasyona göre düzeltilmiştir; önceki yıllarla "
                     "doğrudan karşılaştırılamaz. Rapor tarihinden bu yana geçen enflasyon çarpanları etkiler.")
    if inp.is_holding:
        notes.append("Holding: konsolide tablolar banka ve iştirakleri içerir; çarpanlar tek başına yanıltıcı olabilir.")
    if any(f.quality_flag for f in F.values()):
        notes.append("Bazı kalemlerde kaynak para birimi etiketi tutarsızdı; değerler raporlama para birimine göre yorumlandı.")

    # ---- hisse adedi ve piyasa değeri
    # Güncel adet, yıllık rapordan türetilen bir referansla doğrulanır (seyreltilmiş adet ya da
    # net kâr / hisse başı kâr). Doğrulanamayan ya da tutmayan adetle çarpan hesaplanmaz.
    ref, ref_src = reference_shares(inp, F)
    shares, shares_src = inp.shares_outstanding, "güncel dolaşımdaki adet"
    shares_ok = False
    if ref is None:
        notes.append("Hisse adedi yıllık raporla doğrulanamadı (çok sınıflı hisse olabilir); "
                     "piyasa değerine dayalı çarpanlar hesaplanmadı.")
    elif shares is None:
        shares, shares_src, shares_ok = ref, ref_src, True
        notes.append(f"Güncel hisse adedi yok; {ref_src} kullanıldı.")
    else:
        r = shares / ref
        shares_ok = SHARE_TOLERANCE[0] <= r <= SHARE_TOLERANCE[1]
        if not shares_ok:
            shares, shares_src, shares_ok = ref, ref_src, True
            notes.append(f"Güncel hisse adedi yıllık raporla tutmuyor (oran {r:.2f}; çok sınıflı hisse olabilir); "
                         f"{ref_src} kullanıldı.")
    fxr = fx_rate(inp, inp.price_day)
    if fxr is None:
        notes.append(f"{pc}/{rc} kuru bulunamadı; piyasa değerine dayalı çarpanlar hesaplanmadı.")
    mc = inp.price * shares * fxr if shares_ok and fxr else None
    out["market_cap"] = mc
    out["shares"], out["shares_source"] = (shares, shares_src) if mc is not None else (None, None)
    mc_inputs = [_inp("Fiyat", inp.price, pc, inp.price_day.isoformat(), "Yahoo Finance (gecikmeli)"),
                 _inp("Hisse adedi", shares, "adet", None, shares_src)]
    if pc != rc and fxr:
        mc_inputs.append(_inp(f"{pc}→{rc} kur", fxr, "kur", inp.price_day.isoformat(), "Yahoo Finance"))
    mc_formula = "Piyasa değeri = fiyat × hisse adedi" + (f" ({rc}'ye çevrilmiş)" if pc != rc else "")
    no_mc = "Piyasa değeri hesaplanamadı (bkz. notlar)."

    def mc_metric(key, label, den_key, den_label, unit="x", invert=False, financial_na=False, formula=None):
        den = g(den_key)
        inputs = [*mc_inputs, _fact_inp(den_label, den, rc, fy)]
        f_text = formula or f"{label} = piyasa değeri / {den_label.lower()}"
        if financial_na and inp.is_financial:
            return _metric(key, label, unit, None, "not_meaningful", f_text, inputs,
                           "Banka/finans şirketlerinde anlamlı değildir.")
        if mc is None:
            return _metric(key, label, unit, None, "unavailable", f_text, inputs, no_mc)
        if den is None:
            return _metric(key, label, unit, None, "unavailable", f_text, inputs, f"{den_label} verisi yok.")
        if den.value <= 0 and not invert:
            return _metric(key, label, unit, None, "negative", f_text, inputs, f"{den_label} sıfır veya negatif.")
        v = den.value / mc if invert else mc / den.value
        return _metric(key, label, unit, v, "ok", f_text, inputs)

    m = out["metrics"]
    m.append(mc_metric("pe", "F/K", "net_income", "Net kâr"))
    m.append(mc_metric("pb", "PD/DD", "equity", "Özkaynak"))
    m.append(mc_metric("ps", "PD/Satış", "revenue", "Satış geliri", financial_na=False))

    # FD/FAVÖK
    debt, cash, ebitda = g("total_debt"), g("cash"), g("ebitda")
    ev_inputs = [*mc_inputs, _fact_inp("Toplam finansal borç", debt, rc, fy), _fact_inp("Nakit", cash, rc, fy),
                 _fact_inp("FAVÖK", ebitda, rc, fy)]
    ev_formula = "FD/FAVÖK = (piyasa değeri + finansal borç − nakit) / FAVÖK"
    if inp.is_financial:
        m.append(_metric("ev_ebitda", "FD/FAVÖK", "x", None, "not_meaningful", ev_formula, ev_inputs,
                         "Banka/finans şirketlerinde anlamlı değildir."))
    elif mc is None:
        m.append(_metric("ev_ebitda", "FD/FAVÖK", "x", None, "unavailable", ev_formula, ev_inputs, no_mc))
    elif debt is None or cash is None or ebitda is None:
        miss = [n for n, x in (("borç", debt), ("nakit", cash), ("FAVÖK", ebitda)) if x is None]
        m.append(_metric("ev_ebitda", "FD/FAVÖK", "x", None, "unavailable", ev_formula, ev_inputs,
                         f"Eksik kalem: {', '.join(miss)}."))
    elif ebitda.value <= 0:
        m.append(_metric("ev_ebitda", "FD/FAVÖK", "x", None, "negative", ev_formula, ev_inputs, "FAVÖK sıfır veya negatif."))
    else:
        ev = mc + debt.value - cash.value
        m.append(_metric("ev_ebitda", "FD/FAVÖK", "x", ev / ebitda.value, "ok", ev_formula, ev_inputs))

    # Net borç / FAVÖK (piyasa değerinden bağımsız)
    nd_formula = "Net borç / FAVÖK = (finansal borç − nakit) / FAVÖK"
    nd_inputs = ev_inputs[len(mc_inputs):]
    if inp.is_financial:
        m.append(_metric("net_debt_ebitda", "Net borç/FAVÖK", "x", None, "not_meaningful", nd_formula, nd_inputs,
                         "Banka/finans şirketlerinde anlamlı değildir."))
    elif debt is None or cash is None or ebitda is None:
        m.append(_metric("net_debt_ebitda", "Net borç/FAVÖK", "x", None, "unavailable", nd_formula, nd_inputs, "Eksik kalem."))
    elif ebitda.value <= 0:
        m.append(_metric("net_debt_ebitda", "Net borç/FAVÖK", "x", None, "negative", nd_formula, nd_inputs, "FAVÖK sıfır veya negatif."))
    else:
        nd = (debt.value - cash.value) / ebitda.value
        m.append(_metric("net_debt_ebitda", "Net borç/FAVÖK", "x", nd, "ok", nd_formula, nd_inputs,
                         "Negatif: nakit, finansal borçtan fazla (net nakit)." if nd < 0 else None))

    # Temettü verimi (son 12 ay, hisse başı, fiyat para biriminde)
    dsum, dn = ttm_dividends(inp.dividends, inp.price_day)
    dy_formula = "Temettü verimi = son 12 ayda ödenen hisse başı brüt temettü / fiyat"
    dy_inputs = [_inp("Son 12 ay hisse başı temettü", dsum, pc, f"{dn} ödeme", "Yahoo Finance"),
                 _inp("Fiyat", inp.price, pc, inp.price_day.isoformat(), "Yahoo Finance (gecikmeli)")]
    m.append(_metric("dividend_yield", "Temettü verimi", "%", dsum / inp.price if inp.price else None, "ok",
                     dy_formula, dy_inputs, None if dn else "Son 12 ayda temettü ödemesi yok."))

    # Dağıtım oranı (yıllık nakit akışından). BIST'te temettü genelde bir önceki yılın kârından
    # ilkbaharda ödenir: o yıl ödenen temettü önceki yılın net kârıyla karşılaştırılır.
    dp, ni = g("dividends_paid"), g("net_income")
    if inp.market == "BIST":
        base_ni, base_fy = prev.get("net_income"), fy - 1
        po_formula = f"Dağıtım oranı = {fy} yılında ödenen nakit temettü / {fy - 1} net kârı"
    else:
        base_ni, base_fy = ni, fy
        po_formula = "Dağıtım oranı = ödenen nakit temettü / net kâr"
    po_inputs = [_fact_inp("Ödenen temettü", dp, rc, fy), _fact_inp("Net kâr", base_ni, rc, base_fy)]
    po_note = None
    if inp.is_holding:
        m.append(_metric("payout_ratio", "Dağıtım oranı", "%", None, "not_meaningful", po_formula, po_inputs,
                         "Holdinglerde konsolide nakit akışı, bağlı ortaklıkların azınlık paylarına ödediği "
                         "temettüleri de içerir; oran anlamlı değildir."))
    elif base_ni is None:
        m.append(_metric("payout_ratio", "Dağıtım oranı", "%", None, "unavailable", po_formula, po_inputs, "Net kâr verisi yok."))
    elif base_ni.value <= 0:
        m.append(_metric("payout_ratio", "Dağıtım oranı", "%", None, "negative", po_formula, po_inputs, "Net kâr sıfır veya negatif."))
    else:
        v = abs(dp.value) / base_ni.value if dp else 0.0
        m.append(_metric("payout_ratio", "Dağıtım oranı", "%", v, "ok", po_formula, po_inputs,
                         po_note if dp else f"{fy} nakit akış tablosunda temettü ödemesi yok."))

    # Özkaynak kârlılığı
    eq, eq0 = g("equity"), prev.get("equity")
    roe_formula = "Özkaynak kârlılığı = net kâr / ortalama özkaynak"
    roe_inputs = [_fact_inp("Net kâr", ni, rc, fy), _fact_inp("Özkaynak (yıl sonu)", eq, rc, fy),
                  _fact_inp("Özkaynak (önceki yıl sonu)", eq0, rc, fy - 1)]
    if ni is None or eq is None:
        m.append(_metric("roe", "Özkaynak kârlılığı", "%", None, "unavailable", roe_formula, roe_inputs, "Eksik kalem."))
    else:
        avg = (eq.value + eq0.value) / 2 if eq0 else eq.value
        if avg <= 0:
            m.append(_metric("roe", "Özkaynak kârlılığı", "%", None, "negative", roe_formula, roe_inputs, "Özkaynak negatif."))
        else:
            m.append(_metric("roe", "Özkaynak kârlılığı", "%", ni.value / avg, "ok", roe_formula, roe_inputs,
                             None if eq0 else "Önceki yıl özkaynağı yok; yıl sonu özkaynağı kullanıldı."))

    # Net kâr marjı, serbest nakit akışı verimi
    rev = g("revenue")
    nm_inputs = [_fact_inp("Net kâr", ni, rc, fy), _fact_inp("Satış geliri", rev, rc, fy)]
    nm = _ratio(ni.value if ni else None, rev.value if rev and rev.value > 0 else None)
    m.append(_metric("net_margin", "Net kâr marjı", "%", nm, "ok" if nm is not None else "unavailable",
                     "Net kâr marjı = net kâr / satış geliri", nm_inputs, None if nm is not None else "Eksik kalem."))
    m.append(mc_metric("fcf_yield", "Serbest nakit akışı verimi", "free_cash_flow", "Serbest nakit akışı", unit="%",
                       invert=True, financial_na=True,
                       formula="SNA verimi = (işletme nakit akışı − yatırım harcaması) / piyasa değeri"))

    # ---- geçmiş çarpanlar
    hist = history(inp, history_years)
    out["history"] = hist
    for k in ("pe", "pb", "ev_ebitda", "dividend_yield"):
        xs = [h[k] for h in hist if h.get(k) is not None]
        out["medians"][k] = {"value": median(xs), "years": len(xs)} if len(xs) >= 3 else None
    if inp.market == "BIST" and hist:
        notes.append("BIST geçmiş çarpanları yaklaşıktır: bedelsiz sermaye artırımları kaynakta eksik olabilir.")
    return out


def history(inp: ValuationInputs, limit: int | None = None) -> list[dict]:
    """Her mali yıl sonu için o günkü fiyatla F/K, PD/DD, FD/FAVÖK ve temettü verimi."""
    rows = []
    for fy in sorted(inp.facts, reverse=True):
        if limit is not None and len(rows) >= limit:
            break
        F = inp.facts[fy]
        end = next(iter(F.values())).period_end
        px = close_on(inp.closes, end)
        shares, _ = reference_shares(inp, F)
        fxr = fx_rate(inp, end)
        if px is None or shares is None or fxr is None:
            continue
        mc = px[1] * shares * fxr
        ni, eq, eb, dt, ca = (F.get(k) for k in ("net_income", "equity", "ebitda", "total_debt", "cash"))
        dsum, _ = ttm_dividends(inp.dividends, end)
        row = {"fiscal_year": fy, "period_end": end.isoformat(), "price": px[1],
               "pe": mc / ni.value if ni and ni.value > 0 else None,
               "pb": mc / eq.value if eq and eq.value > 0 else None,
               "ev_ebitda": (mc + dt.value - ca.value) / eb.value
               if not inp.is_financial and eb and eb.value > 0 and dt and ca else None,
               "dividend_yield": dsum / px[1] if px[1] else None}
        rows.append(row)
    return rows


# ---------------------------------------------------------------- veritabanından girdi
def load_inputs(s: Session, sec: Security, fx: FxTable) -> ValuationInputs | None:
    if sec.last_price is None or sec.last_price_date is None:
        return None
    facts: dict[int, dict[str, Fact]] = {}
    for f in s.scalars(select(FinancialFact).where(FinancialFact.security_id == sec.id,
                                                    ~FinancialFact.metric.startswith("q_"))):
        facts.setdefault(f.fiscal_year, {})[f.metric] = Fact(f.value, f.period_end, f.source, f.source_tag,
                                                               f.filed, f.quality_flag, f.value_usd)
    # Her yılın dönem sonu aynı olmalı: farklı dönem sonlu kalemleri (ör. mali yıl değişimi) ayıkla.
    for fy, F in facts.items():
        ends = [x.period_end for x in F.values()]
        main = max(set(ends), key=ends.count)
        facts[fy] = {k: v for k, v in F.items() if v.period_end == main}
    closes = [(d, c) for d, c in s.execute(select(PriceBar.day, PriceBar.close)
                                             .where(PriceBar.security_id == sec.id).order_by(PriceBar.day))]
    acts = list(s.scalars(select(CorporateAction).where(CorporateAction.security_id == sec.id)
                          .order_by(CorporateAction.day)))
    return ValuationInputs(
        symbol=sec.symbol, market=sec.market, price=sec.last_price, price_day=sec.last_price_date,
        price_currency=sec.price_currency, reporting_currency=sec.reporting_currency or sec.price_currency,
        shares_outstanding=sec.shares_outstanding, facts=facts, closes=closes,
        splits=[(a.day, a.value) for a in acts if a.kind == "split"],
        dividends=[(a.day, a.value) for a in acts if a.kind == "dividend"],
        to_try=fx.to_try_on, is_financial=sec.symbol in FINANCIALS, is_holding=sec.symbol in HOLDINGS,
    )
