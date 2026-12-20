"""Yahoo Finance: günlük fiyatlar, döviz kurları ve (BIST için) yıllık finansallar.

Fiyatlar gecikmelidir. BIST finansallarında Yahoo en fazla ~4-5 yıl verir ve para
birimi etiketleri güvenilir değildir (bkz. currency.py).
"""
from datetime import date, datetime, timezone

from ..config import YAHOO_USER_AGENT
from .http import get

CHART = "https://query1.finance.yahoo.com/v8/finance/chart/{sym}"
TIMESERIES = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/{sym}"
HEADERS = {"User-Agent": YAHOO_USER_AGENT}

# Bizim kalem adımız -> Yahoo tür adları (öncelik sırasıyla)
YAHOO_METRICS: dict[str, list[str]] = {
    "revenue": ["TotalRevenue", "OperatingRevenue"],
    "gross_profit": ["GrossProfit"],
    "operating_income": ["OperatingIncome"],
    "net_income": ["NetIncomeCommonStockholders", "NetIncome"],
    "eps_diluted": ["DilutedEPS"],
    "shares_diluted": ["DilutedAverageShares"],
    "total_assets": ["TotalAssets"],
    "total_liabilities": ["TotalLiabilitiesNetMinorityInterest"],
    "equity": ["StockholdersEquity", "CommonStockEquity"],
    "cash": ["CashAndCashEquivalents", "CashCashEquivalentsAndShortTermInvestments"],
    "total_debt": ["TotalDebt"],
    "operating_cash_flow": ["OperatingCashFlow"],
    "capex": ["CapitalExpenditure"],
    "free_cash_flow": ["FreeCashFlow"],
    "dividends_paid": ["CashDividendsPaid"],
    "depreciation_amortization": ["ReconciledDepreciation", "DepreciationAndAmortization"],
    "ebitda": ["NormalizedEBITDA", "EBITDA"],
    "pretax_income": ["PretaxIncome"],
    "interest_expense": ["InterestExpense"],
    "shares_outstanding": ["OrdinarySharesNumber", "ShareIssued"],
}


def daily_bars(yahoo_sym: str, range_: str = "10y") -> dict:
    """{'currency', 'name', 'exchange', 'bars': [{day, open, high, low, close, adj_close, volume}],
        'splits': [{day, ratio}], 'dividends': [{day, amount}]}"""
    r = get(CHART.format(sym=yahoo_sym), headers=HEADERS,
            params={"range": range_, "interval": "1d", "events": "div,split"})
    res = (r.json().get("chart") or {}).get("result")
    if not res:
        return {"bars": []}
    res = res[0]
    meta = res.get("meta", {})
    ts = res.get("timestamp") or []
    q = (res.get("indicators", {}).get("quote") or [{}])[0]
    adj = (res.get("indicators", {}).get("adjclose") or [{}])[0].get("adjclose") or [None] * len(ts)
    bars = []
    for i, t in enumerate(ts):
        close = (q.get("close") or [None] * len(ts))[i]
        if close is None:
            continue
        bars.append({
            "day": datetime.fromtimestamp(t + meta.get("gmtoffset", 0), tz=timezone.utc).date(),
            "open": q["open"][i], "high": q["high"][i], "low": q["low"][i], "close": close,
            "adj_close": adj[i], "volume": q["volume"][i],
        })
    # Aynı güne düşen tekrarları temizle (son kayıt kalsın)
    dedup = {b["day"]: b for b in bars}
    off = meta.get("gmtoffset", 0)
    day_of = lambda t: datetime.fromtimestamp(t + off, tz=timezone.utc).date()  # noqa: E731
    events = res.get("events") or {}
    splits = [{"day": day_of(x["date"]), "ratio": x["numerator"] / x["denominator"]}
              for x in (events.get("splits") or {}).values() if x.get("denominator")]
    dividends = [{"day": day_of(x["date"]), "amount": x["amount"]}
                 for x in (events.get("dividends") or {}).values() if x.get("amount")]
    return {
        "splits": sorted(splits, key=lambda x: x["day"]),
        "dividends": sorted(dividends, key=lambda x: x["day"]),
        "currency": meta.get("currency"),
        "name": meta.get("longName") or meta.get("shortName"),
        "exchange": meta.get("fullExchangeName"),
        "bars": [dedup[d] for d in sorted(dedup)],
    }


def fx_history(pair_symbol: str, range_: str = "15y") -> list[tuple[date, float]]:
    """Ör. 'TRY=X' -> [(gün, 1 USD kaç TRY)]"""
    data = daily_bars(pair_symbol, range_)
    return [(b["day"], b["close"]) for b in data["bars"] if b["close"]]


def annual_fundamentals(yahoo_sym: str) -> list[dict]:
    """Ham yıllık kalemler: [{metric, yahoo_type, period_end, value, label_currency}]"""
    types = sorted({f"annual{t}" for ts in YAHOO_METRICS.values() for t in ts})
    now = int(datetime.now(timezone.utc).timestamp())
    r = get(TIMESERIES.format(sym=yahoo_sym), headers=HEADERS,
            params={"type": ",".join(types), "period1": 946684800, "period2": now})
    by_type: dict[str, list] = {}
    for res in (r.json().get("timeseries") or {}).get("result") or []:
        t = res["meta"]["type"][0]
        by_type[t] = [x for x in (res.get(t) or []) if x]
    out = []
    for metric, candidates in YAHOO_METRICS.items():
        seen: set[str] = set()
        for t in candidates:  # öncelikli türden gelen dönem, sonrakilerle ezilmez
            for x in by_type.get(f"annual{t}", []):
                d = x["asOfDate"]
                if d in seen or x.get("reportedValue", {}).get("raw") is None:
                    continue
                seen.add(d)
                out.append({"metric": metric, "yahoo_type": t, "period_end": date.fromisoformat(d),
                            "value": float(x["reportedValue"]["raw"]),
                            "label_currency": x.get("currencyCode")})
    return out


QUARTERLY_METRICS: dict[str, list[str]] = {
    "q_revenue": ["TotalRevenue", "OperatingRevenue"],
    "q_ebitda": ["EBITDA", "NormalizedEBITDA"],
    "q_net_income": ["NetIncomeCommonStockholders", "NetIncome"],
}


def quarterly_fundamentals(yahoo_sym: str) -> list[dict]:
    """Üç aylık (3M) tek çeyrek değerleri: [{metric, period_end, value, label_currency}]"""
    types = sorted({f"quarterly{t}" for ts in QUARTERLY_METRICS.values() for t in ts})
    now = int(datetime.now(timezone.utc).timestamp())
    r = get(TIMESERIES.format(sym=yahoo_sym), headers=HEADERS,
            params={"type": ",".join(types), "period1": 1451606400, "period2": now})
    by_type: dict[str, list] = {}
    for res in (r.json().get("timeseries") or {}).get("result") or []:
        t = res["meta"]["type"][0]
        by_type[t] = [x for x in (res.get(t) or []) if x and x.get("periodType") == "3M"]
    out = []
    for metric, candidates in QUARTERLY_METRICS.items():
        seen: set[str] = set()
        for t in candidates:
            for x in by_type.get(f"quarterly{t}", []):
                d = x["asOfDate"]
                if d in seen or x.get("reportedValue", {}).get("raw") is None:
                    continue
                seen.add(d)
                out.append({"metric": metric, "period_end": date.fromisoformat(d),
                            "value": float(x["reportedValue"]["raw"]), "label_currency": x.get("currencyCode")})
    return out
