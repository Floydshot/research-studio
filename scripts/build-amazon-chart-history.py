"""Build Amazon's historical chart archive from a downloaded SEC Company Facts file."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEC = "https://www.sec.gov/Archives/edgar/data/1018724/"
COMPANY_FACTS = "https://data.sec.gov/api/xbrl/companyfacts/CIK0001018724.json"
SPLIT_DATE = "2022-06-06"
SPLIT_URL = SEC + "000110465922065872/tm2215904d1_8k.htm"
EPS_2012_Q4_URL = SEC + "000119312513028520/d445434d10k.htm"
QUARTERS = (("01-01", "03-31"), ("04-01", "06-30"), ("07-01", "09-30"), ("10-01", "12-31"))
CORE = ("revenue", "operatingIncome", "netIncome")
EARLY_FIELDS = (*CORE, "grossProfit")

# Consolidated figures in the filings' published units. The 1999 amendment
# includes the pooling-of-interests restatement of the earlier financial data.
EARLY_REPORTS = (
    ("1999 10-K/A", "000089102000001638/v65477e10-ka.txt", 1_000, {
        1995: (511, -304, -303, 102), 1996: (15_746, -6_443, -6_246, 3_459),
        1997: (147_787, -32_595, -31_020, 28_818), 1998: (609_819, -109_055, -124_546, 133_664),
        1999: (1_639_839, -605_755, -719_968, 290_645),
    }),
    ("2001 10-K", "000103221002000059/d10k405.htm", 1_000, {
        2000: (2_761_983, -863_880, -1_411_273, 655_777), 2001: (3_122_433, -412_257, -567_277, 798_558),
    }),
    ("2004 10-K", "000119312505047032/d10k.htm", 1_000, {
        2002: (3_932_936, 64_124, -149_132, 992_618), 2003: (5_263_699, 270_595, 35_282, 1_257_168),
        2004: (6_921_124, 440_425, 588_451, 1_601_997),
    }),
    ("2007 10-K", "000119312508024707/d10k.htm", 1_000_000, {
        2005: (8_490, 432, 359, 2_039), 2006: (10_711, 389, 190, 2_456),
    }),
)


def build_archive(company, current, as_of):
    if company.get("cik") != 1018724:
        raise ValueError("The Company Facts file must be Amazon CIK 1018724")
    helpers = runpy.run_path(str(ROOT / "scripts/build-hp-filings.py"))
    index = helpers["fact_index"](company["facts"]["us-gaap"], as_of)
    flows = helpers["FLOWS"]
    balances = helpers["BALANCE"]
    flow_keys = (*CORE, "costOfRevenue", "grossProfit", "incomeBeforeTax", "taxProvision",
                 "depreciationAndAmortization", "operatingCashFlow", "capitalExpenditures",
                 "investingCashFlow", "financingCashFlow", "financeLeasePrincipal", "repurchases")
    balance_keys = ("cashAndEquivalents", "currentAssets", "currentLiabilities",
                    "totalAssets", "longTermDebt", "equity")
    sources = {}

    def facts(tag, start, end, unit="USD"):
        return [
            row for row in index.get((tag, unit, start, end), ())
            if isinstance(row["val"], (int, float))
        ]

    def filing_reference(fact):
        url = helpers["filing_url"](company["cik"], fact["accn"])
        sources[url] = f'SEC EDGAR · {fact["form"]} · {fact["filed"]}'
        return url

    def extract(tags, start, end, fiscal_start=None, preceding_end=None):
        # Pick the earliest admissible reported occurrence for a period. Tag
        # order breaks ties between equivalent consolidated/legacy concepts.
        candidates = [
            (row["filed"], rank, row["accn"], tag, row)
            for rank, tag in enumerate(tags)
            for row in facts(tag, start, end)
        ]
        # Cross-check reported Q4 values against the cumulative inputs. Some
        # older 10-K tags use the current year for comparative results (FY2012).
        if preceding_end is not None and (not candidates or end.endswith("-12-31")):
            for tag in tags:
                ending = facts(tag, fiscal_start, end)
                beginning = facts(tag, fiscal_start, preceding_end)
                if ending and beginning:
                    newest = min(ending, key=lambda row: (row["filed"], row["accn"]))
                    earlier = min(beginning, key=lambda row: (row["filed"], row["accn"]))
                    difference = newest["val"] - earlier["val"]
                    close_matches = [match for match in candidates if abs(match[-1]["val"] - difference) <= 1_000_000]
                    if close_matches:
                        candidates = close_matches
                        break
                    return difference, {
                        "basis": "cumulative-difference", "tag": tag,
                        "urls": [filing_reference(newest), filing_reference(earlier)],
                    }
        if candidates:
            _, _, _, tag, row = min(candidates, key=lambda match: match[:3])
            return row["val"], {"basis": "reported", "tag": tag, "urls": [filing_reference(row)]}
        return None

    def financial_row(start, end, fiscal_start=None, preceding_end=None):
        row = {"periodEnd": end}
        provenance = {}
        for field in flow_keys:
            result = extract(flows[field], start, end, fiscal_start, preceding_end)
            if result is not None:
                row[field], provenance[field] = result
        for field in balance_keys:
            result = extract(balances[field], None, end)
            if result is not None:
                row[field], provenance[field] = result
        if provenance:
            row["provenance"] = provenance
        return row

    annual = []
    for label, path, scale, rows in EARLY_REPORTS:
        url = SEC + path
        sources[url] = f"Amazon · SEC EDGAR · {label}"
        for year, values in rows.items():
            annual.append({
                "year": year, "periodEnd": f"{year}-12-31",
                **{field: value * scale for field, value in zip(EARLY_FIELDS, values)},
                "provenance": {field: {"basis": "reported", "urls": [url]} for field in EARLY_FIELDS},
            })

    for year in range(2007, min(row["year"] for row in current["annual"])):
        start, end = f"{year}-01-01", f"{year}-12-31"
        row = financial_row(start, end)
        if not all(field in row for field in CORE):
            raise ValueError(f"{year} is missing one or more consolidated headline figures")
        eps = facts("EarningsPerShareDiluted", start, end, "USD/shares")
        if eps:
            filing = min(eps, key=lambda fact: (fact["filed"], fact["accn"]))
            split = filing["filed"] < SPLIT_DATE
            row["dilutedEps"] = round(filing["val"] / 20, 8) if split else filing["val"]
            row["provenance"]["dilutedEps"] = {
                "basis": "split-adjusted" if split else "reported",
                "tag": "EarningsPerShareDiluted",
                "urls": [filing_reference(filing), SPLIT_URL] if split else [filing_reference(filing)],
            }
        annual.append({"year": year, **row})

    quarters = []
    first_current = min(row["periodEnd"] for row in current["quarters"])
    for year in range(2007, int(first_current[:4]) + 1):
        for index_, (start, end) in enumerate(QUARTERS):
            period_end = f"{year}-{end}"
            if period_end >= first_current:
                break
            preceding = f"{year}-{QUARTERS[index_ - 1][1]}" if index_ else None
            row = financial_row(f"{year}-{start}", period_end, f"{year}-01-01", preceding)
            if period_end == "2012-12-31":
                # Note 13 reports 2012 Q4 EPS as $0.21. The earlier tagged
                # observation of $0.38 belongs to 2011 Q4 in the same filing.
                sources[EPS_2012_Q4_URL] = "Amazon · SEC EDGAR · FY2012 10-K, Note 13"
                row["dilutedEps"] = round(0.21 / 20, 8)
                row["provenance"]["dilutedEps"] = {
                    "basis": "split-adjusted", "urls": [EPS_2012_Q4_URL, SPLIT_URL]
                }
            if any(field in row for field in CORE):
                quarters.append({"period": f"Q{index_ + 1} {year}", **row})

    sources[SPLIT_URL] = "Amazon · SEC EDGAR · 20:1 Aktiensplit 2022"
    return {
        "version": 1, "ticker": "AMZN", "isin": "US0231351067", "currency": "USD",
        "annual": annual, "quarters": quarters,
        "sources": [
            {"label": "SEC EDGAR · Company Facts", "url": COMPANY_FACTS},
            *({"label": label, "url": url} for url, label in sources.items()),
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("companyfacts", type=Path)
    parser.add_argument("--as-of", default=date.today().isoformat())
    parser.add_argument("--output", type=Path, default=ROOT / "client/deep-research-amazon-history.json")
    args = parser.parse_args()
    date.fromisoformat(args.as_of)
    company = json.loads(args.companyfacts.read_text())
    current = json.loads((ROOT / "client/deep-research-amazon.json").read_text())
    result = build_archive(company, current, args.as_of)
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
