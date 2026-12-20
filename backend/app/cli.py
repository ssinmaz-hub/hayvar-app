"""Komut satırı.

  python -m app.cli init                         # tabloları ve varsayılan planları oluştur
  python -m app.cli load --us AAPL,MSFT --bist THYAO,ASELS
  python -m app.cli load --bist-all              # BIST başlangıç listesinin tamamı
  python -m app.cli us-universe                  # tüm ABD hisse listesini ekle (veri çekmeden)
  python -m app.cli fx                           # kurları yenile
  python -m app.cli report                       # yüklenen verinin özeti
  python -m app.cli valuation THYAO,AAPL         # çarpanlar ve nasıl hesaplandıkları
  python -m app.cli analysis THYAO,AAPL          # adil değer modelleri ve sağlık skoru
  python -m app.cli directory                    # uygulamadaki sembol/ad dizinini yeniler
"""
import argparse
import json
from pathlib import Path

from sqlalchemy import func, select

from .data.universe import BIST_START
from .db import SessionLocal, init_db
from .ingest import fx_table, load_fx, load_symbols, load_us_universe
from .analysis import fair_value, health, risk_free
from .valuation import compute, load_inputs
from .models import FinancialFact, PriceBar, Security
from .plans import seed_plans


def _split(v: str | None) -> list[str]:
    return [x.strip().upper() for x in (v or "").split(",") if x.strip()]


def report(s) -> None:
    q = (select(Security.market, Security.symbol, Security.name, Security.last_price, Security.price_currency,
                Security.reporting_currency, Security.data_notes,
                select(func.count(PriceBar.id)).where(PriceBar.security_id == Security.id).scalar_subquery(),
                select(func.min(FinancialFact.fiscal_year)).where(FinancialFact.security_id == Security.id, ~FinancialFact.metric.startswith("q_"))
                .scalar_subquery(),
                select(func.max(FinancialFact.fiscal_year)).where(FinancialFact.security_id == Security.id, ~FinancialFact.metric.startswith("q_"))
                .scalar_subquery())
         .where(Security.prices_updated_at.is_not(None)).order_by(Security.market.desc(), Security.symbol))
    print(f"{'Piyasa':6} {'Kod':6} {'Son fiyat':>12} {'Rapor':5} {'Fiyat günü':>10} {'Finansal yıllar':>15}  Not")
    for m, sym, name, px, pc, rc, notes, nbars, y0, y1 in s.execute(q):
        yrs = f"{y0}–{y1}" if y0 else "-"
        print(f"{m:6} {sym:6} {px or 0:>9,.2f} {pc:3} {rc or '-':5} {nbars:>10} {yrs:>15}  "
              f"{(notes or '').splitlines()[0][:70] if notes else ''}")


def valuation(s, symbols: list[str]) -> None:
    fx = fx_table(s)
    for sym in symbols:
        sec = s.scalars(select(Security).where(Security.symbol == sym)).one_or_none()
        inp = load_inputs(s, sec, fx) if sec else None
        if inp is None:
            print(f"{sym}: veri yok")
            continue
        r = compute(inp)
        print(f"\n{sym} · FY{r['fiscal_year']} · fiyat {r['price']:.2f} {r['price_currency']} ({r['price_day']})"
              f" · raporlama {r['reporting_currency']}")
        for m in r["metrics"]:
            v = m["value"]
            txt = "–" if v is None else (f"%{v * 100:.1f}" if m["unit"] == "%" else f"{v:.2f}x")
            med = (r["medians"].get(m["key"]) or {}).get("value")
            mtxt = "" if med is None else f"  (geçmiş medyan {f'%{med * 100:.1f}' if m['unit'] == '%' else f'{med:.1f}x'})"
            print(f"  {m['label']:28} {txt:>9}  {m['status']:14}{mtxt}  {m['note'] or ''}")
        for n in r["notes"]:
            print(f"  ! {n}")


