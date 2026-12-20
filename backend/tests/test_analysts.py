"""Analist görüşleri: plan kilidi, içe aktarma doğrulaması, sunum."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.analysts import present
from app.models import AnalystConsensus, Security

A = {"X-Admin-Token": "t"}


def sec(**kw):
    d = dict(symbol="TST", yahoo_symbol="TST", market="US", price_currency="USD", reporting_currency="USD",
             last_price=155.07, last_price_date=date(2026, 12, 18))
    d.update(kw)
    return Security(**d)


def test_present_shares_and_range():
    row = AnalystConsensus(as_of=date(2026, 12, 18), source="Lisanslı kaynak", buy=44, hold=5, sell=1,
                           target_low=90, target_median=150, target_high=300, target_count=50, target_currency="USD")
    r = present(sec(), row, today=date(2026, 12, 20))
    assert r["analysts"] == 50 and r["shares"]["buy"] == pytest.approx(0.88)
    assert r["target"]["vs_price"]["median"] == pytest.approx(150 / 155.07 - 1)     # −%3,27
    assert r["target"]["vs_price"]["high"] == pytest.approx(300 / 155.07 - 1)       # +%93,46
    assert r["notes"] == [] and "tavsiyesi değildir" in r["disclaimer"]


def test_present_stale_few_and_currency_mismatch():
    row = AnalystConsensus(as_of=date(2026, 9, 1), source="K", buy=1, hold=1, sell=0,
                           target_median=10, target_currency="USD")
    r = present(sec(market="BIST", price_currency="TRY"), row, today=date(2026, 12, 20))
    assert r["target"]["vs_price"] is None
    assert len(r["notes"]) == 3        # kur uyuşmazlığı, eski veri, az analist


def test_endpoint_plan_gate_and_import(s):
    s.add(sec())
    s.commit()
    c = TestClient(app_())
    rows = [{"symbol": "TST", "as_of": "2026-12-18", "source": "K", "buy": 8, "hold": 2, "sell": 0,
             "target_low": 90, "target_median": 150, "target_high": 300, "target_currency": "usd"},
            {"symbol": "NOPE", "as_of": "2026-12-18", "source": "K"}]
    assert c.post("/api/admin/analysts", json=rows).status_code in (401, 403)
    r = c.post("/api/admin/analysts", json=rows, headers=A).json()
    assert r == {"imported": 1, "unknown_symbols": ["NOPE"]}
    # aynı hisse+tarih+kaynak güncellenir, yeni satır açmaz
    rows[0]["buy"] = 9
    c.post("/api/admin/analysts", json=rows[:1], headers=A)
    assert s.query(AnalystConsensus).count() == 1
    bad = dict(rows[0], target_low=400)
    assert c.post("/api/admin/analysts", json=[bad], headers=A).status_code == 422

    assert c.get("/api/securities/TST/analysts").status_code == 403            # ücretsiz plan
    uid = c.post("/api/admin/users", json={"email": "a@test", "plan": "pro"}, headers=A).json()["id"]
    h = {"X-User-Id": str(uid)}
    r = c.get("/api/securities/TST/analysts", headers=h).json()
    assert r["ratings"]["buy"] == 9 and r["target"]["currency"] == "USD" and r["source"] == "K"
    # yönetici özelliği Pro+'ya taşırsa Pro kullanıcı 403 alır; ücretsize açarsa herkes görür
    c.post("/api/admin/features/analyst_consensus/move", json={"from_plan": "pro_plus"}, headers=A)
    assert c.get("/api/securities/TST/analysts", headers=h).status_code == 403
    c.post("/api/admin/features/analyst_consensus/move", json={"from_plan": "free"}, headers=A)
    assert c.get("/api/securities/TST/analysts").status_code == 200


def test_no_data_is_404(s):
    s.add(sec())
    s.commit()
    c = TestClient(app_())
    uid = c.post("/api/admin/users", json={"email": "b@test", "plan": "pro"}, headers=A).json()["id"]
    assert c.get("/api/securities/TST/analysts", headers={"X-User-Id": str(uid)}).status_code == 404


def app_():
    from app.main import app
    return app
