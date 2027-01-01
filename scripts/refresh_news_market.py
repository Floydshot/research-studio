"""Refresh Floyd's private market board through the normal market-data job."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import math
import os
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


MARKETS = (
    ("sp500", "^GSPC", "INDEX"),
    ("nasdaq", "^IXIC", "INDEX"),
    ("vix", "^VIX", "INDEX"),
    ("tnx_10y", "^TNX", "INDEX"),
    ("eurusd", "EURUSD=X", "CURRENCY"),
    ("GOLD", "GC=F", "FUTURE"),
    ("BRENT", "BZ=F", "FUTURE"),
    ("BTC", "BTC-USD", "CRYPTOCURRENCY"),
    ("dax", "^GDAXI", "INDEX"),
)
MARKET_CURRENCIES = {"dax": "EUR"}
AUDIENCE = "research-studio-news-market"
UPLOAD_URL = "https://research-studio.research-studio.workers.dev/api/projects/news-market-refresh"


def iso_instant(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def positive(value):
    return type(value) in (float, int) and math.isfinite(value) and value > 0


def market_quote(market, info, now):
    symbol, ticker, quote_type = market
    currency = MARKET_CURRENCIES.get(symbol, "USD")
    if info.get("symbol") != ticker or info.get("quoteType") != quote_type or info.get("currency") != currency:
        return None
    price = info.get("regularMarketPrice")
    market_time = info.get("regularMarketTime")
    if not positive(price) or type(market_time) is not int or not 0 < market_time <= now.timestamp() + 60:
        return None
    previous = info.get("regularMarketPreviousClose")
    return {
        "symbol": symbol,
        "ticker": ticker,
        "currency": currency,
        "value": price,
        "previous": previous if positive(previous) else None,
        "asOf": iso_instant(datetime.fromtimestamp(market_time, timezone.utc)),
    }


def fetch_markets():
    import yfinance as yf

    def fetch(market):
        try:
            info = yf.Ticker(market[1]).info
            return market_quote(market, info, datetime.now(timezone.utc))
        except Exception as error:
            print(f"News market quote unavailable: {market[0]} ({type(error).__name__})", flush=True)
            return None

    with ThreadPoolExecutor(max_workers=4) as executor:
        quotes = [quote for quote in executor.map(fetch, MARKETS) if quote is not None]
    return {"generatedAt": iso_instant(datetime.now(timezone.utc)), "items": quotes}


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request_json(url, token, body=None):
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json", "User-Agent": "Research Studio News"}
    if body is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(body, separators=(",", ":"), allow_nan=False).encode()
    with build_opener(RejectRedirect()).open(Request(url, data=body, headers=headers), timeout=15) as result:
        return json.load(result)


def upload_snapshot(snapshot):
    endpoint = urlsplit(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"])
    query = [(key, value) for key, value in parse_qsl(endpoint.query) if key != "audience"]
    target = urlunsplit(endpoint._replace(query=urlencode([*query, ("audience", AUDIENCE)])))
    token = request_json(target, os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])["value"]
    return request_json(UPLOAD_URL, token, snapshot)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upload", action="store_true", help="Upload to the private Worker route from GitHub Actions")
    arguments = parser.parse_args()
    snapshot = fetch_markets()
    if not snapshot["items"]:
        raise SystemExit("No verified market quotes were available. The private snapshot was retained.")
    found = {row["symbol"] for row in snapshot["items"]}
    missing = [symbol for symbol, *_ in MARKETS if symbol not in found]
    if missing:
        print("No refreshed quotes for " + ", ".join(missing) + ". Prior quotes remain available if present.")
    print(f"Verified {len(found)}/{len(MARKETS)} News market quotes.")
    if arguments.upload:
        result = upload_snapshot(snapshot)
        print(f"::notice file=scripts/refresh_news_market.py,title=Treehouse News market data::"
              f"Private Worker accepted {result['received']}/{len(MARKETS)} market quotes; "
              f"{result['updated']} rows updated.")
    elif missing:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
