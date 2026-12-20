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


def _price_before(days: list[date], closes: list[float], d: date) -> float | None:
    i = bisect_left(days, d)          # d'den önceki son işlem günü
    return closes[i - 1] if i > 0 else None


def build_row(sec: Security, divs: list[tuple[date, float]], bars: list[tuple[date, float]],
              facts: dict[tuple[str, int], FinancialFact], today: date, last_fy: int | None = None) -> dict | None:
    days, closes = [b[0] for b in bars], [b[1] for b in bars]
    years = list(range(today.year - YEARS_BACK + 1, today.year + 1))
    by_year: dict[int, list[dict]] = {y: [] for y in years}
    for d, amt in divs:
        if d.year not in by_year:
            continue
        px = _price_before(days, closes, d)
        by_year[d.year].append({"date": d.isoformat(), "amount": round(amt, 4),
                                "price": round(px, 4) if px else None,
                                "yield": (amt / px) if px else None})
    if not any(by_year.values()):
        return None
    out_years = []
    for y in years:
        pays = by_year[y]
        ys = [p["yield"] for p in pays if p["yield"] is not None]
        out_years.append({"year": y, "payments": pays, "yield": sum(ys) / len(ys) if ys else None,
                          "total": round(sum(p["amount"] for p in pays), 4)})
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
                cell[key] = None if cur is None else {
                    "value": cur.value, "usd": cur.value_usd,
                    "change_nominal": change(prev.value if prev else None, cur.value),
                    "change_usd": change(prev.value_usd if prev else None, cur.value_usd)}
            for basis in ("nominal", "usd"):
                cell[f"tone_{basis}"] = tone([(cell[k] or {}).get(f"change_{basis}") for k in ("ebitda", "net_income")])
            fin.append(cell)
    return {"symbol": sec.symbol, "name": clean_bist_name(sec.name or sec.symbol), "price": sec.last_price, "price_day": sec.last_price_date,
            "currency": sec.reporting_currency or "TRY", "years": out_years,
            "paid_years": len(paid), "avg_yield": avg5, "avg_paid_yield": sum(paid) / len(paid) if paid else None,
            "last_yield": paid[-1] if paid else None, "financials": fin,
            "ebitda_note": "Banka: FAVÖK gösterilmez" if sec.symbol in NO_EBITDA else None}


def dividend_list(s: Session, today: date | None = None) -> dict:
    today = today or date.today()
    start = date(today.year - YEARS_BACK + 1, 1, 1)
    rows, loaded = [], []
    for sec in s.scalars(select(Security).where(Security.market == "BIST", Security.is_active.is_(True))):
        divs = [(a.day, a.value) for a in s.scalars(
            select(CorporateAction).where(CorporateAction.security_id == sec.id, CorporateAction.kind == "dividend",
                                          CorporateAction.day >= start).order_by(CorporateAction.day))]
        if not divs:
            continue
        bars = [(b.day, b.close) for b in s.execute(
            select(PriceBar.day, PriceBar.close).where(PriceBar.security_id == sec.id).order_by(PriceBar.day))]
        facts = {(f.metric, f.fiscal_year): f for f in s.scalars(
            select(FinancialFact).where(FinancialFact.security_id == sec.id,
                                        FinancialFact.metric.in_(["ebitda", "net_income"])))}
        loaded.append((sec, divs, bars, facts))
    # Herkes için aynı 3 mali yıl: şirketlerin çoğunun açıkladığı son yıl (bir şirket geç kalmışsa o hücre boş kalır).
    ends = [max((fy for (_, fy) in f), default=0) for *_, f in loaded]
    last_fy = max(set(ends), key=lambda e: (ends.count(e), e)) if ends and max(ends) else None
    for sec, divs, bars, facts in loaded:
        row = build_row(sec, divs, bars, facts, today, last_fy)
        if row:
            rows.append(row)
    rows.sort(key=lambda r: -(r["avg_yield"] or 0))
    return {"as_of": today.isoformat(), "market": "BIST", "years": [today.year - YEARS_BACK + 1 + i for i in range(YEARS_BACK)],
            "source": "Yahoo Finance", "disclaimer": DISCLAIMER, "rows": rows}
