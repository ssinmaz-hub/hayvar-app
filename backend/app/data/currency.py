"""Raporlama para birimi tespiti ve USD/TRY çevrimi.

Sorun: Yahoo, BIST şirketlerinde her yılın para birimini ayrı etiketler ve bu etiketler
tutarsız olabilir. Örn. THYAO tüm tablolarını USD ile raporlar ama Yahoo bazı yılları
"TRY" diye etiketler (varlıklar 30-46 milyar: ancak USD olarak anlamlı).

Kural: Bir şirket finansallarını tek bir para biriminde raporlar. Etiketlerde TRY dışı bir
para birimi (USD/EUR) görülüyorsa şirketin o para biriminde raporladığı kabul edilir ve
tüm yıllar o para biriminde yorumlanır; bu durum kalite notu olarak işaretlenir.
Elle düzeltme için OVERRIDES kullanılır.
"""
from bisect import bisect_right
from collections import Counter
from datetime import date

# Bilinen raporlama para birimleri (Yahoo etiketinden önce gelir).
OVERRIDES: dict[str, str] = {
    "THYAO": "USD",
}

# Bu kalemler para birimine bağlı değildir.
NON_MONETARY = {"shares_diluted", "shares_outstanding"}
# Bu kalemler dönem sonu değeridir (bilanço): dönem sonu kuruyla çevrilir.
# Diğerleri dönem boyunca oluşur: yıllık ortalama kurla çevrilir.
STOCK_METRICS = {"total_assets", "total_liabilities", "equity", "cash", "total_debt",
                 "long_term_debt", "current_debt", "short_term_borrowings"}


def detect_reporting_currency(symbol: str, label_currencies: list[str | None],
                              default: str) -> tuple[str, str, str | None]:
    """(para birimi, kaynak, not) döndürür. kaynak: override | label | inferred"""
    if symbol in OVERRIDES:
        return OVERRIDES[symbol], "override", None
    labels = Counter(c for c in label_currencies if c)
    if not labels:
        return default, "inferred", "Para birimi etiketi yok; varsayılan kullanıldı"
    if len(labels) == 1:
        return next(iter(labels)), "label", None
    foreign = [c for c in labels if c != default]
    chosen = max(foreign, key=lambda c: labels[c]) if foreign else labels.most_common(1)[0][0]
    note = (f"Karışık para birimi etiketleri {dict(labels)}; tüm yıllar {chosen} kabul edildi. "
            f"Doğrulayın ve gerekirse currency.OVERRIDES'a ekleyin.")
    return chosen, "inferred", note


class FxTable:
    """Günlük kurlar: {para birimi: [(gün, 1 birim kaç TRY)]}. TRY'nin kendisi 1'dir."""

    def __init__(self, series: dict[str, list[tuple[date, float]]]):
        self.series = {k: sorted(v) for k, v in series.items() if v}
        self._days = {k: [d for d, _ in v] for k, v in self.series.items()}

    def to_try_on(self, ccy: str, day: date) -> float | None:
        if ccy == "TRY":
            return 1.0
        if ccy not in self.series:
            return None
        i = bisect_right(self._days[ccy], day) - 1
        return self.series[ccy][i][1] if i >= 0 else None

    def to_try_avg(self, ccy: str, start: date, end: date) -> float | None:
        if ccy == "TRY":
            return 1.0
        vals = [r for d, r in self.series.get(ccy, []) if start <= d <= end]
        return sum(vals) / len(vals) if vals else self.to_try_on(ccy, end)

    def convert(self, metric: str, value: float, ccy: str | None,
                period_end: date) -> tuple[float | None, float | None]:
        """(USD karşılığı, TRY karşılığı). Para birimi yoksa (adet) ikisi de None."""
        if ccy is None or metric in NON_MONETARY:
            return None, None
        if metric in STOCK_METRICS:
            to_try, usd_try = self.to_try_on(ccy, period_end), self.to_try_on("USD", period_end)
        else:
            start = date(period_end.year - 1, period_end.month, min(period_end.day, 28))
            to_try, usd_try = self.to_try_avg(ccy, start, period_end), self.to_try_avg("USD", start, period_end)
        if to_try is None:
            return (value if ccy == "USD" else None), None
        v_try = value * to_try
        v_usd = value if ccy == "USD" else (v_try / usd_try if usd_try else None)
        return v_usd, v_try
