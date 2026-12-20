from app.data.sec import annual_facts


def _f(val, start, end, filed, form="10-K"):
    d = {"val": val, "end": end, "filed": filed, "form": form, "fp": "FY", "accn": filed}
    if start:
        d["start"] = start
    return d


FACTS = {"facts": {"us-gaap": {
    # Eski etiket 2018, yeni etiket 2019: tek seriye birleşmeli
    "SalesRevenueNet": {"units": {"USD": [_f(100, "2018-01-01", "2018-12-31", "2019-02-01")]}},
    "Revenues": {"units": {"USD": [
        _f(120, "2019-01-01", "2019-12-31", "2020-02-01"),
        _f(30, "2019-10-01", "2019-12-31", "2020-02-01"),          # çeyrek: alınmamalı
    ]}},
    "NetIncomeLoss": {"units": {"USD": [
        _f(10, "2019-01-01", "2019-12-31", "2020-02-01"),
        _f(11, "2019-01-01", "2019-12-31", "2021-02-01"),          # sonraki raporda düzeltilmiş
        _f(9, "2018-01-01", "2018-12-31", "2019-02-01"),
    ]}},
    "Assets": {"units": {"USD": [
        _f(500, None, "2019-12-31", "2020-02-01"),
        _f(450, None, "2019-06-30", "2020-02-01"),                 # yıl sonu değil: alınmamalı
    ]}},
    "WeightedAverageNumberOfDilutedSharesOutstanding": {"units": {"shares": [
        _f(1000, "2019-01-01", "2019-12-31", "2020-02-01")]}},
}}}


def test_annual_facts():
    rows = {(r["metric"], r["fiscal_year"]): r for r in annual_facts(FACTS)}
    assert rows[("revenue", 2018)]["value"] == 100 and rows[("revenue", 2019)]["value"] == 120
    assert rows[("net_income", 2019)]["value"] == 11
    assert rows[("total_assets", 2019)]["value"] == 500
    assert not any(k[0] == "total_assets" and r["period_end"].month == 6 for k, r in rows.items())
    assert rows[("shares_diluted", 2019)]["currency"] is None
    assert rows[("revenue", 2019)]["currency"] == "USD"
