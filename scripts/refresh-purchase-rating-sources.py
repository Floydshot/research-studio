"""Extend the dated public sources used to rate purchases."""
import argparse
from copy import deepcopy
from datetime import date, datetime, time, timedelta, timezone
import json
import math
from pathlib import Path
import re
import sys
import tempfile
from time import sleep
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
TIMING = ROOT / "purchase-timing"
DESTINATION = TIMING / "rating-sources.json"
sys.path.insert(0, str(TIMING))
from growth_earnings import first_filed_eps

CNN = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata"
ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml"
SEC_AGENT = "Research Studio 140447217+Floydshot@users.noreply.github.com"
CNN_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Origin": "https://edition.cnn.com",
    "Referer": "https://edition.cnn.com/markets/fear-and-greed",
}
MOODS = {"extreme fear", "fear", "neutral", "greed", "extreme greed"}
ZONES = {"USD": ZoneInfo("America/New_York"), "EUR": ZoneInfo("Europe/Berlin")}
SESSION_END = {"USD": time(16), "EUR": time(17, 30)}
SEC_CIKS = {"AMD": 2488, "AVGO": 1730168}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def fetch(url, headers=None, ceiling=3_000_000):
    with urlopen(Request(url, headers=headers or {}), timeout=12) as response:
        payload = response.read(ceiling + 1)
    if len(payload) > ceiling:
        raise ValueError("Source exceeded response-size limit")
    return payload


def iso_day(value):
    try:
        parsed = date.fromisoformat(value)
        return value if parsed.isoformat() == value else None
    except (TypeError, ValueError):
        return None


def instant(value):
    try:
        parsed = datetime.fromisoformat(value)
        return parsed if parsed.tzinfo is not None else None
    except (TypeError, ValueError):
        return None


def positive(value):
    return type(value) in (float, int) and math.isfinite(value) and value > 0


def sentiment_rows(payload, start, today):
    result = {}
    for row in payload["fear_and_greed_historical"]["data"]:
        epoch, score, mood = (row.get(key) for key in ("x", "y", "rating"))
        # CNN's final entry may be an intraday timestamp. Use daily samples only.
        if type(epoch) not in (int, float) or not math.isfinite(epoch) or epoch % 86_400_000:
            continue
        day = datetime.fromtimestamp(epoch / 1000, timezone.utc).date().isoformat()
        if (start < day < today and type(score) in (int, float) and 0 <= score <= 100
                and mood in MOODS):
            result[day] = [round(score, 6), mood]
    return result


def fx_rows(payload, start, today):
    root = ET.fromstring(payload)
    result = {}
    for point in root.iter():
        day = iso_day(point.get("time"))
        if day is None or not start < day < today:
            continue
        for rate in point:
            if rate.get("currency") == "USD":
                value = float(rate.get("rate"))
                if positive(value):
                    result[day] = value
    return result


def verified_prices(data, ticker, currency, as_of):
    candidates = []
    for group in [*data.get("portfolios", []), data.get("security_universe") or {}]:
        for stock in group.get("stocks", []):
            returns = stock.get("price_returns") or {}
            if ((stock.get("ticker"), stock.get("currency"), returns.get("currency")) ==
                    (ticker, currency, currency) and returns.get("source_status") in {"live", "previous"}):
                candidates.append(returns)
    if not candidates or currency not in ZONES:
        return {}
    returns = max(candidates, key=lambda row: row.get("as_of") or "")
    through = iso_day(returns.get("as_of"))
    if through is None:
        return {}
    zone = ZONES[currency]
    today = as_of.astimezone(zone).date().isoformat()
    result = {}
    for day, close, observed in returns.get("recent_closes") or []:
        stamp = instant(observed)
        if (iso_day(day) and day <= through and day < today and positive(close) and stamp
                and stamp.astimezone(zone).date().isoformat() == day and stamp <= as_of):
            result[day] = close

    # A published regular-session snapshot can already contain the prior close
    # before the next full daily refresh. Discard in-session observations.
    for snapshot in data.get("performance_refreshes", []):
        quote = snapshot.get("quotes", {}).get(ticker)
        received = instant(snapshot.get("retrieved_at"))
        if not quote or len(quote) != 3 or not received:
            continue
        close, quote_currency, observed = quote
        stamp = instant(observed)
        if quote_currency != currency or not positive(close) or not stamp or not stamp <= received <= as_of:
            continue
        local = stamp.astimezone(zone)
        day = local.date().isoformat()
        if (day == snapshot.get("date") and day < today and local.weekday() < 5
                and SESSION_END[currency] <= local.time() <= time(17, 45)
                and (currency != "USD" or local.time() <= time(16, 15))):
            result.setdefault(day, close)
    return result


def merge_prices(prior, base, candidate, through):
    overlap = [close / (prior.get(day) or base[day]) for day, close in sorted(candidate.items())
               if day in prior or day in base][-10:]
    if len(overlap) < 3 or any(abs(ratio - 1) > 0.005 for ratio in overlap):
        raise ValueError("share and price basis could not be reconciled with previous closes")
    added = {day: close for day, close in candidate.items() if day > through and day not in prior}
    return dict(sorted({**prior, **added}.items()))


def source_cik(url):
    match = re.fullmatch(r"https://data\.sec\.gov/api/xbrl/companyfacts/CIK(\d{10})\.json", url or "")
    return int(match[1]) if match else None


