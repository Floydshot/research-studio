"""Publish public Xetra EUR closes for the Performance benchmarks."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
from pathlib import Path
from statistics import median
import sys
import tempfile
from zoneinfo import ZoneInfo

import yfinance as yf

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from history_corrections import repair_verified_xetra_close


BENCHMARKS = (
    ("world", "EUNL.DE"),
    ("sp500", "SXR8.DE"),
    ("nasdaq", "SXRV.DE"),
)
DESTINATION = Path(__file__).resolve().parents[1] / "purchase-timing" / "benchmarks.json"
BERLIN = ZoneInfo("Europe/Berlin")


def closes(ticker, today, previous):
    etf = yf.Ticker(ticker)
    history = etf.history(period="10y", interval="1d", auto_adjust=False, actions=True, keepna=True, timeout=16)
    metadata = etf.get_history_metadata()
    if [metadata.get(k) for k in ("symbol", "currency", "exchangeName")] != [ticker, "EUR", "GER"]:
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
        # Retain earlier sessions as the Yahoo window rolls forward. Rebase
        # only when current and prior closes share a consistent split factor.
        by_date = dict(rows)
        overlap = [by_date[date] / price for date, price in previous if date in by_date][-60:]
        factor = median(overlap) if len(overlap) >= 20 else None
        if factor is None or any(abs(ratio / factor - 1) > 0.0005 for ratio in overlap):
            raise ValueError(f"{ticker}: uneinheitliche Kursbasis im Datenabgleich")
        if abs(factor - 1) < 0.0005:
            factor = 1
        rows = [[date, round(price * factor, 6)] for date, price in previous if date < rows[0][0]] + rows
    return rows, corrections


def main():
    before = json.loads(DESTINATION.read_text()) if DESTINATION.exists() else {"series": {}}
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
    result = {"version": 1, "series": series}
    if result != before:
        with tempfile.NamedTemporaryFile(mode="w", dir=DESTINATION.parent, delete=False) as handle:
            handle.write('{"version":1,"series":{\n')
            handle.write(",\n".join(json.dumps(key) + ":" + json.dumps(value, separators=(",", ":"))
                                    for key, value in series.items()))
            handle.write("\n}}\n")
        Path(handle.name).replace(DESTINATION)
    for key, item in series.items():
        print(key, item["rows"][0][0], item["rows"][-1][0], len(item["rows"]))


if __name__ == "__main__":
    main()
