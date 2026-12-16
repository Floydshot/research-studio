"""Research Studio's stock screens and same-fund historical references."""
from datetime import date, datetime, timezone
import math

QDVE = "QDVE.DE"
QDVE_HISTORY = [
    dict(as_of="2026-11-18", value=32.27, source_url="https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf"),
    dict(as_of="2026-11-27", value=30.24433, source_url="https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf"),
    dict(as_of="2026-12-03", value=31.47, source_url="https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf?switchLocale=y"),
    dict(as_of="2026-12-10", value=30.71, source_url="https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf-usd-acc-fund"),
]
DISTRIBUTION_FREQUENCY = {"JEPQ": 12, "WINC.DE": 4, "JEEP.DE": 12, "LDGL.DE": 12,
                          "VDIV.DE": 4, "EXSH.DE": 4}

# Fixed, dated reported figures. Leave the screen dormant when the next
# scheduled reporting period has had time to be published.
COMPANY_RULES = {
    "NN.AS": dict(isin="NL0010773842", currency="EUR", expires="2027-03-01",
                  period_end="2026-06-30", metric="pe", per_share=4.17 + 3.92 - 1.31,
                  solvency=224, minimum_solvency=200,
                  source_url="https://www.nn-group.com/investors/financial-results"),
    "ASRNL.AS": dict(isin="NL0011872643", currency="EUR", expires="2027-03-01",
                     period_end="2026-06-30", metric="pe", per_share=2.16 + 3.44 - 0.46,
                     solvency=222, minimum_solvency=190,
                     source_url="https://downloads.asr.nl/files/2026-hy-interim-report-asr.pdf#page=36"),

}
# All figures for these BDCs come from the reported quarter on the security.
BDC_RULES = {"MAIN": (1.50, 1.10), "ARCC": (1.00, 1.05), "CSWC": (1.20, 1), "TRIN": (None, 1)}


def company_rule(stock):
    from datetime import timedelta

    ticker = stock["ticker"]
    if ticker in COMPANY_RULES:
        return COMPANY_RULES[ticker]
    if ticker not in BDC_RULES:
        return None
    snapshot = stock.get("issuer_snapshot") or {}
    metrics = snapshot.get("metrics") or {}
    if snapshot.get("status") != "matched_latest_provider_quarter" or not metrics.get("nav_per_share"):
        return None
    multiple, coverage = BDC_RULES[ticker]
    period_end = snapshot["as_of"]
    payout = metrics.get("regular_dividend_paid_in_period") or (stock.get("regular_dividend_reference") or {}).get("regular_current_quarter")
    if ticker == "TRIN":
        multiple = stock["valuation_references"]["p_nav"]["value"]
    return dict(isin=stock["isin"], currency=snapshot["currency"],
        expires=(date.fromisoformat(period_end) + timedelta(days=135)).isoformat(),
        period_end=period_end, metric="nav", per_share=metrics["nav_per_share"],
        maximum_multiple=multiple,
        income_per_share=metrics.get("distributable_nii_per_share" if ticker == "MAIN" else "nii_per_share"),
        regular_distribution=payout, minimum_coverage=coverage,
        source_url=snapshot["source_urls"][-1])



