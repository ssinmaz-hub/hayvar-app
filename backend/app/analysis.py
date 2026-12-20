"""Adil değer (model değeri) ve finansal sağlık skoru.

Değerleme motorunun (`valuation.py`) girdilerini ve çıktısını kullanır. İlkeler aynıdır:
her model/kontrol formülü, girdileri ve varsayımlarıyla döner; hesaplanamayan için sayı yerine
neden döner. Çıktılar "model tahmini"dir: al/sat önerisi, hedef fiyat veya getiri vaadi değildir.

Adil değer modelleri (geçerli olanların medyanı; tek bir uç model sonucu belirlemesin diye;
fiyatın 0,2–5 katı dışındaki sonuçlar uç değer sayılıp dışlanır):
  1. İndirgenmiş nakit akışı (DCF): son 3 yıl ortalama serbest nakit akışı, satış büyümesinden
     başlayıp 10 yılda uzun vade büyümesine inen büyüme, özkaynak maliyetiyle iskonto. USD bazında.
     Yalnızca ABD (US GAAP): UFRS 16'da kira ödemeleri finansman nakit akışında olduğundan BIST
     şirketlerinde serbest nakit akışı olduğundan yüksek görünür; TMS 29 da ayrıca bozar.
  2. Geçmiş F/K: şirketin kendi geçmiş F/K medyanı × son yıl net kârı.
  3. Geçmiş PD/DD: kendi geçmiş PD/DD medyanı × son yıl özkaynağı.
  4. Temettü indirgeme (Gordon): düzenli ve kârının en az %35'ini dağıtan şirketlerde. USD bazında.

Sağlık skoru: kârlılık, büyüme, bilanço ve nakit akışı kategorilerinde eşiklere göre 0-100 puan;
ağırlıklı ortalama 1-5 ölçeğine çevrilir. Büyüme USD bazında ölçülür (TL enflasyonu nedeniyle).
"""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import MacroPoint
from .valuation import Fact, ValuationInputs, compute as compute_valuation, fx_rate

# ---------------------------------------------------------------- varsayımlar (tek yerde)
EQUITY_RISK_PREMIUM = 0.05        # hisse senedi risk primi (beta = 1 varsayımıyla)
TURKEY_COUNTRY_PREMIUM = 0.04     # Türkiye ülke risk primi. TODO: 5 yıllık CDS'ten güncel
FALLBACK_RISK_FREE = 0.045        # ABD 10 yıllık faizi bulunamazsa
TERMINAL_GROWTH = 0.025           # uzun vade büyüme (USD)
MAX_START_GROWTH = 0.15
DCF_YEARS = 10
MAX_DDM_GROWTH = 0.04
MIN_DDM_PAYOUT = 0.35
OUTLIER_LOW, OUTLIER_HIGH = 0.2, 5.0   # fiyata göre bu aralık dışı model sonuçları dışlanır
WIDE_SPREAD = 2.0                 # en yüksek / en düşük model > 2 ise belirsizlik notu


# ---------------------------------------------------------------- yardımcılar
def pct(v: float | None) -> str:
    return "–" if v is None else f"%{v * 100:.1f}".replace(".", ",").replace("%-", "-%")


def mult(v: float | None) -> str:
    return "–" if v is None else f"{v:.1f}x".replace(".", ",")


def _lc(label: str) -> str:
    """Cümle içi küçük harf; özel adlar (Türkiye) korunur."""
    if label.startswith("Türkiye") or label[1:2].isupper():   # özel ad veya kısaltma (ABD)
        return label
    return label[:1].lower() + label[1:]


def usd(f: Fact | None, rc: str) -> float | None:
    if f is None:
        return None
    if f.value_usd is not None:
        return f.value_usd
    return f.value if rc == "USD" else None


