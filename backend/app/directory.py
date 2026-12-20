"""Uygulamaya gömülen sembol dizini: kod <-> ad eşlemesi (işlem formunda otomatik tamamlama).

Çıktı `packages/core/fixtures/instruments.json`: {"generated", "sources", "items": [[pazar, kod, ad, tür]]}
  pazar: "US" | "BIST"   tür: "s" (hisse) | "e" (ETF/ETN)
Kaynaklar: Nasdaq Trader sembol dizinleri (ABD hisse ve ETF), Yahoo (BIST şirket adları).
Fiyat içermez; yalnızca adlar. `python -m app.cli directory` ile yenilenir.
"""
import json
import re
from datetime import date
from pathlib import Path

from .data import yahoo
from .data.universe import BIST_START, us_common_stocks, us_etfs
from .data.http import FetchError

OUT = Path(__file__).resolve().parents[2] / "packages" / "core" / "fixtures" / "instruments.json"

# "Apple Inc. - Common Stock" -> "Apple Inc."; "Alphabet Inc. - Class A Common Stock" -> "Alphabet Inc. Class A"
_SUFFIX = re.compile(r"\s*-?\s*(common stock|ordinary shares?|common shares?|class [a-z] ordinary shares?|"
                     r"american depositary shares?|shares of beneficial interest|common units?)\b.*$", re.I)
_CLASS = re.compile(r"\s+-\s+(class [a-z])\s+(common stock|ordinary shares?|common shares?)\b.*$", re.I)


def clean_stock_name(name: str) -> str:
    n = (name or "").strip()
    m = _CLASS.search(n)
    if m:
        return n[:m.start()].strip() + " " + m.group(1).title()
    n = _SUFFIX.sub("", n).strip()
    return re.sub(r"\s+-$", "", n).strip() or name.strip()


def clean_bist_name(name: str) -> str:
    n = re.sub(r"\s+", " ", name or "").strip()
    n = re.sub(r"\b(Anonim Sirketi|Anonim Şirketi|Anonim Ortakligi|Anonim Ortaklığı|A\.S\.|A\.Ş\.)\s*$", "A.Ş.", n, flags=re.I)
    return n


def build(bist_names: dict[str, str] | None = None) -> dict:
    items: dict[tuple[str, str], list] = {}
    for st in us_common_stocks():
        items[("US", st["symbol"])] = ["US", st["symbol"], clean_stock_name(st["name"]), "s"]
    for et in us_etfs():
        items[("US", et["symbol"])] = ["US", et["symbol"], et["name"].strip(), "e"]
    names = bist_names if bist_names is not None else fetch_bist_names()
    for sym in BIST_START:
        items[("BIST", sym)] = ["BIST", sym, clean_bist_name(names.get(sym) or sym), "s"]
    rows = sorted(items.values(), key=lambda r: (r[0] != "BIST", r[1]))
    return {"generated": date.today().isoformat(),
            "sources": ["Nasdaq Trader sembol dizinleri", "Yahoo Finance (BIST adları)"],
            "items": rows}


def fetch_bist_names() -> dict[str, str]:
    out = {}
    for sym in BIST_START:
        try:
            out[sym] = yahoo.daily_bars(f"{sym}.IS", range_="5d").get("name") or sym
        except FetchError:
            out[sym] = sym
    return out


def write(path: Path = OUT) -> int:
    d = build()
    path.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")).replace('],[', '],\n['), encoding="utf-8")
    return len(d["items"])


_index: dict[str, list] | None = None


def lookup(symbol: str) -> list | None:
    """Gömülü dizinde kod: [pazar, kod, ad, tür] veya None (dosya yoksa da None)."""
    global _index
    if _index is None:
        try:
            items = json.loads(OUT.read_text(encoding="utf-8"))["items"]
        except (OSError, ValueError, KeyError):
            items = []
        _index = {}
        for r in items:
            _index.setdefault(r[1], r)       # aynı kod iki pazarda varsa ilk (BIST) kalır
    return _index.get(symbol.upper())
