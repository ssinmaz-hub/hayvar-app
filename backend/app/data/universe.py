"""Hisse evreni: hangi hisseleri takip ediyoruz.

ABD: Nasdaq Trader sembol dizinleri (Nasdaq, NYSE, NYSE American, Arca...).
BIST: başlangıç listesi (aşağıda). Endeks üç ayda bir değişir; KAP/Borsa İstanbul
kaynağı eklendiğinde bu liste otomatik güncellenecek.
"""
import re

from .http import get

NASDAQ_LISTED = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt"
OTHER_LISTED = "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt"

EXCHANGE_NAMES = {"A": "NYSE American", "N": "NYSE", "P": "NYSE Arca", "Z": "Cboe BZX",
                  "V": "IEX", "Q": "Nasdaq"}

# Adi hisse olmayanları ayıkla (varant, hak, birim, imtiyazlı, tahvil...).
_EXCLUDE = re.compile(r"\b(warrants?|rights?|units?|preferred|depositary shares? representing|notes due|"
                      r"debentures?|subordinated|% |trust preferred)\b", re.I)

# BIST başlangıç listesi: BIST 100'ün büyük ve likit bölümü. Yahoo sembolü: <KOD>.IS
BIST_START = [
    "AEFES", "AGHOL", "AKBNK", "AKSA", "AKSEN", "ALARK", "ARCLK", "ASELS", "ASTOR", "BIMAS",
    "BRSAN", "BRYAT", "CCOLA", "CIMSA", "DOAS", "DOHOL", "EKGYO", "ENJSA", "ENKAI", "EREGL",
    "FROTO", "GARAN", "GUBRF", "HALKB", "HEKTS", "ISCTR", "ISMEN", "KCHOL", "KONTR",
    "KRDMD", "MAVI", "MGROS", "MPARK", "OTKAR", "OYAKC", "PETKM", "PGSUS", "SAHOL", "SASA",
    "SISE", "SKBNK", "SOKM", "TABGD", "TAVHL", "TCELL", "THYAO", "TKFEN", "TOASO", "TSKB",
    "TTKOM", "TTRAK", "TUPRS", "TURSG", "ULKER", "VAKBN", "VESBE", "VESTL", "YKBNK", "ZOREN",
]


def _parse_pipe(text: str) -> list[dict]:
    lines = [l for l in text.splitlines() if l and not l.startswith("File Creation Time")]
    header = lines[0].split("|")
    return [dict(zip(header, l.split("|"))) for l in lines[1:]]


def us_common_stocks() -> list[dict]:
    """[{symbol, name, exchange}] — ETF'ler, test hisseleri ve hisse dışı kâğıtlar hariç."""
    out = []
    for row in _parse_pipe(get(NASDAQ_LISTED).text):
        if row.get("Test Issue") == "Y" or row.get("ETF") == "Y":
            continue
        out.append({"symbol": row["Symbol"], "name": row["Security Name"], "exchange": "Nasdaq"})
    for row in _parse_pipe(get(OTHER_LISTED).text):
        if row.get("Test Issue") == "Y" or row.get("ETF") == "Y":
            continue
        out.append({"symbol": row["ACT Symbol"], "name": row["Security Name"],
                    "exchange": EXCHANGE_NAMES.get(row.get("Exchange", ""), row.get("Exchange"))})
    return [r for r in out if r["symbol"] and not _EXCLUDE.search(r["name"] or "")
            and re.fullmatch(r"[A-Z]{1,5}(\.[A-Z])?", r["symbol"])]


def us_etfs() -> list[dict]:
    """[{symbol, name, exchange}] — borsada işlem gören fonlar (ETF/ETN), test kâğıtları hariç."""
    out = []
    for row in _parse_pipe(get(NASDAQ_LISTED).text):
        if row.get("ETF") == "Y" and row.get("Test Issue") != "Y":
            out.append({"symbol": row["Symbol"], "name": row["Security Name"], "exchange": "Nasdaq"})
    for row in _parse_pipe(get(OTHER_LISTED).text):
        if row.get("ETF") == "Y" and row.get("Test Issue") != "Y":
            out.append({"symbol": row["ACT Symbol"], "name": row["Security Name"],
                        "exchange": EXCHANGE_NAMES.get(row.get("Exchange", ""), row.get("Exchange"))})
    return [r for r in out if r["symbol"] and re.fullmatch(r"[A-Z]{1,5}", r["symbol"])]


def yahoo_symbol(symbol: str, market: str) -> str:
    if market == "BIST":
        return f"{symbol}.IS"
    return symbol.replace(".", "-")  # BRK.B -> BRK-B
