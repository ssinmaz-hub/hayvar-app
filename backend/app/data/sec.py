"""SEC EDGAR: ABD şirketlerinin 10-K raporlarından yıllık finansallar (XBRL company facts).

Kaynak resmidir ve 2009'dan bu yana veri verir. SEC saniyede en fazla 10 isteğe izin verir
ve iletişim bilgisi içeren bir User-Agent ister (config.SEC_USER_AGENT).
"""
import json
from datetime import date
from pathlib import Path

from ..config import SEC_USER_AGENT
from .http import FetchError, get

COMPANY_FACTS = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
TICKER_MAP = "https://www.sec.gov/files/company_tickers.json"
HEADERS = {"User-Agent": SEC_USER_AGENT}
SEED_FILE = Path(__file__).with_name("cik_seed.json")

# Yeniden yapılanmada yeni CIK alan şirketler: yeni CIK -> eski CIK'ler (geçmiş veri eskide kalır).
# SEC bu ilişkiyi makine okunur vermiyor; yeni vakalar elle eklenir.
CIK_PREDECESSORS: dict[str, list[str]] = {
    "0002115436": ["0000034088"],  # ExxonMobil Holdings Corp <- Exxon Mobil Corp
    "0001744489": ["0001001039"],  # The Walt Disney Co (2019) <- TWDC Enterprises 18
}

ANNUAL_FORMS = {"10-K", "10-K/A", "10-KT", "20-F", "20-F/A", "40-F", "40-F/A"}

