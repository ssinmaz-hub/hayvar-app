"""KAP (Kamuyu Aydınlatma Platformu) kâr payı bildirimleri.

Kaynak: www.kap.org.tr herkese açık bildirim sorgusu ve bildirim sayfaları. Yalnızca "Kar Payı Dağıtım
İşlemlerine İlişkin Bildirim" konulu bildirimler okunur; her bildirim bir kez indirilir ve yerel önbelleğe
yazılır (tekrar çalıştırmak yeni bildirimler dışında KAP'a istek atmaz). İstekler arasında bekleme vardır.

Çıktı kaydı (bir temettü kararı / taksidi):
  {symbol, year, disclosure, decision_date, gm_date, status: "paid"|"none", label, gross_tl,
   ex_date, pay_date, record_date}
gross_tl: 1 TL nominal değerli (hisse başına) brüt nakit kâr payı, o günkü nominal tutar.
"""
from __future__ import annotations

import html
import json
import re
import subprocess
import time
from datetime import date, datetime
from pathlib import Path

SUBJECT = "Kar Payı Dağıtım İşlemlerine İlişkin Bildirim"
BASE = "https://www.kap.org.tr/tr"
HEADERS = ["-A", "Mozilla/5.0 (Hayvar veri toplayıcı; düşük hacimli)", "-H", "Accept: application/json",
           "-H", "Origin: https://www.kap.org.tr", "-H", "Referer: https://www.kap.org.tr/tr/bildirim-sorgu"]
CACHE = Path(__file__).with_name("kap_dividends.json")
PAUSE = 1.0   # saniye; KAP'a nazik davran


def _curl(args: list[str], timeout: int = 60) -> str:
    r = subprocess.run(["curl", "-sL", "-m", str(timeout), *HEADERS, *args], capture_output=True, text=True)
    return r.stdout


def member_oids() -> dict[str, tuple[str, str]]:
    """{borsa kodu: (KAP üye kimliği, unvan)} — BIST şirketleri sayfasından."""
    h = html.unescape(_curl([f"{BASE}/bist-sirketler"], 120).replace('\\"', '"'))
    out: dict[str, tuple[str, str]] = {}
    for m in re.finditer(r'\{"mkkMemberOid":"([0-9a-f]+)","kapMemberTitle":"([^"]*)"[^{}]*?"stockCode":"([A-Z0-9, ]+)"', h):
        for code in m.group(3).replace(" ", "").split(","):
            out.setdefault(code, (m.group(1), m.group(2)))
    return out


def list_disclosures(oid: str, start: date, end: date) -> list[dict]:
    """Bir şirketin bildirimleri; KAP en çok 1 yıllık aralık kabul eder."""
    body = json.dumps({"fromDate": start.isoformat(), "toDate": end.isoformat(), "mkkMemberOidList": [oid],
                       "subjectList": [], "disclosureClass": ""})
    raw = _curl(["-H", "Content-Type: application/json", "-X", "POST", "-d", body, f"{BASE}/api/disclosure/members/byCriteria"])
    data = json.loads(raw) if raw.strip().startswith(("[", "{")) else []
    if isinstance(data, dict):
        raise RuntimeError(f"KAP sorgusu reddedildi: {data.get('errorMessage')}")
    return data


def year_windows(first_year: int, today: date) -> list[tuple[date, date]]:
    return [(date(y, 1, 1), min(date(y, 12, 31), today)) for y in range(first_year, today.year + 1)]


# ---------------------------------------------------------------- bildirim ayrıştırma
def page_text(index: int) -> str:
    h = _curl([f"{BASE}/Bildirim/{index}"])
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", h, flags=re.S)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t)))


def _tr_float(s: str) -> float:
    return float(s.replace(".", "").replace(",", "."))


def _d(s: str | None) -> str | None:
    return datetime.strptime(s, "%d.%m.%Y").date().isoformat() if s else None