def historical_distribution_valuation(history, growth, info):
    """Use validated ex-day cash and raw split-adjusted local closes."""
    import pandas as pd

    ticker = growth["ticker"]
    frequency = DISTRIBUTION_FREQUENCY[ticker]
    end = pd.Timestamp(growth["end"])
    first = pd.Timestamp(growth["history_since"])
    cash = [item for item in growth["cash_events"] if item["amount"] > 0]
    cash = [(pd.Timestamp(item["date"]), item["amount"]) for item in cash]
    prices = pd.to_numeric(history["Close"], errors="coerce")
    prices.index = pd.DatetimeIndex([pd.Timestamp(stamp.date()) for stamp in prices.index])
    prices = prices[(prices.index <= end) & (prices > 0) & prices.map(math.isfinite)].sort_index()
    prices = prices.loc[~prices.index.duplicated(keep="last")]

    def observation(date):
        prior = prices.loc[:date]
        if prior.empty or (date - prior.index[-1]).days > 5:
            return None
        as_of = prior.index[-1]
        cutoff = as_of - pd.DateOffset(years=1)
        if first > cutoff + pd.Timedelta(days=5) or len(prices.loc[cutoff:as_of]) < 180:
            return None
        events = [(day, amount) for day, amount in cash if cutoff < day <= as_of]
        if len(events) < frequency:
            return None
        dates = [cutoff, *(day for day, _ in events), as_of]
        for previous, following in zip(dates, dates[1:]):
            monthly = frequency == 12 or ticker == "WINC.DE" and previous >= pd.Timestamp("2026-09-04")
            if (following - previous).days > (45 if monthly else 115):
                return None
        close = float(prior.iloc[-1])
        payout = sum(amount for _, amount in events)
        return dict(as_of=as_of.date().isoformat(), value=round(100 * payout / close, 8),
                    close=close, distributions=round(payout, 10), event_count=len(events))

    latest = observation(end)
    if not latest or latest["as_of"] != growth["end"]:
        return None
    samples = [observation(date) for date in pd.date_range(end - pd.DateOffset(years=5), end, freq=pd.offsets.QuarterEnd())]
    samples = [item for item in samples if item and item["as_of"] < latest["as_of"]]
    return dict(metric="distribution_yield", ticker=ticker, currency=info.get("currency"),
                current=latest, observations=samples, retrieved_at=growth["retrieved_at"],
                history_checked_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                source_url=growth["source_url"],
                method="Brutto-Barausschüttungen der letzten zwölf Monate je Anteil / Schlusskurs derselben Notierung. Referenz: Quartalsendwerte der letzten fünf Jahre.")


def apply_shopping_valuation(stock, previous=None, payload=None):
    """Attach the published rule and its reproducible inputs."""
    ticker = stock["ticker"]
    previous, payload = previous or {}, payload or {}
    rule = company_rule(stock)
    if rule:
        stock["shopping_company_rule"] = rule
        stock["buy_trigger_evaluation_policy"] = "Die Regel wird mit aktuellen Kursen und den letzten geprüften Emittentenzahlen derselben Aktienbasis ausgewertet."
        return
    if ticker == QDVE:
        stock["buy_trigger"] = "Fonds-KGV unter dem Median der historischen iShares-Stichtage."
        meta = stock.get("field_metadata", {}).get("current_pe") or {}
        saved = previous.get("shopping_etf_valuation", {})
        if meta.get("fact_type") != "fund_holdings_trailing_pe":
            if saved:
                stock["shopping_etf_valuation"] = saved
            return
        current = dict(as_of=meta["as_of"], value=meta["current_pe"], source_url=meta["source_url"])
        observations = [*QDVE_HISTORY, *saved.get("observations", [])]
        if saved.get("current"):
            observations.append(saved["current"])
        observed = {item["as_of"]: item for item in observations}
        # One observation per week; keep the latest reporting date for each week.
        weekly = {}
        current_week = date.fromisoformat(current["as_of"]).isocalendar()[:2]
        for as_of, item in sorted(observed.items()):
            week = date.fromisoformat(as_of).isocalendar()[:2]
            if week < current_week:
                weekly[week] = item
        stock["shopping_etf_valuation"] = dict(metric="fund_pe", ticker=ticker, isin=stock["isin"],
            currency=meta["share_class_currency"], current=current, observations=list(weekly.values())[-260:],
            retrieved_at=meta["retrieved_at"], source_url=meta["source_url"],
            method="Median der Emittenten-Fonds-KGVs, letzter verfügbarer Stichtag pro Woche. Vergleich erst ab drei abgeschlossenen Wochen.")
        return
    if ticker not in DISTRIBUTION_FREQUENCY:
        return
    stock["buy_trigger"] = "12M-Ausschüttungsrendite über ihrem eigenen historischen Quartalsend-Median."
    valuation = payload.get("shopping_etf_valuation") or previous.get("shopping_etf_valuation")
    if valuation:
        stock["shopping_etf_valuation"] = valuation
