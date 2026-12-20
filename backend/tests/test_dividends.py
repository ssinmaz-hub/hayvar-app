from datetime import date

from fastapi.testclient import TestClient

from app.dividends import build_row, change, dividend_list, tone
from app.models import FxRate, CorporateAction, FinancialFact, PriceBar, Security


def test_change_and_tone():
    assert change(100, 150) == 0.5 and change(100, 50) == -0.5
    assert change(-10, 5) == 1.0 and change(10, -5) == -1.5 and change(None, 5) is None
    assert tone([0.5, 0.5]) == 1.0 and tone([-0.25, -0.25]) == -0.5
    assert tone([0.4, -0.4]) == 0.0           # çelişen işaret: nötr
    assert tone([None, None]) is None and tone([None, 0.25]) == 0.5


def seed(s, sym="TEST", bank=False):
    x = Security(symbol=sym, yahoo_symbol=sym + ".IS", market="BIST", price_currency="TRY", reporting_currency="TRY",
                 name="Test A.Ş.", last_price=20.0, last_price_date=date(2026, 12, 18))
    s.add(x); s.flush()
    for d, c in [(date(2024, 5, 9), 10.0), (date(2024, 5, 10), 9.0), (date(2025, 5, 8), 20.0),
                 (date(2025, 11, 6), 25.0), (date(2025, 11, 7), 24.0)]:
        s.add(PriceBar(security_id=x.id, day=d, close=c))
    for d, v in [(date(2024, 5, 10), 1.0), (date(2025, 5, 9), 1.0), (date(2025, 11, 7), 2.5)]:
        s.add(CorporateAction(security_id=x.id, kind="dividend", day=d, value=v))
    for fy, e, n in [(2023, 100, 50), (2024, 150, 60), (2025, 120, 80)]:
        for m, v in (("ebitda", e), ("net_income", n)):
            s.add(FinancialFact(security_id=x.id, metric=m, period_end=date(fy, 12, 31), fiscal_year=fy, value=v,
                                value_usd=v / 30, currency="TRY", source="yahoo"))
    s.commit()
    return x


def test_yield_uses_prior_close_and_averages_within_year(s):
    seed(s)
    row = dividend_list(s, date(2026, 12, 20))["rows"][0]
    y = {o["year"]: o for o in row["years"]}
    assert y[2024]["payments"][0]["price"] == 10.0          # ödeme gününden önceki son kapanış
    assert abs(y[2024]["yield"] - 0.10) < 1e-9
    # 2025: 1/20 = %5 ve 2,5/25 = %10 → ortalama %7,5 (toplam değil)
    assert abs(y[2025]["yield"] - 0.075) < 1e-9 and y[2025]["total"] == 3.5
    assert y[2022]["yield"] is None and y[2026]["yield"] is None
    assert row["paid_years"] == 2
    assert abs(row["avg_yield"] - (0.10 + 0.075) / 5) < 1e-9     # ödenmeyen yıl %0
    assert abs(row["avg_paid_yield"] - 0.0875) < 1e-9


def test_financial_cells(s):
    seed(s)
    fin = {f["year"]: f for f in dividend_list(s, date(2026, 12, 20))["rows"][0]["financials"]}
    assert list(fin) == [2023, 2024, 2025]
    assert fin[2023]["ebitda"]["change_nominal"] is None            # önceki yıl yok
    assert fin[2024]["tone_nominal"] > 0 and fin[2024]["ebitda"]["value"] == 150
    assert fin[2025]["ebitda"]["change_nominal"] < 0 < fin[2025]["net_income"]["change_nominal"]
    assert fin[2025]["tone_nominal"] == 0.0                         # FAVÖK düştü, kâr arttı: nötr


def test_bank_has_no_ebitda_and_no_dividend_excluded(s):
    seed(s, "AKBNK")
    s.add(Security(symbol="NODIV", yahoo_symbol="NODIV.IS", market="BIST", price_currency="TRY")); s.commit()
    rows = dividend_list(s, date(2026, 12, 20))["rows"]
    assert [r["symbol"] for r in rows] == ["AKBNK"]
    f = rows[0]["financials"][1]
    assert f["ebitda"] is None and f["net_income"] is not None and f["tone_nominal"] > 0
    assert rows[0]["ebitda_note"]