def risk_free(s: Session, day: date) -> tuple[float, str]:
    p = s.scalars(select(MacroPoint).where(MacroPoint.key == "US10Y", MacroPoint.day <= day)
                  .order_by(MacroPoint.day.desc()).limit(1)).first()
    if p is None:
        return FALLBACK_RISK_FREE, "varsayılan (ABD 10 yıllık faizi bulunamadı)"
    return p.value / 100, f"ABD 10 yıllık tahvil faizi, {p.day.isoformat()} (Yahoo ^TNX)"


def cost_of_equity(inp: ValuationInputs, rf: float) -> tuple[float, list[dict]]:
    parts = [{"label": "ABD 10 yıllık tahvil faizi", "value": rf},
             {"label": "Hisse senedi risk primi (beta 1)", "value": EQUITY_RISK_PREMIUM}]
    if inp.market == "BIST":
        parts.append({"label": "Türkiye ülke risk primi", "value": TURKEY_COUNTRY_PREMIUM})
    return sum(p["value"] for p in parts), parts


def cagr(first: float | None, last: float | None, years: int) -> float | None:
    if not first or not last or first <= 0 or last <= 0 or years <= 0:
        return None
    return (last / first) ** (1 / years) - 1


def series_cagr(inp: ValuationInputs, metric: str, fy: int, max_years: int) -> tuple[float | None, int]:
    """fy'den geriye en uzun (≤ max_years) aralıkta USD bazlı yıllık bileşik büyüme."""
    rc = inp.reporting_currency
    last = usd(inp.facts.get(fy, {}).get(metric), rc)
    for n in range(max_years, 1, -1):
        g = cagr(usd(inp.facts.get(fy - n, {}).get(metric), rc), last, n)
        if g is not None:
            return g, n
    return None, 0


def _model(key, label, value, status, formula, inputs, assumptions=None, note=None, extra=None) -> dict:
    d = {"key": key, "label": label, "value": value, "status": status, "formula": formula,
         "inputs": inputs, "assumptions": assumptions or [], "note": note}
    if extra:
        d.update(extra)
    return d


def _inp(label, value, unit, period=None, source=None) -> dict:
    return {"label": label, "value": value, "unit": unit, "period": period, "source": source}


# ---------------------------------------------------------------- adil değer
def dcf_value(fcf0: float, g0: float, r: float, gt: float = TERMINAL_GROWTH, years: int = DCF_YEARS) -> float:
    """Özkaynak değeri: büyüme g0'dan gt'ye doğrusal iner; sonra Gordon uç değeri."""
    pv, fcf = 0.0, fcf0
    for t in range(1, years + 1):
        g = g0 + (gt - g0) * (t - 1) / (years - 1)
        fcf *= 1 + g
        pv += fcf / (1 + r) ** t
    tv = fcf * (1 + gt) / (r - gt)
    return pv + tv / (1 + r) ** years


