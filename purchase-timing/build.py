"""Build the offline AMD timing prototype from local source snapshots."""
import argparse
import json
from datetime import date
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
MINIMUM_KGV_SESSIONS = 252


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def script_json(element_id, value):
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return f'<script id="{element_id}" type="application/json">{payload.replace("<", chr(92) + "u003c")}</script>'


def years_earlier(iso_date, years):
    day = date.fromisoformat(iso_date)
    try:
        return day.replace(year=day.year - years).isoformat()
    except ValueError:
        return day.replace(year=day.year - years, day=28).isoformat()


def build_market(market, results, sentiment):
    observations = []
    eps_index = 0
    history_start = 0
    points = []
    earnings = sorted(results, key=lambda row: row["releaseDate"])
    sentiment_by_date = {row[0]: row[1:] for row in sentiment["rows"]}
    assert len(sentiment_by_date) == len(sentiment["rows"])
    assert all(0 <= score <= 100 for score, _ in sentiment_by_date.values())
    assert all(left["date"] < right["date"] for left, right in zip(market["rows"], market["rows"][1:]))
    for row in market["rows"]:
        day = row["date"]
        # Date-only purchases conservatively use earnings released on earlier calendar days.
        while eps_index < len(earnings) and earnings[eps_index]["releaseDate"] < day:
            eps_index += 1
        releases = earnings[max(0, eps_index - 4):eps_index]
        eps = round(sum(report["epsUSD"] for report in releases), 10) if len(releases) == 4 else None
        threshold = years_earlier(day, 5)
        while history_start < len(observations) and observations[history_start][0] < threshold:
            history_start += 1
        history = observations[history_start:]
        multiple = median(point[1] for point in history) if len(history) >= MINIMUM_KGV_SESSIONS else None
        if eps is not None and eps > 0:
            observations.append((day, row["closeUsd"] / eps))
        fear, mood = sentiment_by_date.get(day, (None, None))
        points.append({
            "date": day, "close": row["closeEur"], "usd": row["closeUsd"],
            "fx": row["fxUsdPerEur"], "fxDate": row["fxDate"], "eps": eps,
            "knownThrough": releases[-1]["releaseDate"] if releases else None,
            "reference": round(multiple, 8) if multiple is not None else None,
            "referenceStart": history[0][0] if multiple is not None else None,
            "referenceCount": len(history),
            "fair": round(eps * multiple / row["fxUsdPerEur"], 6)
            if eps is not None and eps > 0 and multiple is not None else None,
            "fear": round(fear, 6) if fear is not None else None, "mood": mood,
            "amdRecord": row["amdAtClosingHigh"], "marketRecord": row["sp500AtClosingHigh"],
        })
    return {
        "ticker": "AMD", "from": points[0]["date"], "through": points[-1]["date"],
        "fearThrough": sentiment["through"], "recordFrom": market["lookbackStart"],
        "marketRecordFrom": market["benchmarkStart"], "marketRecordThrough": market["benchmarkEnd"],
        "sources": [
            ["Nasdaq · AMD-Schlusskurse", "https://www.nasdaq.com/market-activity/stocks/amd/historical"],
            ["EZB · USD je Euro", "https://data.ecb.europa.eu/data/datasets/EXR/EXR.D.USD.EUR.SP00.A"],
            ["AMD Investor Relations · Quartalsergebnisse", "https://ir.amd.com/financial-information/financial-results"],
            ["CNN · tägliche Fear-&-Greed-Werte", sentiment["primaryUrl"]],
            ["FRED · S&P-500-Schlusskurse (S&P Dow Jones Indices)", market["benchmarkSource"]],
        ],
        "earnings": earnings,
        "rows": points,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("market", "eps", "sentiment", "output"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--trades", type=Path, help="Local pasted AMD trade text, omitted for an empty prototype")
    parser.add_argument("--market-output", type=Path, help="Public market snapshot for the Outlook popup, without trades")
    args = parser.parse_args()
    model = build_market(read_json(args.market), read_json(args.eps), read_json(args.sentiment))
    if args.market_output:
        args.market_output.write_text(
            json.dumps(model, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n",
            encoding="utf-8",
        )
    template = (ROOT / "purchase-timing/index.html").read_text(encoding="utf-8")
    bundle = {
        "APPEARANCE": "<style>" + (ROOT / "client/appearance.css").read_text(encoding="utf-8") + "</style>"
                      + "<script>" + (ROOT / "client/appearance.js").read_text(encoding="utf-8") + "</script>",
        "MARKET_DATA": script_json("market-data", model),
        "BUY_DATA": script_json("buy-data", args.trades.read_text(encoding="utf-8") if args.trades else ""),
        "CHART_JS": "<script>" + (ROOT / "vendor/chart.umd.min.js").read_text(encoding="utf-8") + "</script>",
        "TIMING_JS": "<script>" + (ROOT / "client/purchase-trades.js").read_text(encoding="utf-8") + "</script>"
                     + "<script>" + (ROOT / "purchase-timing/history.js").read_text(encoding="utf-8") + "</script>",
        "DATE_JS": "<script>" + (ROOT / "client/inline-date-picker.js").read_text(encoding="utf-8") + "</script>",
    }
    for key, content in bundle.items():
        template = template.replace(f"<!-- {key} -->", content)
    args.output.write_text(template, encoding="utf-8")
    print(f"{len(model['rows'])} market sessions, {model['from']} through {model['through']}")


if __name__ == "__main__":
    main()
