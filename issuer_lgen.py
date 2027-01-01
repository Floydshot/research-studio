"""Issuer-sourced Frankfurt multiples for Legal & General's ordinary share."""

from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
import math
from pathlib import Path
import re
from statistics import median
import subprocess
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

TICKER = "LGI.F"
ISIN = "GB0005603997"
SHARE_BASIS = "Legal & General ordinary 2.5p share; Frankfurt quotation in EUR"
BERLIN = ZoneInfo("Europe/Berlin")
LONDON = ZoneInfo("Europe/London")
ISSUER = "https://group.legalandgeneral.com"
FY_REPORT = ISSUER + "/asset/4984d6/globalassets/group/reporting-hub/reports/2026/annual-report-and-accounts-2025/annual-report-and-accounts-2025-accessible-pdf.pdf"
HY_REPORT = ISSUER + "/asset/4a1fe0/globalassets/group/reporting-hub/results/2026/half-year-results-2026/lg-2026-half-year-results-press-release-and-analyst-pack.pdf/"
REPORTS = {
    HY_REPORT: "7cef6f3040d1e0a048ed7fd60010bebce8f200a47fe21b91797042eba5bde78e",
}
CONSENSUS = ISSUER + "/investors/equity-investors-and-analyst-centre/consensus/"
ISSUER_SHARE_PRICE = ISSUER + "/investors/share-price"
ISSUER_SHARE_WIDGET = "https://legalgeneral2024eutfm.q4web.com/feed/StockQuote.svc/GetFullStockQuoteList?exchange=XLON&symbol=LGEN"
ECB_FX = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml"
ECB_HISTORY = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml"
YAHOO = "https://finance.yahoo.com/quote/LGI.F/history/"
EXCHANGE = "https://live.deutsche-boerse.com/en/equity/legal-general-grp?mic=XFRA"
LOGO = ISSUER + "/asset/492094/globalassets/global-shared-assets/logos/landg_logo.svg"
Q3_REPORT = ISSUER + "/newsroom/press-releases/2026/11/positive-q3-momentum-remain-on-track-to-meet-or-exceed-our-strategic-targets/"
DIVIDENDS = ISSUER + "/investors/shareholder-centre/dividend"
RESULTS_DATE = date(2027, 3, 8)
PERIOD_END = date(2026, 6, 30)
FORWARD_YEAR = 2027
ACCOUNTING_BASIS = "Basic core operating earnings, excluding non-retained US operations"

# Published core earnings and weighted share counts, GBP million and shares million.
# Half-year analyst pack p. 26, respective FY25, H1 2025 and H1 2026 columns.
CORE_EARNINGS = (1196, 633, 678)
WEIGHTED_SHARES = (5713, 5786, 5580)
# Annual accounts note 3(c), half-year notes 2.07 and 3.01.
# Insurance revenue, fund-management fees, and other contracts only.
REVENUES = ((9222, 908, 332), (4521, 436, 128), (5105, 516, 69))
HISTORY = (
    (2024, "2024-12-30", 2.750, 0.82950, 19.20, 10657, 5893179639),
    (2025, "2025-12-30", 2.990, 0.87120, 20.93, 10462, 5697611241),
)
METRIC_LABELS = {
    "current_pe": "Core operating P/E",
    "forward_pe": "Forward core operating P/E",
    "hist_pe": "Historical core operating P/E",
}


def _parse_aware(value):
    parsed = datetime.fromisoformat(value)
    if parsed.utcoffset() is None:
        raise ValueError("Zeitangabe ohne Zeitzone")
    return parsed


class _ConsensusRows(HTMLParser):
    def __init__(self):
        super().__init__()
        self.row = None
        self.cell = None
        self.rows = []

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        if tag in {"td", "th"} and self.row is not None:
            self.cell = []

    def handle_data(self, text):
        if self.cell is not None and text.strip():
            self.cell.append(text.strip())

    def handle_endtag(self, tag):
        if tag in {"td", "th"} and self.cell is not None:
            self.row.append(" ".join(self.cell))
            self.cell = None
        if tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None


def parse_consensus(html, checked):
    dates = set(re.findall(r"<p>\s*As of (\d{1,2} [A-Za-z]+ \d{4})\s*</p>", html))
    if len(dates) != 1:
        raise ValueError("Konsensdatum nicht eindeutig")
    as_of = datetime.strptime(dates.pop(), "%d %B %Y").date()
    if not 0 <= (checked - as_of).days <= 90:
        raise ValueError("Konsens außerhalb des bestätigten Zeitraums")
    parser = _ConsensusRows()
    parser.feed(html)
    matches = [
        row for row in parser.rows
        if len(row) == 6 and row[0] == "Core Operating Earnings Per Share (pence)"
        and re.fullmatch(rf"FY{FORWARD_YEAR % 100} Consensus [0-9.]+", row[1])
    ]
    if len(matches) != 1:
        raise ValueError("Core-Operating-EPS-Prognose nicht eindeutig")
    row, = matches
    consensus, low, high, midpoint = (float(cell.split()[-1]) for cell in row[1:5])
    analysts = int(row[-1].split()[-1])
    if not 0 < low <= consensus <= high or not low <= midpoint <= high or analysts < 3:
        raise ValueError("Ungültige Core-Operating-EPS-Prognose")
    return dict(as_of=as_of.isoformat(), eps_pence=consensus, analysts=analysts, fiscal_year=FORWARD_YEAR)