def fair_value(inp: ValuationInputs, rf: float, rf_source: str, val: dict | None = None) -> dict:
    val = val or compute_valuation(inp)
    fy, rc, pc = val["fiscal_year"], inp.reporting_currency, inp.price_currency
    out = {"symbol": inp.symbol, "price": inp.price, "price_day": inp.price_day.isoformat(), "price_currency": pc,
           "fiscal_year": fy, "fair_value": None, "low": None, "high": None, "difference": None,
           "models": [], "notes": [], "assumptions": []}
    shares = val.get("shares")
    if fy is None or not shares:
        out["notes"].append("Hisse adedi veya finansal veri doğrulanamadığı için model değeri hesaplanamadı.")
        return out
    F, prev_years = inp.facts[fy], [y for y in sorted(inp.facts, reverse=True) if y <= fy]
    if pc == "USD":
        usd_pc = 1.0
    else:   # 1 USD kaç birim fiyat para birimi; kur yoksa USD bazlı modeller hesaplanmaz
        a, b = inp.to_try("USD", inp.price_day), inp.to_try(pc, inp.price_day)
        usd_pc = a / b if a and b else None
    pc_rc = fx_rate(inp, inp.price_day)
    r, r_parts = cost_of_equity(inp, rf)
    r_inputs = [_inp(p["label"], p["value"], "oran", None, rf_source if p["label"] == "ABD 10 yıllık tahvil faizi" else "varsayım")
                for p in r_parts]
    out["assumptions"] = [f"Özkaynak maliyeti {pct(r)} = " + " + ".join(f"{_lc(p['label'])} {pct(p['value'])}" for p in r_parts),
                          f"Uzun vade büyüme {pct(TERMINAL_GROWTH)} (USD)"]
    sh_inp = _inp("Hisse adedi", shares, "adet", None, val.get("shares_source"))
    models = out["models"]

    # 1) DCF
    f_dcf = "Değer = Σ (SNAₜ / (1+r)ᵗ) + uç değer; SNA son 3 yıl ortalaması, büyüme 10 yılda uzun vadeye iner"
    fcfs = [(y, usd(inp.facts[y].get("free_cash_flow"), rc)) for y in prev_years[:3]]
    fcfs = [(y, v) for y, v in fcfs if v is not None]
    g0, n = series_cagr(inp, "revenue", fy, 5)
    g_used = min(max(g0 if g0 is not None else TERMINAL_GROWTH, 0.0), MAX_START_GROWTH)
    dcf_inputs = [*(_inp("Serbest nakit akışı", v, "USD", str(y)) for y, v in fcfs),
                  _inp(f"Satış büyümesi ({n} yıl, USD)" if n else "Satış büyümesi", g0, "oran"),
                  _inp("Başlangıç büyümesi (0–15% aralığına sınırlı)", g_used, "oran"), *r_inputs, sh_inp]
    if inp.is_financial or inp.is_holding:
        models.append(_model("dcf", "İndirgenmiş nakit akışı", None, "not_meaningful", f_dcf, dcf_inputs,
                             note="Banka, finans ve holdinglerde serbest nakit akışı anlamlı değildir."))
    elif inp.market != "US":
        models.append(_model("dcf", "İndirgenmiş nakit akışı", None, "not_meaningful", f_dcf, dcf_inputs,
                             note="BIST şirketlerinde uygulanmadı: UFRS 16 kapsamında kira ödemeleri finansman "
                                  "nakit akışında yer aldığından serbest nakit akışı olduğundan yüksek görünür; "
                                  "TMS 29 düzeltmeleri de karşılaştırmayı bozar."))
    elif usd_pc is None:
        models.append(_model("dcf", "İndirgenmiş nakit akışı", None, "unavailable", f_dcf, dcf_inputs, note="Kur bulunamadı."))
    elif len(fcfs) < 2:
        models.append(_model("dcf", "İndirgenmiş nakit akışı", None, "unavailable", f_dcf, dcf_inputs,
                             note="En az 2 yıllık serbest nakit akışı gerekir."))
    else:
        base = sum(v for _, v in fcfs) / len(fcfs)
        if any(v <= 0 for _, v in fcfs):
            models.append(_model("dcf", "İndirgenmiş nakit akışı", None, "negative", f_dcf, dcf_inputs,
                                 note="Son yıllarda negatif serbest nakit akışı var; istikrarsız akışla DCF uygulanmadı."))
        else:
            per_usd = dcf_value(base, g_used, r) / shares
            sens = {"r_minus_1": dcf_value(base, g_used, r - 0.01) / shares * usd_pc,
                    "r_plus_1": dcf_value(base, g_used, r + 0.01) / shares * usd_pc}
            models.append(_model("dcf", "İndirgenmiş nakit akışı", per_usd * usd_pc, "ok", f_dcf, dcf_inputs,
                                 [f"Beta 1 varsayılır", f"Büyüme {pct(g_used)}'den {DCF_YEARS} yılda {pct(TERMINAL_GROWTH)}'ye iner"],
                                 note=f"İskonto oranı ±1 puan: {sens['r_plus_1']:.2f} – {sens['r_minus_1']:.2f} {pc}",
                                 extra={"sensitivity": sens}))

    # 2-3) Geçmiş çarpan medyanları
    for key, label, metric, med_key, den_label in (("pe_history", "Geçmiş F/K medyanı", "net_income", "pe", "Net kâr"),
                                                   ("pb_history", "Geçmiş PD/DD medyanı", "equity", "pb", "Özkaynak")):
        med = (val["medians"] or {}).get(med_key)
        den = F.get(metric)
        formula = f"Değer = {_lc(label)} × {_lc(den_label)} / hisse adedi"
        inputs = [_inp(label, med["value"] if med else None, "x", f"{med['years']} yıl" if med else None),
                  _inp(den_label, den.value if den else None, rc, str(fy)), sh_inp]
        if pc_rc and pc != rc:
            inputs.append(_inp(f"{pc}→{rc} kur", pc_rc, "kur", inp.price_day.isoformat()))
        if med is None:
            models.append(_model(key, label, None, "unavailable", formula, inputs, note="En az 3 yıllık geçmiş çarpan gerekir."))
        elif den is None or den.value <= 0:
            models.append(_model(key, label, None, "negative" if den else "unavailable", formula, inputs,
                                 note=f"{den_label} sıfır veya negatif." if den else f"{den_label} verisi yok."))
        elif not pc_rc:
            models.append(_model(key, label, None, "unavailable", formula, inputs, note="Kur bulunamadı."))
        else:
            note = "Şirketin kendi geçmişine göre; sektör karşılaştırması değildir."
            if inp.market == "BIST":
                note += " BIST'te geçmiş ~4 yıl ve TMS 29 nedeniyle yaklaşık."
            models.append(_model(key, label, med["value"] * den.value / shares / pc_rc, "ok", formula, inputs, note=note))

    # 4) Temettü indirgeme
    f_ddm = "Değer = gelecek yıl temettüsü / (özkaynak maliyeti − temettü büyümesi)"
    years_paid = sum(1 for k in range(4) if any(
        inp.price_day - timedelta(days=365 * (k + 1)) < d <= inp.price_day - timedelta(days=365 * k) for d, _ in inp.dividends))
    dps = sum(a for d, a in inp.dividends if inp.price_day - timedelta(days=365) < d <= inp.price_day)
    roe_m = next((m for m in val["metrics"] if m["key"] == "roe"), None)
    po_m = next((m for m in val["metrics"] if m["key"] == "payout_ratio"), None)
    roe = roe_m["value"] if roe_m and roe_m["status"] == "ok" else None
    payout = po_m["value"] if po_m and po_m["status"] == "ok" else None
    g_div = min(max(roe * (1 - min(payout, 1)), 0.0), MAX_DDM_GROWTH) if roe is not None and payout is not None else 0.02
    ddm_inputs = [_inp("Son 12 ay hisse başı temettü", dps, pc, None, "Yahoo Finance"),
                  _inp("Temettü ödenen yıl (son 4)", years_paid, "adet"),
                  _inp("Temettü büyümesi = ÖK kârlılığı × (1 − dağıtım oranı), en çok %4", g_div, "oran"), *r_inputs]
    ddm_inputs.append(_inp("Dağıtım oranı", payout, "oran"))
    if years_paid < 3 or dps <= 0 or payout is None or payout < MIN_DDM_PAYOUT:
        models.append(_model("ddm", "Temettü indirgeme", None, "not_meaningful", f_ddm, ddm_inputs,
                             note=f"Son 4 yılın en az 3'ünde temettü ödeyen ve kârının en az %{MIN_DDM_PAYOUT * 100:.0f}'ini "
                                  "dağıtan şirketlere uygulanır; düşük dağıtımlı şirketlerde değeri olduğundan düşük gösterir."))
    elif usd_pc is None:
        models.append(_model("ddm", "Temettü indirgeme", None, "unavailable", f_ddm, ddm_inputs, note="Kur bulunamadı."))
    elif r - g_div < 0.02:
        models.append(_model("ddm", "Temettü indirgeme", None, "unavailable", f_ddm, ddm_inputs,
                             note="Büyüme iskonto oranına çok yakın."))
    else:
        d1_usd = dps / usd_pc * (1 + g_div)
        models.append(_model("ddm", "Temettü indirgeme", d1_usd / (r - g_div) * usd_pc, "ok", f_ddm, ddm_inputs,
                             [f"Temettü büyümesi {pct(g_div)}" + (" (ÖK kârlılığı/dağıtım oranı yok: varsayılan)" if roe is None or payout is None else "")],
                             note="USD bazında hesaplanır; dağıtım politikası değişirse sonuç büyük ölçüde değişir."))

    ok = []
    for m in models:
        if m["status"] != "ok" or not m["value"] or m["value"] <= 0:
            continue
        ratio = m["value"] / inp.price
        if ratio < OUTLIER_LOW or ratio > OUTLIER_HIGH:
            m["status"] = "outlier"
            m["note"] = (f"Sonuç fiyatın {OUTLIER_LOW:g} katından küçük veya {OUTLIER_HIGH:g} katından büyük; "
                         "veri sorunu ya da olağan dışı bir yıl olabilir; sonuca katılmadı.")
            continue
        ok.append(m["value"])
    if ok:
        srt = sorted(ok)
        mid = len(srt) // 2
        out["fair_value"] = srt[mid] if len(srt) % 2 else (srt[mid - 1] + srt[mid]) / 2
        out["low"], out["high"] = min(ok), max(ok)
        out["difference"] = out["fair_value"] / inp.price - 1
        out["models_used"] = len(ok)
        if len(ok) >= 2 and max(ok) / min(ok) > WIDE_SPREAD:
            out["notes"].append("Modeller arasındaki fark büyük; tahminin belirsizliği yüksek.")
        if len(ok) == 1:
            out["notes"].append("Yalnızca bir model hesaplanabildi; tek modele dayanan tahmin daha belirsizdir.")
    else:
        out["notes"].append("Hiçbir model hesaplanamadı.")
    out["notes"].append("Model değeri geçmiş veriye ve varsayımlara dayanır; al/sat önerisi veya fiyat tahmini değildir.")
    return out