def parse_disclosure(text: str, symbol: str) -> dict | None:
    """Bildirim metninden karar bilgisi. Kâr payı bildirimi değilse None."""
    i = text.find("Özet Bilgi")
    if i < 0 or "Nakit Kar Payı" not in text:
        return None
    t = text[i:]
    gm = re.search(r"Genel Kurul Tarihi (\d\d\.\d\d\.\d{4})", t)
    karar = re.search(r"Karar Tarihi (\d\d\.\d\d\.\d{4})", t)
    sekil = re.search(r"Nakit Kar Payı Ödeme Şekli (\S+)", t)
    info = {"decision_date": _d(karar.group(1)) if karar else None, "gm_date": _d(gm.group(1)) if gm else None,
            "form": sekil.group(1) if sekil else None, "installments": []}
    if info["form"] == "Ödenmeyecek":
        return info
    # Hisse grubu satırları: "E Grubu, TOASO, TRATOASO91H3 Peşin 20,0000000 2.000 15 17,0000000 1.700"
    # Grup satırı: "E Grubu, TOASO, ISIN Peşin 20,00 ..." ya da (tek grup) "AEFES, ISIN Peşin 1,274 ..."; taksitlerde
    # "1. Taksit", ardından "TOPLAM" satırı gelir (atlanır).
    amounts = {}
    for m in re.finditer(rf"\b{re.escape(symbol)}, \S+ (?:(Peşin|\d+\. ?Taksit|TOPLAM) )?(\d+(?:\.\d{{3}})*,\d+) ", t):
        label = m.group(1) or "Peşin"
        if label != "TOPLAM":
            amounts.setdefault(label, _tr_float(m.group(2)))
    dates = {}
    for m in re.finditer(r"(Peşin|\d+\. ?Taksit|Taksit ?\d+) ((?:\d\d\.\d\d\.\d{4} ?){3,4})", t):
        ds = re.findall(r"\d\d\.\d\d\.\d{4}", m.group(2))
        dates[m.group(1)] = ds
    for label, gross in amounts.items():
        ds = dates.get(label) or next(iter(dates.values()), [])
        # Sütunlar: teklif hak kullanım, kesinleşen hak kullanım, ödeme, kayıt. Kesinleşen sütun boşsa (teklif
        # aşaması) yalnızca 3 tarih gelir: teklif hak kullanım, ödeme, kayıt.
        if len(ds) >= 4:
            ex, pay, rec, final = ds[1] or ds[0], ds[2], ds[3], True
        else:
            ex, pay, rec, final = (ds[0] if ds else None), (ds[1] if len(ds) > 1 else None), (ds[2] if len(ds) > 2 else None), False
        info["installments"].append({"label": label, "gross_tl": gross, "ex_date": _d(ex), "pay_date": _d(pay),
                                     "record_date": _d(rec), "final": final})
    return info if info["installments"] else None


# ---------------------------------------------------------------- toplayıcı
def collect(symbols: list[str], cache_path: Path, first_year: int, today: date, log=print) -> dict:
    """Önbelleğe yazar (her şirketten sonra) ve döndürür: {"disclosures": {index: kayıt}, "done": {sembol: tarih}}."""
    cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {"disclosures": {}, "done": {}}
    oids = member_oids()
    for sym in symbols:
        if sym not in oids:
            log(f"  {sym}: KAP üye kodu bulunamadı")
            continue
        if cache["done"].get(sym) == today.isoformat():
            continue
        found = []
        for a, b in year_windows(first_year, today):
            for x in list_disclosures(oids[sym][0], a, b):
                if x.get("subject") == SUBJECT:
                    found.append(x)
            time.sleep(PAUSE)
        n_new = 0
        for x in found:
            key = str(x["disclosureIndex"])
            if key in cache["disclosures"]:
                continue
            info = parse_disclosure(page_text(x["disclosureIndex"]), sym)
            cache["disclosures"][key] = {"symbol": sym, "published": x["publishDate"], "summary": x.get("summary"),
                                         "disclosure": x["disclosureIndex"], **(info or {"form": "okunamadı", "installments": []})}
            n_new += 1
            time.sleep(PAUSE)
        cache["done"][sym] = today.isoformat()
        cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=0), encoding="utf-8")
        log(f"  {sym}: {len(found)} bildirim ({n_new} yeni)")
    return cache


