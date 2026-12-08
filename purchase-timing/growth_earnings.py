"""Generate split-adjusted quarterly EPS as first filed in public SEC reports."""

import argparse
import json
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ISSUER_RELEASES = {
    "NVDA": {
        "2026-10-25": (
            "2026-11-17",
            2.70,
            "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/",
        ),
    },
}
ISSUER_RELEASES = {
    "NVDA": {
        "2026-10-25": (
            "2026-11-17",
            2.70,
            "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/",
        ),
    },
}


def session_length(fact):
    return (date.fromisoformat(fact["end"]) - date.fromisoformat(fact["start"])).days


def first_filed_eps(company, market):
    facts = company["facts"]["us-gaap"]["EarningsPerShareDiluted"]["units"]["USD/shares"]
    periods = {}
    for fact in sorted(facts, key=lambda report: report["filed"]):
        if (
            "start" not in fact
            or fact["form"] not in {"10-K", "10-Q", "10-K/A", "10-Q/A"}
            or fact["filed"] <= fact["end"]
            or (date.fromisoformat(fact["filed"]) - date.fromisoformat(fact["end"])).days > 145
        ):
            continue
        factor = 1
        for split in market.get("splits", []):
            if split["date"] > fact["filed"]:
                factor *= split["factor"]
        key = fact["start"], fact["end"]
        periods.setdefault(key, (fact["filed"], fact["val"] / factor, fact["accn"]))

    by_end = {}
    for (start, end), (filed, eps, accession) in periods.items():
        days = session_length({"start": start, "end": end})
        if 75 <= days <= 105:
            candidate = [end, filed, eps, accession, "quarter"]
        elif 350 <= days <= 385:
            ytd = [
                (stop, report)
                for (begin, stop), report in periods.items()
                if begin == start and 75 <= session_length({"start": stop, "end": end}) <= 105
                and report[0] <= filed
            ]
            if len(ytd) != 1:
                continue
            candidate = [end, filed, eps - ytd[0][1][1], accession, "fy-minus-9m"]
        else:
            continue
        prior = by_end.get(end)
        if prior is None or (filed, candidate[-1] != "quarter") < (prior[1], prior[-1] != "quarter"):
            by_end[end] = candidate
    return sorted(by_end.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("companyfacts", type=Path, help="Directory with SEC Company Facts JSON files named by ticker")
    parser.add_argument("--output", type=Path, default=ROOT / "growth-earnings.json")
    args = parser.parse_args()
    markets = json.loads((ROOT / "growth-market.json").read_text())
    output = {}
    for market in markets:
        ticker = market["ticker"]
        path = args.companyfacts / f"{ticker}.json"
        if not path.exists():
            continue
        company = json.loads(path.read_text())
        quarters = {row[0]: row for row in first_filed_eps(company, market)}
        releases = ISSUER_RELEASES.get(ticker, {})
        for end, (released, eps, source) in releases.items():
            if end not in quarters or released < quarters[end][1]:
                quarters[end] = [end, released, eps, source, "issuer"]
        output[ticker] = {
            "source": f"https://data.sec.gov/api/xbrl/companyfacts/CIK{company['cik']:010d}.json",
            "releases": [source for _, _, source in releases.values()],
            "quarters": sorted(quarters.values()),
        }
        print(ticker, len(output[ticker]["quarters"]), output[ticker]["quarters"][-1][:3])
    args.output.write_text(json.dumps(output, separators=(",", ":"), allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