# ---------------------------------------------------------------- sağlık skoru
CATEGORIES = [("profitability", "Kârlılık", 0.30), ("growth", "Büyüme", 0.20),
              ("balance", "Bilanço ve borç", 0.25), ("cash", "Nakit akışı", 0.25)]
LABELS = [(1.8, "Zayıf"), (2.6, "Orta altı"), (3.4, "Orta"), (4.2, "İyi"), (9, "Güçlü")]


def lin(v: float, bad: float, good: float) -> float:
    """bad -> 0, good -> 100 arasında doğrusal (good < bad ise düşük daha iyi)."""
    x = (v - bad) / (good - bad)
    return max(0.0, min(100.0, x * 100))


def _check(key, label, category, unit, value, bad, good, note=None, score=None) -> dict:
    s = score if score is not None else (lin(value, bad, good) if value is not None else None)
    fmt = pct if unit == "%" else mult if unit == "x" else (lambda v: "–" if v is None else f"{v:g}")
    better = "yüksek" if good > bad else "düşük"
    rule = f"{fmt(bad)} ve altı 0 puan, {fmt(good)} ve üstü 100 puan" if good > bad else \
        f"{fmt(bad)} ve üstü 0 puan, {fmt(good)} ve altı 100 puan"
    return {"key": key, "label": label, "category": category, "unit": unit, "value": value, "score": s,
            "rule": rule, "better": better, "note": note, "text": fmt(value)}