# Bizim kalem adımız -> (tür, XBRL etiketleri öncelik sırasıyla)
# tür: flow = dönem boyunca (gelir tablosu/nakit akışı), stock = dönem sonu (bilanço),
#      per_share = hisse başı, count = adet
SEC_METRICS: dict[str, tuple[str, list[str]]] = {
    "revenue": ("flow", ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax",
                         "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet",
                         "RevenuesNetOfInterestExpense", "SalesRevenueGoodsNet"]),
    "gross_profit": ("flow", ["GrossProfit"]),
    "operating_income": ("flow", ["OperatingIncomeLoss"]),
    "net_income": ("flow", ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"]),
    "eps_diluted": ("per_share", ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"]),
    "shares_diluted": ("count", ["WeightedAverageNumberOfDilutedSharesOutstanding"]),
    "total_assets": ("stock", ["Assets"]),
    "total_liabilities": ("stock", ["Liabilities"]),
    "equity": ("stock", ["StockholdersEquity",
                         "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]),
    "cash": ("stock", ["CashAndCashEquivalentsAtCarryingValue",
                       "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"]),
    "long_term_debt": ("stock", ["LongTermDebtNoncurrent", "LongTermDebt"]),
    "current_debt": ("stock", ["LongTermDebtCurrent", "DebtCurrent"]),
    "short_term_borrowings": ("stock", ["ShortTermBorrowings", "CommercialPaper"]),
    "depreciation_amortization": ("flow", ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization",
                                           "DepreciationAmortizationAndAccretionNet", "Depreciation"]),
    "pretax_income": ("flow", ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
                               "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
                               "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"]),
    "interest_expense": ("flow", ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"]),
    "operating_cash_flow": ("flow", ["NetCashProvidedByUsedInOperatingActivities"]),
    "capex": ("flow", ["PaymentsToAcquirePropertyPlantAndEquipment"]),
    "dividends_paid": ("flow", ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"]),
    "dividends_per_share": ("per_share", ["CommonStockDividendsPerShareDeclared",
                                          "CommonStockDividendsPerShareCashPaid"]),
}

METRIC_KIND = {k: v[0] for k, v in SEC_METRICS.items()}


def ticker_to_cik() -> dict[str, str]:
    """{'AAPL': '0000320193'}. SEC'in tam listesi alınamazsa paketteki başlangıç listesi kullanılır."""
    try:
        data = get(TICKER_MAP, headers=HEADERS, retries=0).json()
        return {v["ticker"].upper(): str(v["cik_str"]).zfill(10) for v in data.values()}
    except FetchError:
        return json.loads(SEED_FILE.read_text())


def company_facts(cik: str) -> dict:
    return get(COMPANY_FACTS.format(cik=cik), headers=HEADERS).json()


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def annual_facts(facts: dict) -> list[dict]:
    """10-K'lardan yıllık değerleri çıkarır: [{metric, period_end, fiscal_year, value, currency, tag, filed}]

    - flow kalemlerinde yalnızca ~1 yıllık dönemler alınır (çeyreklik/9 aylık değil).
    - Aynı dönem için birden çok rapor varsa en son verilen (düzeltilmiş) değer kullanılır.
    - Etiketler öncelik sırasıyla birleştirilir: şirket yıllar içinde etiket değiştirse bile seri kopmaz.
    """
    gaap = facts.get("facts", {}).get("us-gaap", {})
    flow_ends: set[str] = set()
    out: dict[tuple[str, str], dict] = {}

    def pick(metric: str, kind: str, tags: list[str], allowed_ends: set[str] | None):
        for tag in tags:
            node = gaap.get(tag)
            if not node:
                continue
            for unit, rows in node.get("units", {}).items():
                for x in rows:
                    if x.get("form") not in ANNUAL_FORMS or "end" not in x:
                        continue
                    if kind in ("flow", "per_share", "count"):
                        if "start" not in x or not 350 <= _days(x["start"], x["end"]) <= 380:
                            continue
                    elif allowed_ends is not None and x["end"] not in allowed_ends:
                        continue  # bilanço kalemi: yalnızca mali yıl sonları
                    key = (metric, x["end"])
                    prev = out.get(key)
                    if prev and prev["tag_rank"] < tags.index(tag):
                        continue  # daha öncelikli etiket zaten var
                    if prev and prev["tag_rank"] == tags.index(tag) and prev["filed"] >= x["filed"]:
                        continue
                    out[key] = {
                        "metric": metric, "period_end": date.fromisoformat(x["end"]),
                        "value": float(x["val"]), "unit": unit, "tag": f"us-gaap:{tag}",
                        "tag_rank": tags.index(tag), "filed": x["filed"],
                    }

    # Önce dönem kalemleri: mali yıl sonlarını bunlar belirler
    for metric, (kind, tags) in SEC_METRICS.items():
        if kind != "stock":
            pick(metric, kind, tags, None)
    flow_ends = {k[1] for k in out if k[0] in ("revenue", "net_income", "operating_cash_flow")}
    for metric, (kind, tags) in SEC_METRICS.items():
        if kind == "stock":
            pick(metric, kind, tags, flow_ends or None)

    result = []
    for r in out.values():
        unit = r["unit"]
        currency = unit.split("/")[0] if unit.split("/")[0].isalpha() and len(unit.split("/")[0]) == 3 else None
        if METRIC_KIND[r["metric"]] == "count":
            currency = None
        result.append({
            "metric": r["metric"], "period_end": r["period_end"],
            "fiscal_year": _fiscal_year(r["period_end"]), "value": r["value"],
            "currency": currency, "tag": r["tag"], "filed": date.fromisoformat(r["filed"]),
        })
    return sorted(result, key=lambda r: (r["metric"], r["period_end"]))


def merged_annual_facts(cik: str) -> tuple[list[dict], dict]:
    """Şirketin ve önceki CIK'lerinin yıllık verisini birleştirir. Aynı dönemde yeni CIK önceliklidir.
    (yıllık kalemler, en güncel CIK'in ham verisi) döndürür."""
    facts = company_facts(cik)
    rows = annual_facts(facts)
    seen = {(r["metric"], r["period_end"]) for r in rows}
    for old in CIK_PREDECESSORS.get(cik, []):
        for r in annual_facts(company_facts(old)):
            if (r["metric"], r["period_end"]) not in seen:
                rows.append({**r, "tag": f"{r['tag']} (önceki CIK {old.lstrip('0')})"})
                seen.add((r["metric"], r["period_end"]))
    return sorted(rows, key=lambda r: (r["metric"], r["period_end"])), facts


def latest_shares_outstanding(facts: dict) -> float | None:
    rows = facts.get("facts", {}).get("dei", {}).get("EntityCommonStockSharesOutstanding", {}) \
        .get("units", {}).get("shares", [])
    if not rows:
        return None
    # Birden çok hisse sınıfı aynı tarihte raporlanabilir: en son tarihteki toplamı al.
    last_end = max(r["end"] for r in rows)
    latest = [r for r in rows if r["end"] == last_end]
    by_filing: dict[str, float] = {}
    for r in latest:
        by_filing[r["accn"]] = by_filing.get(r["accn"], 0) + r["val"]
    return float(max(by_filing.values()))


def _fiscal_year(end: date) -> int:
    # Ocak başında biten mali yıl (ör. perakendeciler) bir önceki yıla aittir.
    return end.year - 1 if end.month == 1 and end.day <= 15 else end.year