def test_endpoint_is_plan_gated(s):
    from app.main import app
    seed(s)
    c = TestClient(app)
    assert c.get("/api/dividends/bist").status_code == 403           # ücretsiz plan
    from app.models import User, Plan
    pro = s.query(Plan).filter_by(key="pro").one()
    u = User(email="p@example.com", plan_id=pro.id); s.add(u); s.commit()
    r = c.get("/api/dividends/bist", headers={"X-User-Id": str(u.id)})
    assert r.status_code == 200 and r.json()["rows"][0]["symbol"] == "TEST"


def test_all_rows_share_the_same_financial_years(s):
    seed(s, "AAA")
    y = seed(s, "BBB")
    for f in s.query(FinancialFact).filter_by(security_id=y.id, fiscal_year=2025).all():
        s.delete(f)
    s.commit()                                    # BBB'nin son yılı 2024; AAA'nın 2025
    rows = dividend_list(s, date(2026, 12, 20))["rows"]
    assert all([c["year"] for c in r["financials"]] == [2023, 2024, 2025] for r in rows)
    b = next(r for r in rows if r["symbol"] == "BBB")
    assert b["financials"][-1]["ebitda"] is None


def test_quarterly_block_uses_annual_minus_q4_when_prior_quarters_missing(s):
    x = seed(s)
    def q(metric, y, qq, v):
        s.add(FinancialFact(security_id=x.id, metric=metric, period_end=date(y, qq * 3, 28 if qq in (1, 4) else 30),
                            fiscal_year=y, value=v, value_usd=v / 30, currency="TRY", source="yahoo"))
    for fy in (2024, 2025):
        s.add(FinancialFact(security_id=x.id, metric="revenue", period_end=date(fy, 12, 31), fiscal_year=fy,
                            value=1000.0 * (fy - 2023), value_usd=1000.0 * (fy - 2023) / 30, currency="TRY", source="yahoo"))
    q("q_revenue", 2025, 3, 300); q("q_revenue", 2025, 4, 400)            # Yahoo yalnızca son çeyrekleri verir
    q("q_revenue", 2026, 1, 500); q("q_revenue", 2026, 2, 600); q("q_revenue", 2026, 3, 700)
    s.commit()
    qb = dividend_list(s, date(2026, 12, 20))["rows"][0]["quarterly"]
    assert qb["reported"] == [1, 2, 3] and qb["quarters"][3]["reported"] is False
    assert qb["quarters"][2]["revenue"]["change_nominal"] == (700 - 300) / 300       # 3. çeyrek: doğrudan
    assert qb["quarters"][0]["revenue"]["change_nominal"] is None                      # 1. çeyrek: geçen yıl çeyreği yok
    ytd = qb["ytd"]["revenue"]
    assert ytd["value"] == 1800 and ytd["prev"] == 2000 - 400                          # 9 ay = yıllık - 4. çeyrek
    assert abs(ytd["change_nominal"] - (1800 - 1600) / 1600) < 1e-9


def test_usd_uses_period_end_rate(s):
    seed(s)
    for d, r in [(date(2023, 12, 29), 30.0), (date(2024, 12, 31), 36.0), (date(2025, 12, 31), 45.0)]:
        s.add(FxRate(base="USD", quote="TRY", day=d, rate=r))
    s.commit()
    fin = {f["year"]: f for f in dividend_list(s, date(2026, 12, 20))["rows"][0]["financials"]}
    e24 = fin[2024]["ebitda"]
    assert abs(e24["usd"] - 150 / 36) < 1e-9 and abs(e24["prev_usd"] - 100 / 30) < 1e-9
    assert abs(e24["change_usd"] - ((150 / 36) / (100 / 30) - 1)) < 1e-9    # TL +%50 ama dolar +%25
    assert e24["change_nominal"] == 0.5
