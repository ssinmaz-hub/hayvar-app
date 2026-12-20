"""Analist görüşleri: lisanslı kaynaktan içe aktarılan özetin sunumu.

Kurallar
- Bu veri Hayvar'ın görüşü değildir; yanıt her zaman kaynak, tarih ve analist sayısını taşır.
- Fiyat beklentisi aralığı olgusal olarak (son fiyata göre fark) verilir; "potansiyel" denmez.
- Eski veri (STALE_DAYS) ve az analist (MIN_ANALYSTS) için not eklenir; para birimi fiyatla
  uyuşmazsa fark hesaplanmaz.
"""
from datetime import date

from .models import AnalystConsensus, Security

STALE_DAYS = 45
MIN_ANALYSTS = 3
DISCLAIMER = ("Üçüncü taraf analistlerin görüşlerinin özetidir; Hayvar'ın değerlendirmesi veya yatırım "
              "tavsiyesi değildir. Analist beklentileri sıklıkla gerçekleşmez.")


def present(x: Security, row: AnalystConsensus, today: date | None = None) -> dict:
    today = today or date.today()
    total = row.buy + row.hold + row.sell
    pct = (lambda n: n / total) if total else (lambda n: None)
    out = {
        "symbol": x.symbol, "name": x.name, "market": x.market, "source": row.source, "as_of": row.as_of.isoformat(),
        "analysts": total,
        "ratings": {"buy": row.buy, "hold": row.hold, "sell": row.sell},
        "shares": {"buy": pct(row.buy), "hold": pct(row.hold), "sell": pct(row.sell)},
        "target": None, "price": x.last_price, "price_currency": x.price_currency,
        "price_day": x.last_price_date.isoformat() if x.last_price_date else None,
        "notes": [], "disclaimer": DISCLAIMER,
    }
    if row.target_median is not None or row.target_low is not None or row.target_high is not None:
        t = {"low": row.target_low, "median": row.target_median, "high": row.target_high,
             "count": row.target_count, "currency": row.target_currency or x.price_currency,
             "vs_price": None, "horizon_months": 12}
        if t["currency"] != x.price_currency:
            out["notes"].append(f"Fiyat beklentileri {t['currency']} cinsinden; fiyat {x.price_currency} olduğu için "
                                "fark hesaplanmadı.")
        elif x.last_price:
            t["vs_price"] = {k: (t[k] / x.last_price - 1 if t[k] is not None else None)
                             for k in ("low", "median", "high")}
        out["target"] = t
    age = (today - row.as_of).days
    if age > STALE_DAYS:
        out["notes"].append(f"Veri {age} gün önceye ait; görüşler o tarihten sonra değişmiş olabilir.")
    if total < MIN_ANALYSTS:
        out["notes"].append(f"Yalnızca {total} analist görüşü var; dağılım temsil edici olmayabilir.")
    return out