def health_for_year(inp: ValuationInputs, fy: int) -> dict:
    F, P = inp.facts.get(fy, {}), inp.facts.get(fy - 1, {})
    rc, fin = inp.reporting_currency, inp.is_financial
    skip_leverage = fin or inp.is_holding   # konsolide banka içeren holdinglerde borç/nakit kontrolleri yanıltır
    v = lambda k, D=F: D[k].value if k in D else None  # noqa: E731
    ni, rev, eq, assets = v("net_income"), v("revenue"), v("equity"), v("total_assets")
    checks: list[dict] = []
    add = checks.append

    # Kârlılık
    if ni is not None and rev and rev > 0:
        add(_check("net_margin", "Net kâr marjı", "profitability", "%", ni / rev, 0.0, 0.20 if not fin else 0.30))
    if ni is not None and eq:
        avg_eq = (eq + v("equity", P)) / 2 if v("equity", P) else eq
        add(_check("roe", "Özkaynak kârlılığı", "profitability", "%", ni / avg_eq if avg_eq > 0 else None, 0.0, 0.20,
                   score=0.0 if avg_eq <= 0 else None, note="Özkaynak negatif." if avg_eq <= 0 else None))
    if ni is not None and assets:
        add(_check("roa", "Aktif kârlılığı", "profitability", "%", ni / assets, 0.0, 0.10 if not fin else 0.02))
    gp = v("gross_profit")
    if gp is not None and rev and rev > 0 and not fin:
        add(_check("gross_margin", "Brüt kâr marjı", "profitability", "%", gp / rev, 0.10, 0.50))

    # Büyüme (USD)
    g, n = series_cagr(inp, "revenue", fy, 3)
    if g is not None:
        add(_check("revenue_growth", f"Satış büyümesi ({n} yıl, USD)", "growth", "%", g, -0.05, 0.15))
    ni_now = usd(F.get("net_income"), rc)
    gi, ni_n = series_cagr(inp, "net_income", fy, 3)
    if gi is not None:
        add(_check("earnings_growth", f"Net kâr büyümesi ({ni_n} yıl, USD)", "growth", "%", gi, -0.10, 0.15))
    elif ni_now is not None and ni_now <= 0:
        add(_check("earnings_growth", "Net kâr büyümesi (USD)", "growth", "%", None, -0.10, 0.15, score=0.0,
                   note="Son yıl net zarar."))

    # Bilanço ve borç
    if eq is not None and assets:
        add(_check("equity_ratio", "Özkaynak / aktif", "balance", "%", eq / assets, 0.10 if not fin else 0.05, 0.50 if not fin else 0.12))
    debt, cash, ebitda = v("total_debt"), v("cash"), v("ebitda")
    if not skip_leverage and debt is not None and cash is not None and ebitda is not None:
        if ebitda > 0:
            add(_check("net_debt_ebitda", "Net borç / FAVÖK", "balance", "x", (debt - cash) / ebitda, 4.0, 0.0))
        else:
            add(_check("net_debt_ebitda", "Net borç / FAVÖK", "balance", "x", None, 4.0, 0.0, score=0.0, note="FAVÖK negatif."))
    op, ie = v("operating_income"), v("interest_expense")
    if not skip_leverage and op is not None and ie is not None and abs(ie) > 0:
        add(_check("interest_coverage", "Faiz karşılama (esas faaliyet kârı / faiz)", "balance", "x", op / abs(ie), 1.5, 10.0))

    # Nakit akışı
    fcf, ocf = v("free_cash_flow"), v("operating_cash_flow")
    if not skip_leverage:
        if fcf is not None and rev and rev > 0:
            add(_check("fcf_margin", "Serbest nakit akışı marjı", "cash", "%", fcf / rev, 0.0, 0.15))
        last3 = [v("free_cash_flow", inp.facts.get(y, {})) for y in (fy, fy - 1, fy - 2)]
        last3 = [x for x in last3 if x is not None]
        if len(last3) >= 2:
            pos = sum(1 for x in last3 if x > 0)
            add(_check("fcf_consistency", f"Pozitif serbest nakit akışı (son {len(last3)} yıl)", "cash", "n", pos, 0, len(last3),
                       note=f"{pos}/{len(last3)} yıl pozitif"))
            checks[-1]["text"] = f"{pos}/{len(last3)}"
        if ocf is not None and ni is not None and ni > 0:
            add(_check("earnings_quality", "Nakit dönüşümü (işletme nakit akışı / net kâr)", "cash", "x", ocf / ni, 0.5, 1.2))

    cats = []
    for key, label, w in CATEGORIES:
        cs = [c for c in checks if c["category"] == key and c["score"] is not None]
        cats.append({"key": key, "label": label, "weight": w,
                     "score": sum(c["score"] for c in cs) / len(cs) if cs else None,
                     "checks": [c for c in checks if c["category"] == key]})
    used = [c for c in cats if c["score"] is not None]
    n_checks = sum(1 for c in checks if c["score"] is not None)
    res = {"fiscal_year": fy, "categories": cats, "checks_used": n_checks, "score": None, "rating": None, "label": None}
    if n_checks < 5 or len(used) < 2:
        res["status"] = "insufficient"
        return res
    wsum = sum(c["weight"] for c in used)
    score = sum(c["score"] * c["weight"] for c in used) / wsum
    rating = 1 + 4 * score / 100
    res.update(status="ok", score=score, rating=rating, label=next(lbl for t, lbl in LABELS if rating < t))
    return res