def parse_quote_date_fx(body, quoted):
    matches = [
        float(rate.attrib["rate"])
        for node in ElementTree.fromstring(body).iter()
        if node.attrib.get("time") == quoted.isoformat()
        for rate in node
        if rate.attrib.get("currency") == "GBP"
    ]
    if len(matches) != 1 or not 0.2 < matches[0] < 2:
        raise ValueError("Kein EZB-GBP-Kurs für Frankfurter Kurstag")
    return matches[0]


def parse_issued_shares(body, quoted, checked):
    rows = json.loads(body)["GetFullStockQuoteListResult"]
    if len(rows) != 1:
        raise ValueError("Emittenten-Aktienzahl nicht eindeutig")
    quote, = rows
    observed = datetime.strptime(quote["TradeDate"], "%m/%d/%Y %H:%M:%S").replace(tzinfo=LONDON)
    shares = int(quote["ShareOut"])
    if (quote["TickerSymbol"] != "LGEN" or quote["Exchange"] != "London Stock Exchange"
            or quote["CompanyName"].lower().strip() != "legal & general group plc"
            or not 1_000_000_000 < shares < 10_000_000_000
            or not 0 <= (checked - observed).total_seconds() <= 4 * 86400
            or abs((observed.date() - quoted).days) > 2):
        raise ValueError("Emittenten-Aktienzahl oder Notierung nicht aktuell bestätigt")
    return dict(shares=shares, observed_at=observed.isoformat())


def _read(url):
    if url not in {HY_REPORT, CONSENSUS, ECB_FX, ISSUER_SHARE_WIDGET}:
        raise ValueError("Unerwartete Quelle für Legal & General")
    # Use the platform trust store for the ECB certificate. No redirects, and
    # cap the entire request rather than just an individual socket read.
    result = subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--proto", "=https",
         "--max-time", "8", "--max-filesize", "12000000", "--", url],
        capture_output=True, check=True, timeout=10,
    )
    return result.stdout


def _quote_time(info):
    if (info.get("symbol"), info.get("exchange"), info.get("currency"), info.get("financialCurrency"),
            info.get("quoteType")) != (TICKER, "FRA", "EUR", "GBP", "EQUITY"):
        raise ValueError("Frankfurter EUR-Aktienbasis nicht bestätigt")
    return datetime.fromtimestamp(info["regularMarketTime"], timezone.utc)


def fetch_valuation(info):
    """Refresh all issuer/FX evidence. Retire the reviewed statement on the next results date."""
    checked = datetime.now(BERLIN)
    quote = _quote_time(info)
    if checked.date() >= RESULTS_DATE or not 0 <= (checked - quote).total_seconds() <= 4 * 86400:
        raise ValueError("Emittentenbericht oder Frankfurter Kurs außerhalb des bestätigten Zeitraums")
    # The reviewed interim report reprints the audited full-year comparators.
    # The much larger annual report remains the source of the historical reference.
    urls = (HY_REPORT, CONSENSUS, ECB_FX, ISSUER_SHARE_WIDGET)
    with ThreadPoolExecutor(max_workers=len(urls)) as executor:
        interim, html, fx, shares = executor.map(_read, urls)
    if sha256(interim).hexdigest() != REPORTS[HY_REPORT]:
        raise ValueError("Signierter Emittentenbericht wurde geändert")
    observed = quote.astimezone(BERLIN).date()
    checked = datetime.now(BERLIN)
    return dict(retrieved_at=checked.isoformat(timespec="seconds"), quote_as_of=quote.isoformat(),
                consensus=parse_consensus(html.decode("utf-8"), checked.date()),
                fx_date=observed.isoformat(), gbp_per_eur=parse_quote_date_fx(fx, observed),
                issued=parse_issued_shares(shares, observed, checked), report_digests=REPORTS)


def _roll(values):
    annual, prior, latest = values
    return annual - prior + latest