def fetch_quarters(ticker, cik, market, today):
    source = f"https://data.sec.gov/api/xbrl/companyconcept/CIK{cik:010d}/us-gaap/EarningsPerShareDiluted.json"
    concept = json.loads(fetch(source, {"User-Agent": SEC_AGENT, "Accept": "application/json"}))
    if int(concept.get("cik") or 0) != cik or concept.get("tag") != "EarningsPerShareDiluted":
        raise ValueError(f"{ticker}: unexpected SEC concept")
    facts = {"facts": {"us-gaap": {"EarningsPerShareDiluted": concept}}}
    rows = [row for row in first_filed_eps(facts, market)
            if iso_day(row[1]) and row[1] < today and type(row[2]) in (float, int) and math.isfinite(row[2])]
    if not rows:
        raise ValueError(f"{ticker}: no validated filings")
    return {"source": source, "checked": today, "quarters": rows}


def update_rating_sources(data, as_of, previous, amd, markets, filings, with_sec, local_cnn=None, local_ecb=None):
    today = as_of.astimezone(ZONES["USD"]).date().isoformat()
    start = min([amd["through"], *(market["through"] for market in markets)])
    base_fx = {row["date"]: row["fx"] for row in amd["rows"] if positive(row["fx"])}
    result = {"version": 1, **deepcopy(previous)}
    result.setdefault("quotes", {})
    result.setdefault("filings", {})
    result.setdefault("sentiment", {})
    result.setdefault("fx", {})
    next_sentiment = max(result["sentiment"], default=start)
    first_sentiment = max(start, (date.fromisoformat(next_sentiment) - timedelta(days=14)).isoformat())
    try:
        payload = local_cnn if local_cnn is not None else json.loads(fetch(CNN + "/" + first_sentiment, CNN_HEADERS))
        observations = sentiment_rows(payload, start, today)
        if not observations:
            raise ValueError("no dated daily CNN observations")
        for day, row in observations.items():
            result["sentiment"].setdefault(day, row)
    except (OSError, ValueError, TypeError, KeyError) as error:
        print(f"::warning::Purchase Fear & Greed preserves verified observations ({error})")
    try:
        payload = local_ecb if local_ecb is not None else fetch(ECB)
        rates = fx_rows(payload, start, today)
        if not rates:
            raise ValueError("no dated ECB rates")
        for day, rate in rates.items():
            result["fx"].setdefault(day, rate)
    except (OSError, ValueError, ET.ParseError) as error:
        print(f"::warning::Purchase FX preserves verified observations ({error})")

    amd_market = {**amd, "currency": "USD", "rows": [[row["date"], row["close"]] for row in amd["rows"]]}
    for market in [amd_market, *markets]:
        ticker, currency = market["ticker"], market["currency"]
        quotes = result["quotes"].get(ticker, {})
        base = {day: close * (base_fx.get(day, 0) if currency == "USD" else 1)
                for day, close in market["rows"] if currency != "USD" or day in base_fx}
        try:
            incoming = verified_prices(data, ticker, currency, as_of)
            merged = merge_prices(dict(quotes.get("rows", [])), base, incoming, market["through"])
            result["quotes"][ticker] = {**quotes, "currency": currency, "rows": list(merged.items())}
        except (ValueError, KeyError, TypeError) as error:
            print(f"::warning::{ticker}: purchase closes preserve verified observations ({error})")

        cik = SEC_CIKS.get(ticker) or source_cik(filings.get(ticker, {}).get("source"))
        prior = result["filings"].get(ticker, {})
        checked = prior.get("checked", "1900-01-01")
        latest_end = (prior.get("quarters") or filings.get(ticker, {}).get("quarters") or [["1900-01-01"]])[-1][0]
        days = (date.fromisoformat(today) - date.fromisoformat(latest_end)).days
        due = (date.fromisoformat(today) - date.fromisoformat(checked)).days >= (7 if days < 95 else 1)
        if with_sec and cik and due:
            try:
                refreshed = fetch_quarters(ticker, cik, market, today)
                published = {row[0]: row for row in prior.get("quarters", [])}
                for row in refreshed["quarters"]:
                    published.setdefault(row[0], row)
                result["filings"][ticker] = {**refreshed, "quarters": sorted(published.values())}
            except (OSError, ValueError, TypeError, KeyError, OverflowError) as error:
                print(f"::warning::{ticker}: purchase EPS preserves verified reports ({error})")
            # SEC fair access permits no more than ten requests per second.
            sleep(0.2)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / "data.json")
    parser.add_argument("--no-sec", action="store_true")
    parser.add_argument("--cnn-input", type=Path)
    parser.add_argument("--ecb-input", type=Path)
    arguments = parser.parse_args()
    previous = read(DESTINATION) if DESTINATION.exists() else {}
    result = update_rating_sources(
        read(arguments.data), datetime.now(timezone.utc), previous, read(TIMING / "amd-market.json"),
        read(TIMING / "growth-market.json"), read(TIMING / "growth-earnings.json"), not arguments.no_sec,
        read(arguments.cnn_input) if arguments.cnn_input else None,
        arguments.ecb_input.read_bytes() if arguments.ecb_input else None)
    if result != previous:
        with tempfile.NamedTemporaryFile(mode="w", dir=TIMING, delete=False, encoding="utf-8") as handle:
            json.dump(result, handle, separators=(",", ":"), allow_nan=False)
            handle.write("\n")
        Path(handle.name).replace(DESTINATION)
    print("Purchase sentiment through", max(result["sentiment"], default="bundled snapshot"))
    for ticker, quote in result["quotes"].items():
        print(ticker, quote["rows"][-1][0] if quote["rows"] else "bundled snapshot")


if __name__ == "__main__":
    main()
