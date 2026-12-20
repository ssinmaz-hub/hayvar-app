from datetime import date

from app.data.currency import FxTable, detect_reporting_currency


def test_override_wins():
    assert detect_reporting_currency("THYAO", ["TRY", "USD"], "TRY")[:2] == ("USD", "override")


def test_mixed_labels_choose_foreign_and_warn():
    ccy, src, note = detect_reporting_currency("XYZ", ["TRY", "USD", "TRY", "USD"], "TRY")
    assert (ccy, src) == ("USD", "inferred") and note


def test_single_label():
    assert detect_reporting_currency("ASELS", ["TRY"] * 4, "TRY") == ("TRY", "label", None)


def test_conversion_stock_vs_flow():
    fx = FxTable({"USD": [(date(2024, 1, 1), 30.0), (date(2024, 12, 31), 35.0)]})
    usd, tr = fx.convert("total_assets", 10.0, "USD", date(2024, 12, 31))   # dönem sonu kuru
    assert (usd, tr) == (10.0, 350.0)
    usd, tr = fx.convert("revenue", 10.0, "USD", date(2024, 12, 31))        # yıllık ortalama
    assert tr == 325.0
    usd, tr = fx.convert("revenue", 325.0, "TRY", date(2024, 12, 31))
    assert usd == 10.0
    assert fx.convert("shares_outstanding", 5, None, date(2024, 12, 31)) == (None, None)


def test_name_match():
    from app.ingest import _names_match
    assert _names_match("Exxon Mobil Corporation", "ExxonMobil Holdings Corporation")
    assert _names_match("Apple Inc.", "Apple Inc")
    assert not _names_match("Apple Inc.", "Microsoft Corporation")