def calculate_metrics(stock, info, evidence, stamp):
    """Build only comparable same-currency ratios from validated dated evidence."""
    quote = _quote_time(info)
    retrieved, checked = _parse_aware(evidence["retrieved_at"]), _parse_aware(stamp)
    consensus, issued = evidence["consensus"], evidence["issued"]
    observed, consensus_date = _parse_aware(issued["observed_at"]), date.fromisoformat(consensus["as_of"])
    fx = evidence["gbp_per_eur"]
    if (stock.get("isin") != ISIN or stock.get("field_sources", {}).get("price") != "live"
            or stock.get("currency") != "EUR" or evidence["report_digests"] != REPORTS
            or _parse_aware(evidence["quote_as_of"]) != quote
            or not 0 <= (checked - retrieved).total_seconds() <= 120
            or not quote <= retrieved or checked.astimezone(BERLIN).date() >= RESULTS_DATE
            or not 0 <= (retrieved - quote).total_seconds() <= 4 * 86400
            or evidence["fx_date"] != quote.astimezone(BERLIN).date().isoformat()
            or not 0.2 < fx < 2 or not 0 <= (retrieved.date() - consensus_date).days <= 90
            or consensus["fiscal_year"] != FORWARD_YEAR or consensus["analysts"] < 3
            or not math.isfinite(consensus["eps_pence"]) or consensus["eps_pence"] <= 0
            or not 0 <= (retrieved - observed).total_seconds() <= 4 * 86400
            or abs((observed.date() - quote.astimezone(BERLIN).date()).days) > 2
            or not 1_000_000_000 < issued["shares"] < 10_000_000_000):
        raise ValueError("Emittentenbewertung nicht auf derselben Aktien-, Kurs- oder Periodenbasis")
    price_eur = stock["price"]
    price_gbp = price_eur * fx
    # FY25 weighted-average shares × 365 days, remove H1 2025 and add H1 2026 (181 days each).
    weighted = (WEIGHTED_SHARES[0] * 365 + (WEIGHTED_SHARES[2] - WEIGHTED_SHARES[1]) * 181) / 365
    trailing_eps = _roll(CORE_EARNINGS) / weighted
    revenue = _roll(tuple(map(sum, REVENUES))) * 1_000_000
    common = dict(
        validation_version=1, provider="Legal & General IR / ECB / Yahoo Finance", isin=ISIN,
        currency="EUR", financial_currency="GBP", share_basis=SHARE_BASIS,
        price_eur=price_eur, price_gbp=price_gbp, price_as_of=quote.isoformat(),
        fx_as_of=evidence["fx_date"], fx_source_url=ECB_FX, gbp_per_eur=fx,
        retrieved_at=evidence["retrieved_at"], price_source_url=YAHOO,
    )
    return {
        "current_pe": (price_gbp / trailing_eps, dict(
            common, fact_type="core_operating_basic_eps_ttm", accounting_basis=ACCOUNTING_BASIS,
            label=METRIC_LABELS["current_pe"], source_url=HY_REPORT,
            source_urls=[HY_REPORT, FY_REPORT, ECB_FX], period_end=PERIOD_END.isoformat(),
            earnings_million_gbp=_roll(CORE_EARNINGS), weighted_shares_million=weighted,
            eps_gbp=trailing_eps, method="Frankfurt EUR × dated ECB GBP/EUR ÷ issuer core earnings per weighted ordinary share for the twelve months ended 30 June 2026.")),
        "forward_pe": (price_gbp / (consensus["eps_pence"] / 100), dict(
            common, fact_type="core_operating_basic_eps_consensus", accounting_basis=ACCOUNTING_BASIS,
            label=METRIC_LABELS["forward_pe"], source_url=CONSENSUS, source_urls=[CONSENSUS, ECB_FX],
            **consensus, method="Frankfurt EUR × dated ECB GBP/EUR ÷ issuer-published FY27 analyst consensus for core operating EPS in GBP.")),
        "ps_ratio": (price_gbp * issued["shares"] / revenue, dict(
            common, fact_type="ifrs_customer_revenue_ttm", accounting_basis="IFRS 17 and IFRS 15 · retained operations",
            source_url=HY_REPORT, source_urls=[HY_REPORT, FY_REPORT, ISSUER_SHARE_PRICE, ECB_FX],
            period_end=PERIOD_END.isoformat(), revenue_gbp=revenue,
            outstanding_shares=issued["shares"], shares_as_of=issued["observed_at"],
            method="Current Frankfurt price × ordinary shares ÷ issuer revenue on a GBP basis. Audited FY2025 plus reviewed H1 2026 less H1 2025, excluding investment returns.")),
    }


