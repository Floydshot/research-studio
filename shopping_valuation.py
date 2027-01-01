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
                          "VDIV.DE": 4, "EXSH.DE": 4, "XD3E.MI": 4, "JEPG.MI": 12}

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
    "BNP.PA": dict(isin="FR0000131104", currency="EUR", expires="2027-02-25",
                   period_end="2026-09-30", metric="historical_pe_safety",
                   check=dict(label="CET1 ratio", value=12.9, minimum=12.5, unit="%"),
                   source_url="https://invest.bnpparibas/en/document/3q26-pr#page=5"),
    "G.MI": dict(isin="IT0000062072", currency="EUR", expires="2027-03-20",
                 period_end="2026-09-30", metric="historical_pe_safety",
                 check=dict(label="Solvency II ratio", value=211, minimum=180, unit="%"),
                 source_url="https://www.generali.com/media/press-releases/all/2026/Financial-information-at-30-september-2026"),
    "NDA-FI.HE": dict(isin="FI4000297767", currency="EUR", expires="2027-02-15",
                      period_end="2026-09-30", metric="historical_pe_safety",
                      check=dict(label="CET1 buffer above requirement", value=190, minimum=150, unit="bp"),
                      source_url="https://www.nordea.com/en/press/2026-10-15/third-quarter-results-2026"),
    "SAN.PA": dict(isin="FR0000120578", currency="EUR", expires="2027-02-25",
                   period_end="2026-09-30", metric="historical_pe_safety",
                   # FY2025 plus 9M2026 less 9M2025, in EUR millions.
                   check=dict(label="Free cash flow / dividends paid",
                              value=(8089 + 6993 - 5452) / (4772 + 4923 - 4772), minimum=1, unit="×"),
                   source_url="https://www.sec.gov/Archives/edgar/data/1121404/000112140426000009/pressreleaseq32026english.htm",
                   source_urls=["https://www.sanofi.com/en/media-room/press-releases/2026/2026-01-29-06-30-00-3228191",
                                "https://www.sanofi.com/assets/dotcom/pressreleases/2026/2026-01-29-06-30-00-3228191-en.pdf#page=11"]),
    "RIO": dict(isin="US7672041008", currency="USD", expires="2027-02-18",
                period_end="2026-06-30", metric="forward_pe_regular_yield",
                maximum_multiple=10, minimum_yield=6, regular_distribution=2.54 + 2.11,
                distribution_basis="Regular cash dividends paid per NYSE ADS in the trailing 12 months. One ADS represents one ordinary share.",
                forward_basis_verified=True,
                source_url="https://www.sec.gov/Archives/edgar/data/863064/000162828026050377/rio-20260630_d2.htm"),
    "TTE.PA": dict(isin="FR0000120271", currency="EUR", expires="2027-02-10",
                   period_end="2026-09-30", metric="forward_pe_regular_yield",
                   maximum_multiple=9, minimum_yield=5, regular_distribution=4 * 0.90,
                   distribution_basis="Latest declared interim dividend per Paris ordinary share annualized. The fiscal-year total is not yet declared.",
                   forward_basis_verified=False,
                   source_url="https://totalenergies.com/investors/shares-and-dividends/dividends"),
    "O": dict(isin="US7561091049", currency="USD", expires="2027-02-15",
              period_end="2026-09-30", metric="forward_affo", per_share=(4.45 + 4.46) / 2,
              maximum_multiple=13, payout_ratio=100 * 2.4345 / 3.35, maximum_payout=80,
              affo_basis="Midpoint of FY2026 issuer guidance per diluted share. Payout uses nine-month paid dividends divided by nine-month diluted AFFO per share.",
              source_url="https://www.sec.gov/Archives/edgar/data/726728/000072672826000056/o-991q32026.htm",
              payout_source_url="https://www.realtyincome.com/sites/realty-income/files/2026-11/realty-income-q3-2026-10q.pdf#page=46"),
}
# All figures for these BDCs come from the reported quarter on the security.
BDC_RULES = {"MAIN": (1.50, 1.10), "ARCC": (1.00, 1.05), "CSWC": (1.20, 1), "TRIN": (None, 1)}


def company_rule(stock):
    from datetime import timedelta

    ticker = stock["ticker"]
    if ticker in COMPANY_RULES:
        return COMPANY_RULES[ticker]
    if ticker == "RDDT":
        report = stock.get("reported_fundamentals") or {}
        operating = report.get("latest_operating_metrics") or {}
        period_end = report.get("period")
        if not period_end or operating.get("period") != period_end or not operating.get("source_url"):
            return None
        return dict(isin="US75734B1008", currency="USD", metric="sales_growth_cash_flow",
                    period_end=period_end, expires=(date.fromisoformat(period_end) + timedelta(days=135)).isoformat(),
                    maximum_multiple=8, minimum_dauq_growth=10, minimum_fcf_margin=25,
                    source_url=operating["source_url"])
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
    valuation = dict(metric="distribution_yield", ticker=ticker, currency=info.get("currency"),
                     current=latest, observations=samples, retrieved_at=growth["retrieved_at"],
                     history_checked_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                     source_url=growth["source_url"],
                     method="Brutto-Barausschüttungen der letzten zwölf Monate je Anteil / Schlusskurs derselben Notierung. Referenz: Quartalsendwerte der letzten fünf Jahre.")
    if growth.get("cash_method") and growth.get("cash_source_url") and growth.get("fx_source_url"):
        valuation.update(source_urls=list(growth["source_urls"]), cash_source_url=growth["cash_source_url"],
                         fx_source_url=growth["fx_source_url"], cash_method=growth["cash_method"])
    return valuation


def apply_shopping_valuation(stock, previous=None, payload=None):
    """Attach the published rule and its reproducible inputs."""
    ticker = stock["ticker"]
    previous, payload = previous or {}, payload or {}
    rule = company_rule(stock)
    if rule:
        stock["shopping_company_rule"] = rule
        stock.setdefault("buy_trigger_evaluation_policy", "Die Regel wird mit aktuellen Kursen und den letzten geprüften Emittentenzahlen derselben Aktienbasis ausgewertet.")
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
