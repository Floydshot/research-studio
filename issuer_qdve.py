"""Verify QDVE's current basket valuation from its official iShares product page.

This is the issuer's adjusted, trailing holdings P/E, not ETF NAV divided by
fund investment income, a forward P/E, or an unadjusted company P/E.  No
historical valuation is inferred from prices or the current portfolio.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from html import unescape
from html.parser import HTMLParser
import json
import math
import re
import ssl
from typing import Any, Callable
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


SOURCE_URL = "https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf"
HOLDINGS_ENDPOINT = "https://www.ishares.com/varnish-api/uk-retail01-product-data/product-data/api/v2/get-product-data"
ISIN = "IE00B3WJKG14"
FUND_NAME = "iShares S&P 500 Information Technology Sector UCITS ETF"
MAX_BYTES = 4_000_000
TIMEOUT_SECONDS = 15
MAX_VALUATION_AGE_DAYS = 14
USER_AGENT = "ResearchStudio/1.0 research-studio.research-studio.workers.dev"
_COMPONENTS = {"fundHeader", "keyFundFacts", "fundamentalsAndRisk"}


def _clock(now: datetime | None) -> datetime:
    value = now or datetime.now(timezone.utc)
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise ValueError("QDVE verification requires an aware timestamp")
    return value.astimezone(timezone.utc)


def _text(value: Any) -> str:
    return " ".join(unescape(value).split()) if isinstance(value, str) else ""


class _Components(HTMLParser):
    def __init__(self, names: set[str] = _COMPONENTS) -> None:
        super().__init__(convert_charrefs=True)
        self.names = names
        self.components: dict[str, dict[str, Any]] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "walrus-render-on-client":
            return
        raw = dict(attrs).get("componentprops")
        if not isinstance(raw, str):
            return
        try:
            value = json.loads(raw)
        except (ValueError, RecursionError) as exc:
            # An incomplete component cannot prove identity or valuation.
            raise ValueError("Malformed iShares product component") from exc
        if (not isinstance(value, dict) or not isinstance(value.get("componentId"), str)
                or value["componentId"] not in self.names):
            return
        name = value["componentId"]
        if name in self.components and self.components[name] != value:
            raise ValueError("Conflicting iShares product components")
        self.components[name] = value


def _points(component: dict[str, Any]) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}

    def walk(value: Any, depth: int = 0) -> None:
        if depth > 30:
            raise ValueError("iShares product component exceeds nesting limit")
        if isinstance(value, dict):
            name = value.get("fullName")
            if isinstance(name, str) and "value" in value:
                if name in result and result[name] != value:
                    raise ValueError("Conflicting iShares fundamental datapoints")
                result[name] = value
                return
            for child in value.values():
                walk(child, depth + 1)
        elif isinstance(value, list):
            for child in value:
                walk(child, depth + 1)

    # Config objects also contain field names, but are not published datapoints.
    walk(component.get("containersByNameMap", {}))
    return result


def _day(value: Any) -> date:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("Missing iShares valuation date")
    digits = str(value)
    if not re.fullmatch(r"20\d{6}", digits):
        raise ValueError("Invalid iShares valuation date")
    return date(int(digits[:4]), int(digits[4:6]), int(digits[6:]))


def _positive(value: Any, maximum: float) -> float:
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or not 0 < value <= maximum):
        raise ValueError("Missing or invalid iShares fundamental value")
    return float(value)


def parse_qdve_fundamentals(content: str, now: datetime | None = None) -> dict[str, Any]:
    """Read exact issuer fields, requiring matching identity, policy and P/E method."""
    moment = _clock(now)
    if not isinstance(content, str) or len(content.encode("utf-8")) > MAX_BYTES:
        raise ValueError("Invalid or oversized iShares product document")
    parser = _Components()
    parser.feed(content)
    if set(parser.components) != _COMPONENTS:
        raise ValueError("Required iShares product components are missing")
    header = _points(parser.components["fundHeader"])
    facts = _points(parser.components["keyFundFacts"])
    fundamentals = _points(parser.components["fundamentalsAndRisk"])

    def value(points: dict[str, dict[str, Any]], key: str) -> Any:
        return points.get(key, {}).get("value")

    if (_text(value(header, "fundHeader.fundName.productIsin")) != ISIN
            or _text(value(facts, "keyFundFacts.isin")) != ISIN
            or _text(value(header, "fundHeader.fundName.fundName")).casefold() != FUND_NAME.casefold()):
        raise ValueError("iShares fund identity does not match QDVE")
    if _text(value(facts, "keyFundFacts.useOfProfitsCode")) != "Accumulating":
        raise ValueError("QDVE accumulating share-class policy could not be verified")
    currency = _text(value(facts, "keyFundFacts.baseCurrencyCode"))
    if currency != "USD":
        raise ValueError("Unexpected QDVE share-class currency")
    pe = fundamentals.get("fundamentalsAndRisk.priceEarnings", {})
    if pe.get("name") != "priceEarnings" or pe.get("active") is not True:
        raise ValueError("Missing active iShares holdings P/E datapoint")
    current_pe = _positive(pe.get("value"), 60)
    as_of = _day(pe.get("asOfDate"))
    if not 0 <= (moment.date() - as_of).days <= MAX_VALUATION_AGE_DAYS:
        raise ValueError("iShares holdings P/E is stale or in the future")
    method = _text(pe.get("infoBubble"))
    normalized_method = method.casefold()
    required_method = ("latest closing price", "latest 12 months", "earnings per share",
                       "negative earnings are excluded", "extraordinary items are excluded",
                       "p/e ratios over 60 are set to 60")
    if not all(part in normalized_method for part in required_method):
        raise ValueError("iShares holdings P/E methodology changed or is missing")
    stamp = moment.isoformat(timespec="seconds")
    result: dict[str, Any] = dict(
        validation_version=1, ticker="QDVE.DE", isin=ISIN,
        provider="iShares/BlackRock", fact_type="fund_holdings_trailing_pe",
        fund_name=FUND_NAME, current_pe=current_pe, as_of=as_of.isoformat(),
        source_url=SOURCE_URL, source_urls=[SOURCE_URL],
        retrieved_at=stamp, verified_at=stamp, method=method,
        valuation_basis="Issuer-published holdings P/E; TTM EPS; negative earnings and extraordinary items excluded; individual P/E capped at 60.",
        share_class_currency=currency, distribution_policy="accumulating",
        cash_distribution_yield=0.0, historical_pe=None,
    )
    domicile = _text(value(facts, "keyFundFacts.domicile"))
    if domicile:
        if domicile != "Ireland":
            raise ValueError("Unexpected QDVE fund domicile")
        result["domicile"] = domicile
    ter = value(facts, "keyFundFacts.emeaMgt")
    if ter is not None:
        result["ter_percent"] = _positive(ter, 5)
    inception = value(facts, "keyFundFacts.inceptionDate")
    if inception is not None:
        result["inception_date"] = _day(inception).isoformat()
    return result


def _allowed_url(url: str) -> None:
    try:
        parsed = urlsplit(url)
        valid = (parsed.scheme == "https" and parsed.hostname == "www.ishares.com"
                 and parsed.username is None and parsed.password is None
                 and parsed.port in {None, 443} and "#" not in url
                 and (re.search(r"/products/280510(?:/|$)", parsed.path) is not None
                      or parsed.path == urlsplit(HOLDINGS_ENDPOINT).path))
    except (TypeError, ValueError):
        valid = False
    if not valid:
        raise ValueError("Unexpected iShares fund source URL")


class _OfficialRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, newurl):
        _allowed_url(newurl)
        return super().redirect_request(request, fp, code, message, headers, newurl)


def _network_fetch(url: str) -> bytes:
    _allowed_url(url)
    try:
        import certifi
        context = ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        context = ssl.create_default_context()
    json_request = url.startswith(HOLDINGS_ENDPOINT + "?")
    request = Request(url, headers={"User-Agent": USER_AGENT,
                                   "Accept": "application/json" if json_request else "text/html",
                                   "x-application-id": "pp-ui-csr",
                                   "Accept-Language": "en-GB,en;q=0.9"})
    opener = build_opener(_OfficialRedirectHandler(), HTTPSHandler(context=context))
    with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
        _allowed_url(response.url)
        content = response.read(MAX_BYTES + 1)
    return content


def fetch_qdve_fundamentals(now: datetime | None = None,
                            fetcher: Callable[[str], bytes] | None = None) -> dict[str, Any]:
    """Fetch once, with bounded response size and verified TLS; fail closed."""
    moment = _clock(now)
    content = (fetcher or _network_fetch)(SOURCE_URL)
    if not isinstance(content, bytes) or len(content) > MAX_BYTES:
        raise ValueError("Invalid or oversized iShares product response")
    result = parse_qdve_fundamentals(content.decode("utf-8"), moment)
    stamp = _clock(now).isoformat(timespec="seconds")
    return {**result, "retrieved_at": stamp, "verified_at": stamp}


def _holdings_selector(document: str) -> tuple[dict[str, Any], int]:
    # The server also emits a placeholder with no data context.
    class Holdings(_Components):
        def handle_starttag(self, tag, attrs):
            raw = dict(attrs).get("componentprops")
            if tag == "walrus-render-on-client" and raw:
                item = json.loads(raw)
                if item.get("componentId") == "holdings" and not item.get("context"):
                    return
            super().handle_starttag(tag, attrs)

    parser = Holdings({"holdings"})
    parser.feed(document)
    item = parser.components["holdings"]
    context = item["context"]
    identity = {"productId": "280510", "portfolioType": "ISHARES_FUND_DATA",
                "currencyCode": "USD", "aladdinFundTicker": "ISIUITTTL", "appSubType": "ISHARES"}
    if any(context.get(key) != value for key, value in identity.items()):
        raise ValueError("Unexpected iShares holdings identity")
    day = int(item["initAsOfDates"]["all"])
    _day(day)
    return context, day


def _holdings_url(context: dict[str, Any], day: int) -> str:
    return HOLDINGS_ENDPOINT + "?" + urlencode({
        "appSubType": "ISHARES", "appType": "PRODUCT_PAGE", "component": "holdings.all",
        "locale": context["locale"], "portfolioId": "280510", "targetSite": context["targetSite"],
        "userType": context["userType"], "excludeContent": "true", "asOfDate": day, "includeConfig": "true",
    })


def _isin_valid(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}[0-9]", value):
        return False
    digits = "".join(str(int(char, 36)) for char in value)
    return sum(sum(map(int, str(int(char) * (1 + index % 2))))
               for index, char in enumerate(reversed(digits))) % 10 == 0


def parse_qdve_research(content: str, holdings: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    """Pair issuer NAV and holdings by product ID and explicit observation dates."""
    moment = _clock(now)
    core = parse_qdve_fundamentals(content, moment)
    context, requested_day = _holdings_selector(content)
    if (holdings.get("productId") != 280510 or holdings.get("fundName") != FUND_NAME
            or holdings.get("currencyCode") != "USD" or holdings.get("aladdinFundTicker") != "ISIUITTTL"):
        raise ValueError("Unexpected iShares holdings response")
    points = holdings["componentsByNameMap"]["holdings"]["containersByNameMap"]["all"]["dataPointsByNameMap"]
    if points["asOfDate"]["value"] != requested_day or not 0 <= (moment.date() - _day(requested_day)).days <= 14:
        raise ValueError("Unexpected iShares holdings date")
    mapping = {"ticker": "ticker", "name": "issueName", "isin": "isin", "assetClass": "assetClass",
               "sector": "sectorName", "country": "countryOfRisk", "exchange": "exchange",
               "currency": "marketCurrencyCode", "weight": "holdingPercent", "marketValue": "marketValue",
               "unitPrice": "unitPrice", "units": "unitsHeld"}
    columns = {key: points[column]["value"] for key, column in mapping.items()}
    names = list(columns)
    if any(not isinstance(values, list) for values in columns.values()) or len({len(v) for v in columns.values()}) != 1:
        raise ValueError("iShares holdings columns are misaligned")
    rows = [dict(zip(names, values)) for values in zip(*columns.values())]
    equities = [row for row in rows if row["assetClass"] == "Equity"]

    parser = _Components(_COMPONENTS | {"performance"})
    parser.feed(content)
    fundamentals = _points(parser.components["fundamentalsAndRisk"])
    count = fundamentals["fundamentalsAndRisk.numHoldings"]["value"]
    if (not equities or count != len(equities) or len({row["isin"] for row in equities}) != count
            or any(not _isin_valid(row["isin"]) or not row["ticker"] or not row["name"] for row in equities)
            or any(not isinstance(row["weight"], (float, int)) or not math.isfinite(row["weight"]) for row in rows)
            or abs(sum(row["weight"] for row in rows) - 100) > 0.5):
        raise ValueError("iShares holdings count, identity or weight did not reconcile")

    chart = parser.components["performance"]["containersByNameMap"]["chart"]["dataPointsByNameMap"]
    if chart["currencySymbol"]["value"] != "USD" or chart["fundName"]["value"].casefold() != FUND_NAME.casefold():
        raise ValueError("iShares NAV series identity did not match")

    def series(field: str) -> list:
        point = chart[field]
        if len(point["asOfDate"]) != len(point["value"]):
            raise ValueError("iShares performance columns are misaligned")
        values = [[_day(day).isoformat(), _positive(float(value), 1e9)] for day, value in
                  zip(point["asOfDate"], point["value"])]
        if (len(values) < 2 or any(a[0] >= b[0] for a, b in zip(values, values[1:]))
                or values[-1][0] > moment.date().isoformat()):
            raise ValueError("Invalid iShares performance series")
        return values

    facts = _points(parser.components["keyFundFacts"])
    aum = facts["keyFundFacts.totalNetAssetsFundLevel"]
    nav_date, nav = series("navData")[-1]
    return {
        "version": 1, "isin": ISIN, "sourceUrl": SOURCE_URL,
        "holdingsUrl": _holdings_url(context, requested_day), "holdingsAsOf": _day(requested_day).isoformat(),
        "retrievedAt": moment.isoformat(timespec="seconds"), "currency": "USD",
        "equityCount": count, "holdings": rows,
        "netAssets": _positive(aum["value"], 1e13), "netAssetsAsOf": _day(aum["asOfDate"]).isoformat(),
        "nav": nav, "navAsOf": nav_date,
        "ter": core.get("ter_percent"), "pe": core["current_pe"], "peAsOf": core["as_of"],
        "navReturn": series("performanceData"), "indexReturn": series("benchmarkData"),
        "indexName": chart["benchmarkName"]["value"],
    }


def fetch_qdve_research(document: str, now: datetime | None = None,
                        fetcher: Callable[[str], bytes] | None = None) -> dict[str, Any]:
    context, day = _holdings_selector(document)
    response = (fetcher or _network_fetch)(_holdings_url(context, day))
    if not isinstance(response, bytes) or len(response) > MAX_BYTES:
        raise ValueError("Invalid iShares holdings payload")
    return parse_qdve_research(document, json.loads(response), now)
