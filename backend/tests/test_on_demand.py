"""İstek üzerine fiyat yükleme: dizindeki kod eklenir, fiyat yüklenir; dizin dışı kod eklenmez."""
from datetime import date, datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import directory as D
from app import ingest
from app.data.http import FetchError
from app.models import Security

BARS = {"currency": "USD", "name": "ProShares UltraPro S&P 500", "bars": [
    {"day": date(2026, 12, 17), "open": 1, "high": 1, "low": 1, "close": 101.0, "adj_close": 101.0, "volume": 1},
    {"day": date(2026, 12, 18), "open": 1, "high": 1, "low": 1, "close": 103.5, "adj_close": 103.5, "volume": 1}]}


def fake_lookup(sym):
    return {"UPRO": ["US", "UPRO", "ProShares UltraPro S&P 500", "e"]}.get(sym)


def test_on_demand_load_and_refresh(s):
    calls = []
    def bars(sym, range_="10y"):
        calls.append(sym)
        return BARS
    with patch.object(D, "lookup", fake_lookup), patch.object(ingest.yahoo, "daily_bars", bars):
        c = TestClient(app_())
        r = c.get("/api/securities/UPRO").json()
        assert r["price"] == 103.5 and calls == ["UPRO"]
        assert c.get("/api/securities/upro/prices").json()[-1]["close"] == 103.5
        assert calls == ["UPRO"]                                  # taze: yeniden çekilmez
        x = s.query(Security).filter_by(symbol="UPRO").one()
        x.prices_updated_at = datetime.utcnow() - timedelta(hours=13)
        s.commit()
        c.get("/api/securities/UPRO")
        assert calls == ["UPRO", "UPRO"]                          # eskimiş: yenilenir
        assert c.get("/api/securities/NOTREAL").status_code == 404
        assert s.query(Security).filter_by(symbol="NOTREAL").count() == 0


def test_network_error_keeps_record(s):
    def boom(sym, range_="10y"):
        raise FetchError("ağ yok")
    with patch.object(D, "lookup", fake_lookup), patch.object(ingest.yahoo, "daily_bars", boom):
        r = TestClient(app_()).get("/api/securities/UPRO")
        assert r.status_code == 200 and r.json()["price"] is None


def app_():
    from app.main import app
    return app
