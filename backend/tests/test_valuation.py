"""Değerleme motoru: sentetik verilerle elle hesaplanmış sonuçlar."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.models import CorporateAction, FinancialFact, PriceBar, Security
from app.valuation import Fact, ValuationInputs, compute, split_factor

A = {"X-Admin-Token": "t"}


def F(v, y=2024, src="sec", filed=None):
    return Fact(v, date(y, 12, 31), src, "test", filed or date(y + 1, 2, 1))


def base(**kw):
    facts = {2024: {"net_income": F(100), "equity": F(500), "revenue": F(1000), "shares_diluted": F(10),
                    "total_debt": F(200), "cash": F(50), "ebitda": F(150), "dividends_paid": F(-40),
                    "free_cash_flow": F(80)},
             2023: {"net_income": F(80, 2023), "equity": F(300, 2023), "shares_diluted": F(10, 2023),
                    "ebitda": F(120, 2023), "total_debt": F(200, 2023), "cash": F(40, 2023)}}
    d = dict(symbol="T", market="US", price=200.0, price_day=date(2025, 6, 30), price_currency="USD",
             reporting_currency="USD", shares_outstanding=10.0, facts=facts,
             closes=[(date(2023, 12, 29), 100.0), (date(2024, 12, 31), 150.0), (date(2025, 6, 30), 200.0)],
             dividends=[(date(2024, 8, 1), 2.0), (date(2025, 2, 1), 2.0), (date(2023, 8, 1), 1.0)])
    d.update(kw)
    return ValuationInputs(**d)


def M(r, k):
    return next(m for m in r["metrics"] if m["key"] == k)


def test_core_multiples_by_hand():
    r = compute(base())
    assert r["fiscal_year"] == 2024 and r["market_cap"] == 2000
    assert M(r, "pe")["value"] == pytest.approx(20)                # 2000 / 100
    assert M(r, "pb")["value"] == pytest.approx(4)                 # 2000 / 500
    assert M(r, "ev_ebitda")["value"] == pytest.approx(2150 / 150)  # (2000+200-50)/150
    assert M(r, "net_debt_ebitda")["value"] == pytest.approx(1)    # (200-50)/150
    assert M(r, "dividend_yield")["value"] == pytest.approx(4 / 200)  # son 12 ay: 2+2
    assert M(r, "payout_ratio")["value"] == pytest.approx(0.4)     # 40/100 (ABD: aynı yıl)
    assert M(r, "roe")["value"] == pytest.approx(100 / 400)        # ortalama özkaynak
    assert M(r, "fcf_yield")["value"] == pytest.approx(0.04)
    # her çarpan formül ve girdi taşır
    assert all(m["formula"] and m["inputs"] for m in r["metrics"])


def test_history_and_median():
    r = compute(base())
    h = {x["fiscal_year"]: x for x in r["history"]}
    assert h[2024]["pe"] == pytest.approx(150 * 10 / 100)
    assert h[2023]["pe"] == pytest.approx(100 * 10 / 80)
    assert h[2023]["dividend_yield"] == pytest.approx(1 / 100)
    assert r["medians"]["pe"] is None                     # 3 yıldan az: medyan verilmez
    assert len(compute(base(), history_years=1)["history"]) == 1
    assert compute(base(), history_years=0)["history"] == []


def test_split_after_filing_rescales_shares():
    # 2:1 bölünme rapordan sonra: yıllık adet 10 -> bugünkü bazda 20; fiyatlar zaten düzeltilmiş
    inp = base(shares_outstanding=20.0, splits=[(date(2025, 3, 1), 2.0)], price=100.0)
    r = compute(inp)
    assert not any("tutmuyor" in n for n in r["notes"])
    assert M(r, "pe")["value"] == pytest.approx(100 * 20 / 100)
    assert split_factor(inp.splits, date(2025, 1, 1)) == 2 and split_factor(inp.splits, date(2025, 4, 1)) == 1


def test_yahoo_shares_are_not_split_adjusted_twice():
    facts = base().facts
    facts[2024]["shares_diluted"] = F(20, src="yahoo")   # Yahoo zaten bugünkü bazda veriyor
    # FROTO gibi: bölünme rapordan SONRA, ama Yahoo adedi zaten yeni bazda
    r = compute(base(facts=facts, shares_outstanding=20.0, splits=[(date(2025, 5, 7), 2.0)], price=100.0))
    assert M(r, "pe")["value"] == pytest.approx(20)


def test_losses_and_negative_equity_are_not_numbers():
    facts = base().facts
    facts[2024]["net_income"] = F(-50)
    facts[2024]["equity"] = F(-10)
    r = compute(base(facts=facts))
    assert M(r, "pe")["value"] is None and M(r, "pe")["status"] == "negative"
    assert M(r, "pb")["status"] == "negative"
    assert M(r, "payout_ratio")["status"] == "negative"


def test_banks_skip_ev_multiples():
    r = compute(base(is_financial=True))
    assert M(r, "ev_ebitda")["status"] == "not_meaningful"
    assert M(r, "net_debt_ebitda")["status"] == "not_meaningful"
    assert M(r, "pe")["value"] == pytest.approx(20)


def test_unverifiable_shares_block_market_cap():
    facts = base().facts
    for y in facts:
        facts[y].pop("shares_diluted")
    r = compute(base(facts=facts))
    assert r["market_cap"] is None and M(r, "pe")["status"] == "unavailable"
    assert any("doğrulanamadı" in n for n in r["notes"])


def test_inconsistent_shares_fall_back_to_report():
    r = compute(base(shares_outstanding=3.0))   # çok sınıflı hissede tek sınıfın adedi gibi
    assert r["market_cap"] == 2000
    assert any("tutmuyor" in n for n in r["notes"])


def test_implied_shares_from_eps():
    facts = base().facts
    facts[2024].pop("shares_diluted")
    facts[2024]["eps_diluted"] = F(10)          # 100 / 10 = 10 adet
    assert compute(base(facts=facts))["market_cap"] == 2000


def test_price_currency_differs_from_reporting():
    # BIST'te TL fiyat, USD raporlama (THYAO gibi): piyasa değeri USD'ye çevrilir
    rates = {"USD": 40.0, "TRY": 1.0}
    inp = base(market="BIST", price_currency="TRY", reporting_currency="USD", price=8000.0,
               to_try=lambda c, d: rates.get(c))
    r = compute(inp)
    assert r["market_cap"] == pytest.approx(8000 * 10 / 40)
    assert M(r, "pe")["value"] == pytest.approx(20)
    assert any(i["label"] == "TRY→USD kur" for i in M(r, "pe")["inputs"])


def test_bist_payout_uses_previous_year_profit_and_holding_note():
    r = compute(base(market="BIST", price_currency="TRY", reporting_currency="TRY"))
    assert M(r, "payout_ratio")["value"] == pytest.approx(40 / 80)
    assert "2023 net kârı" in M(r, "payout_ratio")["formula"]
    r = compute(base(market="BIST", price_currency="TRY", reporting_currency="TRY", is_holding=True))
    assert M(r, "payout_ratio")["status"] == "not_meaningful"


def test_endpoint_gates_history_by_plan(s):
    x = Security(symbol="TST", yahoo_symbol="TST", market="US", price_currency="USD", reporting_currency="USD",
                 last_price=200, last_price_date=date(2025, 6, 30), shares_outstanding=10)
    s.add(x)
    s.flush()
    for y, ni in ((2021, 50), (2022, 60), (2023, 80), (2024, 100)):
        for metric, v in (("net_income", ni), ("equity", 500), ("shares_diluted", 10)):
            s.add(FinancialFact(security_id=x.id, metric=metric, period_end=date(y, 12, 31), fiscal_year=y,
                                value=v, currency=None if metric == "shares_diluted" else "USD", source="sec",
                                filed=date(y + 1, 2, 1)))
        s.add(PriceBar(security_id=x.id, day=date(y, 12, 31), close=100.0 + y - 2021))
    s.add(PriceBar(security_id=x.id, day=date(2025, 6, 30), close=200.0))
    s.add(CorporateAction(security_id=x.id, kind="dividend", day=date(2025, 1, 15), value=3.0))
    s.commit()
    c = TestClient(app_())
    r = c.get("/api/securities/TST/valuation").json()            # Ücretsiz: çarpanlar var, geçmiş kilitli
    assert M(r, "pe")["value"] == pytest.approx(20) and r["history"] == [] and r["locked"] == ["multiples_history"]
    uid = c.post("/api/admin/users", json={"email": "v@test", "plan": "pro"}, headers=A).json()["id"]
    r = c.get("/api/securities/TST/valuation", headers={"X-User-Id": str(uid)}).json()
    assert len(r["history"]) == 4 and r["medians"]["pe"]["years"] == 4
    # yönetici çarpanları ücretli plana taşırsa ücretsiz kullanıcı 403 alır
    c.post("/api/admin/features/multiples/move", json={"from_plan": "pro"}, headers=A)
    assert c.get("/api/securities/TST/valuation").status_code == 403


def app_():
    from app.main import app
    return app
