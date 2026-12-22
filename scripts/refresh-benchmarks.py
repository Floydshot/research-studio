"""Publish Xetra EUR closes and regular-session quotes for Performance benchmarks."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
from pathlib import Path
from statistics import median
import sys
import tempfile
from urllib.request import Request, urlopen

from refresh_due import BERLIN, instant
from refresh_intraday import confirmed_quote, market_due

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from history_corrections import repair_verified_xetra_close


BENCHMARKS = (
    ("world", "EUNL.DE"),
    ("sp500", "SXR8.DE"),
    ("nasdaq", "SXRV.DE"),
)
DESTINATION = Path(__file__).resolve().parents[1] / "purchase-timing" / "benchmarks.json"
PAGES_BENCHMARKS = "https://floydshot.github.io/research-studio/performance-benchmarks.json"


def xetra_metadata(meta, ticker):
    return tuple(meta.get(key) for key in ("symbol", "currency", "exchangeName", "instrumentType")) == (
        ticker, "EUR", "GER", "ETF")


def closes(ticker, today, previous):
    import yfinance as yf

    etf = yf.Ticker(ticker)
    history = etf.history(period="10y", interval="1d", auto_adjust=False, actions=True, keepna=True, timeout=16)
    metadata = etf.get_history_metadata()
    if not xetra_metadata(metadata, ticker):
        raise ValueError(f"{ticker}: erwartete Xetra-EUR-Notierung fehlt")
    if history["Dividends"].fillna(0).ne(0).any():
        raise ValueError(f"{ticker}: unerwartete Barausschüttung bei thesaurierender Anteilsklasse")
    history, corrections = repair_verified_xetra_close(
        history, ticker, history_metadata=metadata, retrieved_at=datetime.now(BERLIN).isoformat())
    prices = history["Close"].dropna()
    rows = [[index.date().isoformat(), round(float(price), 6)] for index, price in prices.items()
            if index.date() < today and 0 < price < float("inf")]
    if len(rows) < 2200 or any(a[0] >= b[0] for a, b in zip(rows, rows[1:])):
        raise ValueError(f"{ticker}: unvollständige Tagesreihe")
    if previous:
        if rows[-1][0] < previous[-1][0]:
            raise ValueError(f"{ticker}: älterer Kursstand")
        # Retain already confirmed sessions when Yahoo's window rolls forward
        # or returns a blank daily bar. Require a consistent raw split basis.
        by_date = dict(rows)
        overlap = [by_date[date] / price for date, price in previous if date in by_date][-60:]
        factor = median(overlap) if len(overlap) >= 20 else None
        if factor is None or any(abs(ratio / factor - 1) > 0.0005 for ratio in overlap):
            raise ValueError(f"{ticker}: uneinheitliche Kursbasis im Datenabgleich")
        if abs(factor - 1) < 0.0005:
            factor = 1
        rows = sorted([[date, round(price * factor, 6)] for date, price in previous if date not in by_date] + rows)
    return rows, corrections


def refresh_daily(path):
    before = json.loads(path.read_text()) if path.exists() else {"series": {}}
    now = datetime.now(BERLIN)
    series = {}
    with ThreadPoolExecutor(max_workers=len(BENCHMARKS)) as pool:
        tasks = {key: pool.submit(closes, ticker, now.date(), before["series"].get(key, {}).get("rows"))
                 for key, ticker in BENCHMARKS}
        for key, ticker in BENCHMARKS:
            try:
                rows, corrections = tasks[key].result()
                prior = before["series"].get(key)
                series[key] = prior if prior and rows == prior["rows"] else {
                    "ticker": ticker, "currency": "EUR", "retrievedAt": now.isoformat(timespec="seconds"), "rows": rows, **({"price_corrections": corrections} if corrections else {}),
                }
            except Exception as exc:
                if key not in before["series"]:
                    raise
                print(f"::warning::{ticker}: Benchmark behält den letzten bestätigten Stand ({exc})")
                series[key] = before["series"][key]
    if series != before["series"]:
        write_feed(path, series)
    for key, item in series.items():
        print(key, item["rows"][0][0], item["rows"][-1][0], len(item["rows"]))


def write_feed(path, series):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        handle.write('{"version":1,"series":{\n')
        handle.write(",\n".join(json.dumps(key) + ":" + json.dumps(value, separators=(",", ":"), allow_nan=False)
                                for key, value in series.items()))
        handle.write("\n}}\n")
    Path(handle.name).replace(path)


def fetch_benchmark_quote(ticker):
    import yfinance as yf

    try:
        etf = yf.Ticker(ticker)
        history = etf.history(period="5d", interval="1d", auto_adjust=False, actions=True, timeout=12)
        meta = etf.get_history_metadata()
        now = datetime.now(BERLIN)
        if not xetra_metadata(meta, ticker):
            return None
        mark = confirmed_quote(meta, ticker, "EUR", now)
        if not mark:
            return None
        date = instant(mark["as_of"]).astimezone(BERLIN).date().isoformat()
        closes = [[index.date().isoformat(), round(float(price), 6)] for index, price in history["Close"].items()
                  if index.date().isoformat() < date and 0 < price < float("inf")]
        if any(history[key].fillna(0).ne(0).any() for key in ("Dividends", "Stock Splits", "Capital Gains") if key in history):
            return None
        return {"quote": {**mark, "date": date}, "closes": closes}
    except Exception as exc:
        print(f"::warning::{ticker}: Benchmark-Kurs nicht erreichbar ({type(exc).__name__})")
        return None


def benchmark_mark(quote, now, last_close):
    quote = quote or {}
    observed = instant(quote.get("as_of"))
    retrieved = instant(quote.get("retrieved_at"))
    price = quote.get("price")
    if (quote.get("currency") != "EUR" or not observed or not retrieved or not observed <= retrieved <= now
            or quote.get("date") != observed.astimezone(BERLIN).date().isoformat() or quote["date"] <= last_close
            or type(price) not in (int, float) or not 0 < price < float("inf")):
        return None
    return quote


def merge_benchmark_marks(staged, previous, fetched, now):
    result = {}
    for key, ticker in BENCHMARKS:
        base = staged[key]
        prior = previous.get(key) or {}
        if (prior.get("ticker"), prior.get("currency")) != (ticker, "EUR") or not prior.get("rows"):
            prior = {}
        if prior and prior["rows"][-1][0] > base["rows"][-1][0]:
            base = prior
        row = {**base}
        row.pop("intraday_quote", None)
        current = fetched.get(ticker) or {}
        confirmed = current.get("closes") or []
        existing = dict(row["rows"])
        overlap = [abs(price / existing[day] - 1) for day, price in confirmed if day in existing]
        new = [[day, price] for day, price in confirmed if day not in existing]
        compatible = all(change <= 0.00005 for change in overlap)
        if new and overlap and compatible:
            row["rows"] = sorted([*row["rows"], *new])
            row["retrievedAt"] = current["quote"]["retrieved_at"]
        last_close = row["rows"][-1][0]
        latest = current.get("quote") if compatible else None
        candidates = [mark for quote in (base.get("intraday_quote"), prior.get("intraday_quote"), latest)
                      if (mark := benchmark_mark(quote, now, last_close))]
        if candidates:
            row["intraday_quote"] = max(candidates, key=lambda mark: (instant(mark["as_of"]), instant(mark["retrieved_at"])))
        result[key] = row
    return result


def stage_feed(path, fetch):
    now = datetime.now(BERLIN)
    staged = json.loads(path.read_text(encoding="utf-8"))["series"]
    request = Request(f"{PAGES_BENCHMARKS}?intraday={int(now.timestamp())}",
                      headers={"Accept": "application/json", "Cache-Control": "no-cache"})
    try:
        with urlopen(request, timeout=15) as response:
            previous = json.load(response)["series"]
    except (OSError, ValueError, KeyError) as exc:
        print(f"::warning::Veröffentlichte Benchmarks nicht erreichbar ({type(exc).__name__})")
        if fetch:
            raise
        previous = staged
    fetched = {}
    if fetch and market_due("EUR", now):
        tickers = [ticker for _, ticker in BENCHMARKS]
        with ThreadPoolExecutor(max_workers=len(tickers)) as pool:
            fetched = {ticker: result for ticker, result in zip(tickers, pool.map(fetch_benchmark_quote, tickers)) if result}
        print(f"Xetra-Benchmarks: {len(fetched)} von {len(tickers)} aktuellen Kursen bestätigt.")
    series = merge_benchmark_marks(staged, previous, fetched, datetime.now(BERLIN))
    if series != staged:
        write_feed(path, series)
    print("true" if series != previous else "false")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DESTINATION)
    parser.add_argument("--stage", action="store_true", help="Stage the latest previously published benchmark quotes")
    parser.add_argument("--fetch", action="store_true", help="Fetch regular-session quotes when staging")
    args = parser.parse_args()
    if args.stage:
        stage_feed(args.output, args.fetch)
    else:
        refresh_daily(args.output)


if __name__ == "__main__":
    main()