def analysis(s, symbols: list[str]) -> None:
    fx = fx_table(s)
    for sym in symbols:
        sec = s.scalars(select(Security).where(Security.symbol == sym)).one_or_none()
        inp = load_inputs(s, sec, fx) if sec else None
        if inp is None:
            print(f"{sym}: veri yok")
            continue
        rf, src = risk_free(s, inp.price_day)
        fv, h = fair_value(inp, rf, src), health(inp)
        pc = inp.price_currency
        print(f"\n{sym} · fiyat {inp.price:.2f} {pc} ({inp.price_day})")
        for a in fv["assumptions"]:
            print(f"  · {a}")
        for m in fv["models"]:
            v = "–" if m["value"] is None else f"{m['value']:.2f}"
            print(f"  {m['label']:28} {v:>10}  {m['status']:14} {m['note'] or ''}")
        if fv["fair_value"] is not None:
            print(f"  = model değeri {fv['fair_value']:.2f} {pc} (aralık {fv['low']:.2f}–{fv['high']:.2f}, "
                  f"fiyata göre {fv['difference'] * 100:+.0f}%)")
        if h.get("status") == "ok":
            print(f"  Sağlık {h['rating']:.2f}/5 {h['label']} (FY{h['fiscal_year']}, {h['checks_used']} kontrol)")
            for c in h["categories"]:
                sc = "–" if c["score"] is None else f"{c['score']:.0f}"
                print(f"    {c['label']:16} {sc:>4}  " + ", ".join(f"{x['label']} {x['text']}" for x in c["checks"]))
        for n in fv["notes"] + h.get("notes", []):
            print(f"  ! {n}")


def main() -> None:
    p = argparse.ArgumentParser(prog="app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init")
    lp = sub.add_parser("load")
    lp.add_argument("--us")
    lp.add_argument("--bist")
    lp.add_argument("--bist-all", action="store_true")
    sub.add_parser("us-universe")
    sub.add_parser("fx")
    sub.add_parser("report")
    vp = sub.add_parser("valuation")
    vp.add_argument("symbols")
    sub.add_parser("directory")
    rp = sub.add_parser("kap-reparse", help="okunamayan KAP bildirimlerini yeniden ayrıştırır")
    rp.add_argument("--out", required=True, help="çıktı dosyası; adı rakamla biterse (0,1,2) iş üçe bölünür")
    kp = sub.add_parser("kap-dividends", help="KAP kâr payı bildirimlerini toplar (app/data/kap_dividends.json önbelleği)")
    kp.add_argument("--symbols", help="virgülle ayrılmış kodlar; boşsa BIST başlangıç listesi")
    kp.add_argument("--cache", help="önbellek dosyası (paralel çalıştırmada her işleme ayrı dosya)")
    dv = sub.add_parser("dividends", help="BIST temettü listesini çekirdek paketin örnek verisine (fixtures) yazar")
    dv.add_argument("--out", default=str(Path(__file__).resolve().parents[2] / "packages/core/fixtures/dividends.json"))
    ap = sub.add_parser("analysis")
    ap.add_argument("symbols")
    a = p.parse_args()

    init_db()
    with SessionLocal() as s:
        seed_plans(s)
        if a.cmd == "init":
            print("Tablolar ve varsayılan planlar hazır.")
        elif a.cmd == "load":
            bist = BIST_START if a.bist_all else _split(a.bist)
            load_symbols(s, _split(a.us), bist)
        elif a.cmd == "us-universe":
            print(f"{load_us_universe(s)} ABD hissesi listeye eklendi.")
        elif a.cmd == "fx":
            load_fx(s)
        elif a.cmd == "report":
            report(s)
        elif a.cmd == "valuation":
            valuation(s, _split(a.symbols))
        elif a.cmd == "directory":
            from .directory import write
            print(f"{write()} sembol yazıldı.")
        elif a.cmd == "kap-dividends":
            from datetime import date as _date
            from .data import kap
            kap.collect(_split(a.symbols) or BIST_START, Path(a.cache) if a.cache else kap.CACHE, _date.today().year - 4, _date.today())
        elif a.cmd == "kap-reparse":
            from .data import kap
            kap.reparse([], Path(a.out))
        elif a.cmd == "dividends":
            from fastapi.encoders import jsonable_encoder
            from .dividends import dividend_list
            from .data.kap import load_cache
            d = dividend_list(s, kap_cache=load_cache())
            Path(a.out).write_text(json.dumps(jsonable_encoder(d), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            print(f"{len(d['rows'])} hisse yazıldı → {a.out}")
        elif a.cmd == "analysis":
            analysis(s, _split(a.symbols))


if __name__ == "__main__":
    main()