def health(inp: ValuationInputs, with_highlights: bool = True) -> dict:
    years = sorted(inp.facts, reverse=True)
    fy = next((y for y in years if "net_income" in inp.facts[y]), None)
    if fy is None:
        return {"symbol": inp.symbol, "status": "insufficient", "notes": ["Finansal veri yok."]}
    cur = health_for_year(inp, fy)
    prev = health_for_year(inp, fy - 1) if fy - 1 in inp.facts else None
    out = {"symbol": inp.symbol, **cur, "previous": None, "notes": []}
    if prev and prev["status"] == "ok" and cur["status"] == "ok":
        out["previous"] = {"fiscal_year": fy - 1, "rating": prev["rating"], "change": cur["rating"] - prev["rating"]}
    if inp.is_financial:
        out["notes"].append("Banka/finans şirketi: borç ve nakit akışı kontrolleri uygulanmadı; eşikler bankalara göre.")
    elif inp.is_holding:
        out["notes"].append("Holding: konsolide tablolarda banka iştiraki olabileceğinden borç ve nakit akışı kontrolleri uygulanmadı.")
    if inp.market == "BIST":
        out["notes"].append("Büyüme USD bazında ölçülür (TL enflasyonu ve TMS 29 nedeniyle).")
    if cur["status"] != "ok":
        out["notes"].append("Skor için yeterli veri yok (en az 5 kontrol ve 2 kategori gerekir).")
    out["notes"].append("Skor, son yıllık rapordaki finansalların eşiklere göre özetidir; yatırım önerisi değildir.")
    if with_highlights and cur["status"] == "ok":
        allc = [c for cat in cur["categories"] for c in cat["checks"] if c["score"] is not None]
        strong = sorted((c for c in allc if c["score"] >= 80), key=lambda c: -c["score"])[:3]
        weak = sorted((c for c in allc if c["score"] <= 25), key=lambda c: c["score"])[:3]
        out["highlights"] = (
            [{"kind": "strength", "text": f"{c['label']} {c['text']} ({c['rule']})"} for c in strong]
            + [{"kind": "weakness", "text": f"{c['label']} {c['text'] if c['value'] is not None else ''}"
                f"{' — ' + c['note'] if c['note'] else ''} ({c['rule']})".replace("  ", " ")} for c in weak])
    return out