def load_cache(directory: Path = CACHE.parent) -> dict:
    """Ana önbellek ve paralel çalışmaların parça dosyalarını birleştirir."""
    out: dict = {"disclosures": {}, "done": {}}
    for f in sorted(directory.glob("kap_dividends*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        out["disclosures"].update(d.get("disclosures", {}))
        out["done"].update(d.get("done", {}))
    return out


def _pub(s: str) -> str:
    """'09.04.2026 16:03:21' -> sıralanabilir metin"""
    try:
        return datetime.strptime(s, "%d.%m.%Y %H:%M:%S").isoformat()
    except (TypeError, ValueError):
        return ""


def by_symbol(cache: dict) -> dict[str, dict]:
    """{sembol: {"payments": [...], "none_years": [...], "checked": True}}

    Aynı temettü için hem öneri hem sonuç bildirimi olabilir: (hak kullanım yılı, taksit) başına en son
    yayımlanan alınır. Hiç ödeme olmayan karar yılı (ödenmeyecek) "none_years" içine girer."""
    out: dict[str, dict] = {}
    for s in cache["done"]:
        out[s] = {"payments": {}, "none": {}, "checked": True}
    for rec in cache["disclosures"].values():
        o = out.get(rec["symbol"])
        if o is None:
            continue
        year = int((rec.get("gm_date") or rec.get("decision_date") or "0000")[:4]) or None
        if rec.get("form") == "Ödenmeyecek" or (rec.get("installments") == [] and rec.get("form") not in (None, "okunamadı")):
            if year and (year not in o["none"] or _pub(rec["published"]) > o["none"][year]):
                o["none"][year] = _pub(rec["published"])
            continue
        for inst in rec.get("installments", []):
            if not inst.get("ex_date") or not inst.get("gross_tl"):
                continue
            key = (inst["ex_date"][:4], inst["label"])
            cur = o["payments"].get(key)
            if cur is None or _pub(rec["published"]) > cur["published_key"]:
                o["payments"][key] = {**inst, "published_key": _pub(rec["published"]), "disclosure": rec["disclosure"]}
    for o in out.values():
        pays = list(o["payments"].values())
        # Aynı yıl için birden çok bildirim varsa (öneri, sonra genel kurul sonucu) yalnızca en son yayımlananın
        # ödemeleri alınır; böylece "Peşin" önerisi ile sonradan kesinleşen "1./2. Taksit" birlikte sayılmaz.
        latest: dict[str, str] = {}
        for p in pays:
            y = p["ex_date"][:4]
            latest[y] = max(latest.get(y, ""), p["published_key"])
        pays = [p for p in pays if p["published_key"] == latest[p["ex_date"][:4]]]
        o["payments"] = sorted(pays, key=lambda p: p["ex_date"])
        o["none_years"] = sorted(o.pop("none"))
    return out


def reparse(cache_files: list[Path], out_path: Path, log=print) -> None:
    """Okunamayan / ödemesi çıkarılamayan bildirimleri yeniden indirip ayrıştırır (ayrıştırıcı düzeltmesinden sonra)."""
    cache = load_cache()
    todo = [d for d in cache["disclosures"].values()
            if d.get("form") == "okunamadı" or (d.get("form") not in ("Ödenmeyecek",) and not d["installments"])]
    mine = todo[int(out_path.stem[-1])::3] if out_path.stem[-1].isdigit() else todo
    out = json.loads(out_path.read_text(encoding="utf-8")) if out_path.exists() else {"disclosures": {}, "done": {}}
    for d in mine:
        key = str(d["disclosure"])
        if key in out["disclosures"]:
            continue
        info = parse_disclosure(page_text(d["disclosure"]), d["symbol"])
        out["disclosures"][key] = {**d, **(info or {"form": "okunamadı", "installments": []})}
        out_path.write_text(json.dumps(out, ensure_ascii=False, indent=0), encoding="utf-8")
        time.sleep(PAUSE)
    log(f"{out_path.name}: {len(mine)} bildirim yeniden okundu")