def apply_valuation(stock, previous, info, evidence, stamp):
    fields = ("current_pe", "forward_pe", "ps_ratio")
    metadata = stock["field_metadata"]
    for field in fields:
        stock[field] = None
        stock["field_sources"][field] = "unavailable"
        stock["field_updated_at"][field] = None
        metadata[field] = dict(label=METRIC_LABELS.get(field, "P/S"),
                               unavailable_reason="No verified Legal & General issuer valuation.")
    try:
        metrics = calculate_metrics(stock, info, evidence, stamp)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError, OSError):
        for field in fields:
            prior = previous.get("field_metadata", {}).get(field, {})
            if (previous.get("isin") == ISIN and prior.get("isin") == ISIN
                    and prior.get("validation_version") == 1 and prior.get("source_url") in {FY_REPORT, HY_REPORT, CONSENSUS}
                    and previous.get("currency") == "EUR" and previous.get(field) is not None
                    and prior.get("retrieved_at") == previous.get("field_updated_at", {}).get(field)):
                stock[field] = previous[field]
                stock["field_sources"][field] = "previous"
                stock["field_updated_at"][field] = prior["retrieved_at"]
                metadata[field] = dict(prior)
        return
    for field, (value, fact) in metrics.items():
        stock[field] = round(value, 6)
        stock["field_sources"][field] = "live"
        stock["field_updated_at"][field] = fact["retrieved_at"]
        metadata[field] = fact
    stock["shopping_company_rule"] = dict(
        isin=ISIN, currency="EUR", metric="lgen_core_pe",
        source_url=Q3_REPORT, dividend_source_url=DIVIDENDS,
        period_end="2026-09-30", expires=RESULTS_DATE.isoformat(),
        maximum_multiple=12, solvency=213, minimum_solvency=190,
        core_eps_gbp=metadata["current_pe"]["eps_gbp"],
        regular_distribution_gbp=0.2191, dividend_ex_dates=["2026-04-23", "2026-08-20"],
        minimum_coverage=1,
    )


def catalogue_reference():
    samples = [
        dict(fiscal_year=year, price_date=day, close_eur=close, gbp_per_eur=fx,
             reported_eps_pence=eps, revenue_million_gbp=revenue, ordinary_shares=shares,
             pe=close * fx / (eps / 100), ps=close * fx * shares / (revenue * 1_000_000),
             price_source_url=YAHOO, eps_source_url=FY_REPORT)
        for year, day, close, fx, eps, revenue, shares in HISTORY
    ]
    reference = dict(reference_version=1, provider="Legal & General IR / ECB / Yahoo Finance",
                     currency="EUR", share_basis=SHARE_BASIS, verified_at="2027-01-01",
                     source_url=FY_REPORT, source_urls=[FY_REPORT, ECB_HISTORY, YAHOO],
                     period="Comparable FY2024 restated and FY2025", observations=samples,
                     comparable_to_current=True)
    logo = (Path(__file__).resolve().parent / "client/company-logos/legal-general.svg").read_bytes()
    return dict(
        name="Legal & General", ticker=TICKER, isin=ISIN, wkn="851584", asset_type="stock",
        exchange="Frankfurt", quote_currency="EUR", financial_currency="GBP",
        aliases=["LGEN", "LGEN.L", "Legal & General Group Plc", "Legal and General", "LGI", ISIN, "851584"],
        country="Vereinigtes Königreich", cluster="Europäische Versicherer",
        share_basis=SHARE_BASIS, identity_sources=[EXCHANGE, ISSUER_SHARE_PRICE],
        active_in_portfolios=False, reference_set="lgen-retained-2026", tranche_policy="individual_only",
        logo=dict(data_uri="data:image/svg+xml;base64," + b64encode(logo).decode(),
                  source_url=LOGO, source_page=ISSUER, mime_type="image/svg+xml"),
        hist_pe=median(row["pe"] for row in samples), hist_ps=median(row["ps"] for row in samples),
        hist_div=8.31,
        field_metadata=dict(
            hist_pe=dict(reference, label=METRIC_LABELS["hist_pe"], accounting_basis=ACCOUNTING_BASIS,
                         method="Median of the FY2024 restated and FY2025 core operating P/E at the respective Frankfurt year-end closes. No older retained-scope comparators are reported."),
            hist_ps=dict(reference, accounting_basis="IFRS 17 and IFRS 15 · retained operations",
                         method="Median of year-end Frankfurt market capitalization divided by reported retained-scope contract revenue. No older retained-scope comparators are reported."),
            hist_div=dict(reference, accounting_basis="Frankfurt cash distributions",
                          source_url=YAHOO, source_urls=[YAHOO, DIVIDENDS], observations=[],
                          period="FY2022–FY2025 on Frankfurt cash basis",
                          method="Median of annual gross distributions per ordinary share divided by the same year's Frankfurt closing price.")),
        buy_trigger="Core operating P/E at most 12×, Solvency II at least 190% and regular dividend covered by core earnings.",
        buy_trigger_rationale="The proposed maximum implies an 8.33% core earnings yield. The 190% level is the top of management's target range.",
    )
