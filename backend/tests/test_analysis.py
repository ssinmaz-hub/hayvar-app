"""Adil değer ve sağlık skoru: sentetik verilerle elle hesaplanmış sonuçlar."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.analysis import dcf_value, fair_value, health, lin
from app.models import FinancialFact, PriceBar, Security
from app.valuation import Fact, ValuationInputs

A = {"X-Admin-Token": "t"}
RF = 0.045          # r = 0,045 + 0,05 = 0,095


def F(v, y):
    return Fact(v, date(y, 12, 31), "sec", "test", date(y + 1, 2, 1))


def company(**kw):
    """4 yıl: net kâr 100, özkaynak 500, 10 hisse, yıl sonu fiyatı 150 -> F/K 15, PD/DD 3 her yıl."""
    facts = {}
    for y in (2021, 2022, 2023, 2024):
        facts[y] = {"net_income": F(100, y), "equity": F(500, y), "shares_diluted": F(10, y),
                    "free_cash_flow": F(100, y), "dividends_paid": F(-40, y)}
    facts[2022]["revenue"] = F(1000 / 1.025 ** 2, 2022)
    facts[2024]["revenue"] = F(1000, 2024)                 # 2 yıllık satış büyümesi tam %2,5
    d = dict(symbol="T", market="US", price=150.0, price_day=date(2025, 6, 30), price_currency="USD",
             reporting_currency="USD", shares_outstanding=10.0, facts=facts,
             closes=[(date(y, 12, 31), 150.0) for y in (2021, 2022, 2023, 2024)] + [(date(2025, 6, 30), 150.0)],
             dividends=[(date(2025, 2, 1), 2.0), (date(2024, 8, 1), 2.0), (date(2023, 8, 1), 1.0), (date(2022, 8, 1), 1.0)])
    d.update(kw)
    return ValuationInputs(**d)


TRY = dict(market="BIST", price_currency="TRY", reporting_currency="TRY",
           to_try=lambda c, d: {"TRY": 1.0, "USD": 40.0}.get(c))


def test_missing_usd_rate_marks_usd_models_unavailable():
    r = fair_value(company(market="BIST", price_currency="TRY", reporting_currency="TRY"), RF, "test")
    assert Mo(r, "ddm")["status"] == "unavailable" and Mo(r, "ddm")["note"] == "Kur bulunamadı."
    assert Mo(r, "pe_history")["status"] == "ok"


def Mo(r, k):
    return next(m for m in r["models"] if m["key"] == k)


def test_dcf_with_flat_growth_equals_gordon():
    # büyüme baştan uç büyümeye eşitse DCF = Gordon: FCF·(1+g)/(r−g)
    assert dcf_value(100, 0.025, 0.095) == pytest.approx(100 * 1.025 / 0.07)
    # büyüme yükseldikçe değer artar, iskonto yükseldikçe düşer
    assert dcf_value(100, 0.10, 0.095) > dcf_value(100, 0.025, 0.095) > dcf_value(100, 0.025, 0.105)


def test_fair_value_models_by_hand():
    r = fair_value(company(), RF, "test")
    assert Mo(r, "dcf")["value"] == pytest.approx(100 * 1.025 / 0.07 / 10)       # 146,43
    assert Mo(r, "pe_history")["value"] == pytest.approx(15 * 100 / 10)          # 150
    assert Mo(r, "pb_history")["value"] == pytest.approx(3 * 500 / 10)           # 150
    # ÖK kârlılığı 0,2 × (1 − 0,4) = 0,12 -> %4 tavan; D1 = 4 × 1,04
    assert Mo(r, "ddm")["value"] == pytest.approx(4 * 1.04 / (0.095 - 0.04))     # 75,64
    s = r["models"][0]["sensitivity"]
    assert s["r_plus_1"] < Mo(r, "dcf")["value"] < s["r_minus_1"]
    # sonuç: dört modelin medyanı (75,64; 146,43; 150; 150)
    assert r["fair_value"] == pytest.approx((146.42857 + 150) / 2, rel=1e-5)
    assert r["low"] == pytest.approx(75.636, rel=1e-4) and r["high"] == pytest.approx(150)
    assert r["difference"] == pytest.approx(r["fair_value"] / 150 - 1)
    assert r["models_used"] == 4
    assert any("al/sat önerisi" in n for n in r["notes"])
    assert all(m["formula"] and m["inputs"] for m in r["models"])


def test_low_payout_and_negative_fcf_exclude_models():
    c = company()
    for y in c.facts:
        c.facts[y]["dividends_paid"] = F(-10, y)                    # dağıtım %10
    c.facts[2023]["free_cash_flow"] = F(-5, 2023)
    r = fair_value(c, RF, "test")
    assert Mo(r, "ddm")["status"] == "not_meaningful"
    assert Mo(r, "dcf")["status"] == "negative"
    assert r["models_used"] == 2 and r["fair_value"] == pytest.approx(150)


def test_outlier_model_is_left_out():
    # F/K geçmişi 15 ama son yıl kârı 10 kat: F/K modeli 1500 -> fiyatın 10 katı, dışlanır
    c = company()
    c.facts[2024]["net_income"] = F(1000, 2024)
    r = fair_value(c, RF, "test")
    assert Mo(r, "pe_history")["status"] == "outlier"
    assert 1500 not in (r["low"], r["high"])


def test_banks_holdings_and_bist_skip_dcf():
    for kw in ({"is_financial": True}, {"is_holding": True},
               TRY):
        r = fair_value(company(**kw), RF, "test")
        assert Mo(r, "dcf")["status"] == "not_meaningful", kw


def test_bist_cost_of_equity_includes_country_premium():
    r = fair_value(company(**TRY), RF, "test")
    assert Mo(r, "ddm")["status"] == "ok"            # USD bazında: TL temettü / 40 × 40
    assert Mo(r, "ddm")["value"] == pytest.approx(4 * 1.04 / (0.135 - 0.04))
    assert "Türkiye ülke risk primi %4,0" in r["assumptions"][0] and "%13,5" in r["assumptions"][0]
    assert "= ABD 10 yıllık tahvil faizi %4,5 + hisse senedi" in r["assumptions"][0]
    assert Mo(r, "pe_history")["formula"].startswith("Değer = geçmiş F/K medyanı × net kâr")


def test_unverified_shares_give_no_value():
    c = company(shares_outstanding=None)
    for y in c.facts:
        del c.facts[y]["shares_diluted"]
    r = fair_value(c, RF, "test")
    assert r["fair_value"] is None and r["models"] == []


# ---------------------------------------------------------------- sağlık skoru
def strong(**kw):
    c = company(**kw)
    for y, g in ((2021, 1.0), (2022, 1.1), (2023, 1.21), (2024, 1.331)):
        c.facts[y].update(revenue=F(1000 * g, y), net_income=F(250 * g, y), total_assets=F(1000, y),
                          equity=F(600, y), gross_profit=F(600 * g, y), total_debt=F(100, y), cash=F(200, y),
                          ebitda=F(400, y), operating_income=F(350, y), interest_expense=F(-10, y),
                          free_cash_flow=F(200 * g, y), operating_cash_flow=F(300 * g, y))
    return c


def test_lin_thresholds():
    assert lin(0.0, 0.0, 0.2) == 0 and lin(0.1, 0.0, 0.2) == 50 and lin(0.5, 0.0, 0.2) == 100
    assert lin(4.0, 4.0, 0.0) == 0 and lin(1.0, 4.0, 0.0) == 75 and lin(-1, 4.0, 0.0) == 100


def test_health_strong_company():
    h = health(strong())
    assert h["status"] == "ok" and h["fiscal_year"] == 2024
    chk = {c["key"]: c for cat in h["categories"] for c in cat["checks"]}
    assert chk["net_margin"]["value"] == pytest.approx(0.25) and chk["net_margin"]["score"] == 100
    assert chk["revenue_growth"]["value"] == pytest.approx(0.10)
    assert chk["revenue_growth"]["score"] == pytest.approx(75)          # -5% -> 0, 15% -> 100
    assert chk["net_debt_ebitda"]["value"] == pytest.approx(-0.25) and chk["net_debt_ebitda"]["score"] == 100
    assert chk["equity_ratio"]["score"] == 100 and chk["fcf_consistency"]["score"] == 100
    assert h["rating"] >= 4.2 and h["label"] == "Güçlü"
    assert h["rating"] == pytest.approx(1 + 4 * h["score"] / 100)
    assert h["previous"]["fiscal_year"] == 2023
    assert any(x["kind"] == "strength" for x in h["highlights"])
    assert "highlights" not in health(strong(), with_highlights=False)


def test_health_weak_company_and_losses():
    c = strong()
    c.facts[2024].update(net_income=F(-50, 2024), equity=F(50, 2024), total_debt=F(2000, 2024), cash=F(0, 2024),
                         ebitda=F(-10, 2024), free_cash_flow=F(-100, 2024), operating_income=F(-20, 2024))
    h = health(c)
    chk = {c["key"]: c for cat in h["categories"] for c in cat["checks"]}
    assert chk["net_margin"]["score"] == 0 and chk["net_debt_ebitda"]["score"] == 0
    assert chk["earnings_growth"]["score"] == 0 and chk["earnings_growth"]["note"] == "Son yıl net zarar."
    assert h["rating"] < 2.6 and h["previous"]["change"] < 0
    assert any(x["kind"] == "weakness" for x in h["highlights"])


def test_health_banks_skip_leverage_checks():
    h = health(strong(is_financial=True))
    keys = {c["key"] for cat in h["categories"] for c in cat["checks"]}
    assert not keys & {"net_debt_ebitda", "interest_coverage", "fcf_margin", "gross_margin"}
    assert any("Banka" in n for n in h["notes"])


def test_health_insufficient_data():
    c = company()
    c.facts = {2024: {"net_income": F(100, 2024), "equity": F(500, 2024)}}
    assert health(c)["status"] == "insufficient"
    c.facts = {}
    assert health(c)["status"] == "insufficient"


# ---------------------------------------------------------------- uç noktalar
def test_endpoints_gated_by_plan(s):
    x = Security(symbol="TST", yahoo_symbol="TST", market="US", price_currency="USD", reporting_currency="USD",
                 last_price=150, last_price_date=date(2025, 6, 30), shares_outstanding=10)
    s.add(x)
    s.flush()
    for y in (2021, 2022, 2023, 2024):
        for metric, v in (("net_income", 100), ("equity", 500), ("shares_diluted", 10), ("revenue", 1000 + y),
                          ("total_assets", 1000), ("free_cash_flow", 80), ("operating_cash_flow", 120)):
            s.add(FinancialFact(security_id=x.id, metric=metric, period_end=date(y, 12, 31), fiscal_year=y,
                                value=v, currency=None if metric == "shares_diluted" else "USD", source="sec",
                                filed=date(y + 1, 2, 1)))
        s.add(PriceBar(security_id=x.id, day=date(y, 12, 31), close=150.0))
    s.add(PriceBar(security_id=x.id, day=date(2025, 6, 30), close=150.0))
    s.commit()
    c = TestClient(app_())
    assert c.get("/api/securities/TST/fair-value").status_code == 403      # ücretsiz plan
    assert c.get("/api/securities/TST/health").status_code == 403
    uid = c.post("/api/admin/users", json={"email": "f@test", "plan": "pro"}, headers=A).json()["id"]
    h = {"X-User-Id": str(uid)}
    r = c.get("/api/securities/TST/fair-value", headers=h).json()
    assert r["fair_value"] is not None and Mo(r, "pe_history")["value"] == pytest.approx(150)
    assert "varsayılan" in r["assumptions"][0] or "%" in r["assumptions"][0]
    r = c.get("/api/securities/TST/health", headers=h).json()
    assert r["status"] == "ok" and "locked" not in r
    # yönetici ipuçlarını Pro+'ya taşırsa Pro kullanıcı skoru görür ama öne çıkanlar kilitli
    c.post("/api/admin/features/pro_tips/move", json={"from_plan": "pro_plus"}, headers=A)
    r = c.get("/api/securities/TST/health", headers=h).json()
    assert r["highlights"] == [] and r["locked"] == ["pro_tips"]
    assert c.get("/api/securities/NOPE/health", headers=h).status_code == 404


def app_():
    from app.main import app
    return app
