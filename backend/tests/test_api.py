from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from app.models import FinancialFact, Security

A = {"X-Admin-Token": "t"}


def _client_with_data(s):
    sec = Security(symbol="TEST", yahoo_symbol="TEST", market="US", price_currency="USD",
                   reporting_currency="USD", last_price=10, shares_outstanding=100)
    s.add(sec)
    s.flush()
    for y in range(2015, 2025):
        s.add(FinancialFact(security_id=sec.id, metric="revenue", period_end=date(y, 12, 31),
                            fiscal_year=y, value=y, currency="USD", value_usd=y, value_try=y * 30,
                            source="sec"))
    s.commit()
    return TestClient(app)


def test_history_limit_follows_plan(s):
    c = _client_with_data(s)
    r = c.get("/api/securities/TEST/financials").json()          # ziyaretçi = Ücretsiz = 3 yıl
    assert r["years"] == [2024, 2023, 2022] and r["hidden_years"] == 7
    uid = c.post("/api/admin/users", json={"email": "a@test", "plan": "pro"}, headers=A).json()["id"]
    r = c.get("/api/securities/TEST/financials", headers={"X-User-Id": str(uid)}).json()
    assert len(r["years"]) == 10
    r = c.get("/api/securities/TEST/financials?currency=TRY").json()
    assert r["rows"]["2024"]["revenue"] == 2024 * 30


def test_admin_requires_token_and_moves(s):
    c = _client_with_data(s)
    assert c.get("/api/admin/matrix").status_code == 401
    m = c.post("/api/admin/features/fair_value/move", json={"from_plan": "pro_plus"}, headers=A).json()
    fv = next(f for f in m["features"] if f["key"] == "fair_value")
    assert fv["plans"]["pro"]["enabled"] is False and fv["plans"]["pro_plus"]["enabled"] is True
    m = c.put("/api/admin/plans/free/features/alert_price", json={"limit": 5}, headers=A).json()
    ap = next(f for f in m["features"] if f["key"] == "alert_price")
    assert ap["plans"]["free"]["limit"] == 5
    m = c.put("/api/admin/plans/pro", json={"price_monthly": 249}, headers=A).json()
    assert next(p for p in m["plans"] if p["key"] == "pro")["price_monthly"] == 249


def test_user_plan_switch_changes_entitlements(s):
    c = _client_with_data(s)
    uid = c.post("/api/admin/users", json={"email": "b@test"}, headers=A).json()["id"]
    h = {"X-User-Id": str(uid)}
    assert c.get("/api/me/entitlements", headers=h).json()["features"]["fair_value"]["enabled"] is False
    c.put(f"/api/admin/users/{uid}/plan", json={"plan": "pro"}, headers=A)
    assert c.get("/api/me/entitlements", headers=h).json()["features"]["fair_value"]["enabled"] is True


def test_fx_endpoints(s):
    from app.models import FxRate
    s.add_all([FxRate(base="USD", quote="TRY", day=date(2026, 1, 2), rate=43.0),
               FxRate(base="USD", quote="TRY", day=date(2026, 1, 5), rate=43.2),
               FxRate(base="EUR", quote="TRY", day=date(2026, 1, 5), rate=50.1)])
    s.commit()
    c = TestClient(app)
    assert c.get("/api/fx/latest").json() == {"day": "2026-01-05", "rates": {"USD": 43.2, "EUR": 50.1}}
    assert c.get("/api/fx/USD/2026-01-04").json()["rate"] == 43.0   # hafta sonu -> önceki gün
