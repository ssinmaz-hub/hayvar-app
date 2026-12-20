"""Sembol dizini: ad temizleme ve çıktı biçimi (ağ yok)."""
from unittest.mock import patch

from app import directory as D


def test_clean_names():
    assert D.clean_stock_name("Apple Inc. - Common Stock") == "Apple Inc."
    assert D.clean_stock_name("Alphabet Inc. - Class A Common Stock") == "Alphabet Inc. Class A"
    assert D.clean_stock_name("Taiwan Semiconductor Manufacturing Company Ltd.") == "Taiwan Semiconductor Manufacturing Company Ltd."
    assert D.clean_bist_name("Koç Holding Anonim Sirketi") == "Koç Holding A.Ş."


def test_build_merges_and_marks_kind():
    with patch.object(D, "us_common_stocks", return_value=[{"symbol": "AAPL", "name": "Apple Inc. - Common Stock"}]), \
         patch.object(D, "us_etfs", return_value=[{"symbol": "UPRO", "name": "ProShares UltraPro S&P 500"}]), \
         patch.object(D, "BIST_START", ["THYAO"]):
        d = D.build(bist_names={"THYAO": "Türk Hava Yollari Anonim Ortakligi"})
    assert d["items"] == [["BIST", "THYAO", "Türk Hava Yollari A.Ş.", "s"],
                          ["US", "AAPL", "Apple Inc.", "s"], ["US", "UPRO", "ProShares UltraPro S&P 500", "e"]]
