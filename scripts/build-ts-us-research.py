"""Build the US research profiles from verified SEC Company Facts and issuer disclosures."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FUND_PROFILE = "https://am.jpmorgan.com/us/en/asset-management/adv/products/jpmorgan-nasdaq-equity-premium-income-etf-jepq-46654q203"
FUND_REPORT = "https://www.sec.gov/Archives/edgar/data/1485894/000119312526385040/d153689dncsr.htm"
AVGO_RELEASE = "https://investors.broadcom.com/news-releases/news-release-details/broadcom-inc-announces-fourth-quarter-and-fiscal-year-2026"
AVGO_PRIOR_REPORT = "https://investors.broadcom.com/static-files/5868c796-2455-4855-9f02-3410b11e99e1"
GS_REPORT = "https://www.sec.gov/Archives/edgar/data/886982/000088698226000091/gs-20251231.htm"
MS_REPORT = "https://www.sec.gov/Archives/edgar/data/895421/000089542126000086/ms-20251231.htm"
AFL_SEGMENTS = "https://www.sec.gov/Archives/edgar/data/4977/000162828026011402/R12.htm"
PROFILES = {
    "JPM": ("US46625H1005", "JPMorgan Chase", "JPMorgan Chase & Co.", "New York, USA", "NYSE",
            "https://www.jpmorganchase.com/", "JPMorgan Chase betreibt das Privat- und Firmenkundengeschäft von Chase sowie Investmentbanking, Zahlungsverkehr und Vermögensverwaltung."),
    "GS": ("US38141G1040", "Goldman Sachs", "The Goldman Sachs Group, Inc.", "New York, USA", "NYSE",
           "https://www.goldmansachs.com/", "Goldman Sachs betreibt Investmentbanking und Wertpapierhandel, verwaltet Vermögen und bietet Finanzierungs- und Plattformdienste an."),
    "MS": ("US6174464486", "Morgan Stanley", "Morgan Stanley", "New York, USA", "NYSE",
           "https://www.morganstanley.com/", "Morgan Stanley bietet Kapitalmarkt- und Beratungsdienste, betreut vermögende Privatkunden und verwaltet Anlagen für institutionelle und private Kunden."),
    "AFL": ("US0010551028", "Aflac", "Aflac Incorporated", "Columbus, Georgia, USA", "NYSE",
            "https://www.aflac.com/", "Aflac verkauft Zusatzkrankenversicherungen und Lebensversicherungen vor allem in Japan und den USA. Zu den Produkten gehören Krebs- und Krankenhausversicherungen."),
    "AVGO": ("US11135F1012", "Broadcom", "Broadcom Inc.", "Palo Alto, Kalifornien, USA", "Nasdaq",
             "https://www.broadcom.com/", "Broadcom entwickelt Halbleiter für Netzwerke, Rechenzentren und vernetzte Geräte. Das Softwaregeschäft umfasst unter anderem VMware, Mainframe-Software und Sicherheitsprodukte."),
}

BANK_METRICS = {
    "bankTotalIncome": "Bankerträge nach Zinsaufwand",
    "netInterestIncome": "Zinsüberschuss",
    "noninterestIncome": "Zinsunabhängige Erträge",
    "operatingExpenses": "Zinsunabhängiger Aufwand",
    "customerDeposits": "Kundeneinlagen",
    "netIncomeAttributable": "Gewinn der Stammaktionäre",
    "riskWeightedAssets": "Risikogewichtete Aktiva",
}
INSURER_METRICS = {
    "earnedPremiums": "Verdiente Nettoprämien",
    "investmentIncome": "Nettoanlageerträge",
    "insuranceBenefitsAndExpenses": "Versicherungsleistungen und Aufwendungen",
}
MAIN_CIK = {"JPM": 19617, "GS": 886982, "MS": 895421, "AFL": 4977, "AVGO": 1730168}


def breakdown(years, segments):
    return [{"name": name, "values": {str(year): values[i] * 1_000_000 for i, year in enumerate(years)}}
            for name, values in segments.items()]


def reported_report(api, document, ticker, as_of, split_data, earnings):
    bank = ticker in ("JPM", "GS", "MS")
    regulated = bank or ticker == "AFL"
    flows = api["FLOWS"].copy()
    balances = api["BALANCE"].copy()
    required = None
    if regulated:
        required = {"revenue", "netIncome", "totalAssets", "equity"}
    if bank:
        flows.update(
            revenue=("RevenuesNetOfInterestExpense",),
            netInterestIncome=("InterestIncomeExpenseNet",),
            noninterestIncome=("NoninterestIncome",),
            operatingExpenses=("NoninterestExpense",),
            netIncomeAttributable=("NetIncomeLossAvailableToCommonStockholdersBasic",),
        )
        balances.update(customerDeposits=("Deposits",), riskWeightedAssets=("RiskWeightedAssets",))
    elif ticker == "AFL":
        flows.update(
            revenue=("Revenues",),
            earnedPremiums=("PremiumsEarnedNet",),
            investmentIncome=("NetInvestmentIncome",),
            insuranceBenefitsAndExpenses=("BenefitsLossesAndExpenses",),
        )

    report = api["report"](
        document, ticker, as_of, split_data.get(ticker, []), earnings.get(ticker, {}), required,
        flows=flows, balances=balances, corporate_ratios=not regulated,
    )
    isin, name, legal, headquarters, exchange, website, description = PROFILES[ticker]
    report["isin"] = isin
    report["profile"] = {
        "name": name, "legalName": legal, "description": description, "headquarters": headquarters,
        "exchange": exchange, "fiscalYearEnd": "Sonntag am nächsten zum 31. Oktober" if ticker == "AVGO" else "31. Dezember",
        "website": website,
    }
    latest_quarter = report["quarters"][-1]
    report["sources"].insert(1, {"label": "SEC EDGAR · Letzter Quartalszeitraum", "url": latest_quarter["sourceUrl"]})
    if regulated:
        report.pop("freeCashFlowBasis")
        for key in ("freeCashFlow", "fScore"):
            report["methods"].pop(key)
    if bank:
        report["industryMetrics"] = {key: {"label": label, "unit": "money"} for key, label in BANK_METRICS.items()}
        for row in [*report["annual"], *report["quarters"]]:
            if "revenue" in row:
                row["bankTotalIncome"] = row.pop("revenue")
        if ticker == "JPM":
            report["revenueSourceLabel"] = "Ertragsquellen"
            report["breakdownBase"] = "bankTotalIncome"
            report["breakdownLabel"] = "Bankerträge nach Zinsaufwand"
            report["revenueSources"] = [
                {"name": BANK_METRICS[key], "values": {str(row["year"]): row[key] for row in report["annual"] if key in row}}
                for key in ("netInterestIncome", "noninterestIncome")
            ]
            report["methods"]["revenueSources"] = "Konsolidierte Bankerträge nach Zinsaufwand gemäß US-GAAP."
        if ticker in ("GS", "MS"):
            if ticker == "GS":
                names = {
                    "Global Banking & Markets": (29_994, 35_067, 41_453),
                    "Asset & Wealth Management": (14_202, 16_316, 16_679),
                    "Platform Solutions": (2_058, 2_129, 151),
                }
                report["sources"].append({"label": "SEC EDGAR · Segmentdaten", "url": GS_REPORT})
                report["breakdownBase"] = "bankTotalIncome"
                report["methods"]["segments"] = "Nettoerträge der Geschäftssegmente gemäß der Gliederung im Geschäftsbericht 2025."
                report["geography"] = breakdown((2023, 2024, 2025), {
                    "Amerika": (29_335, 34_448, 36_548),
                    "Europa, Nahost und Afrika": (11_744, 12_250, 14_155),
                    "Asien": (5_175, 6_814, 7_580),
                })
                report["methods"]["geography"] = "Regionale Zuordnung nach Geschäftsbereich und Aktivität gemäß dem Geschäftsbericht 2025."
            else:
                names = {
                    "Institutional Securities": (23_060, 28_080, 33_080),
                    "Wealth Management": (26_268, 28_420, 31_754),
                    "Investment Management": (5_370, 5_861, 6_525),
                }
                report["sources"].append({"label": "SEC EDGAR · Segmentdaten", "url": MS_REPORT})
                report["methods"]["segments"] = "Summe der drei veröffentlichten Segmenterträge vor konzerninternen Eliminierungen."
                report["breakdownBase"] = "segmentRevenueBeforeEliminations"
                for row in report["annual"]:
                    if 2023 <= row["year"] <= 2025:
                        row["segmentRevenueBeforeEliminations"] = sum(values[row["year"]-2023]
                                                                       for values in names.values()) * 1_000_000
                report["geographyBase"] = "bankTotalIncome"
                report["geography"] = breakdown((2023, 2024, 2025), {
                    "Amerika": (41_651, 46_929, 52_897),
                    "Europa, Nahost und Afrika": (6_058, 7_197, 8_328),
                    "Asien": (6_434, 7_635, 9_420),
                })
                report["methods"]["geography"] = "Konsolidierte Nettoerträge nach Region gemäß dem Geschäftsbericht 2025."
            report["segments"] = breakdown((2023, 2024, 2025), names)
            report["breakdownLabel"] = "Nettoerträge nach Segment"
    elif ticker == "AFL":
        for field in ("annual", "quarters"):
            report[field] = [row for row in report[field] if row["year"] >= 2023]
        report["industryMetrics"] = {key: {"label": label, "unit": "money"} for key, label in INSURER_METRICS.items()}
        report["segments"] = breakdown((2023, 2024, 2025), {
            "Aflac Japan": (10_664, 9_659, 9_357),
            "Aflac U.S.": (6_623, 6_739, 6_903),
            "Zentrale und Sonstiges": (460, 1_007, 1_277),
        })
        report["breakdownLabel"] = "Bereinigte Erträge nach Segment"
        report["breakdownBase"] = "adjustedSegmentRevenue"
        report["methods"]["segments"] = "Bereinigte Segmenterträge nach der Definition von Aflac, einschließlich Zentrale. Die Konzern-GuV zeigt US-GAAP-Erträge."
        for row in report["annual"]:
            adjusted = {2023: 17_747, 2024: 17_405, 2025: 17_537}.get(row["year"])
            if adjusted:
                row["adjustedSegmentRevenue"] = adjusted * 1_000_000
        report["sources"].append({"label": "SEC EDGAR · Segmentdaten", "url": AFL_SEGMENTS})
    else:
        report["segments"] = breakdown((2023, 2024, 2025, 2026), {
            "Halbleiterlösungen": (28_182, 30_096, 36_858, 74_897),
            "Infrastruktursoftware": (7_637, 21_478, 27_029, 31_634),
        })
        report["geography"] = breakdown((2023, 2024, 2025, 2026), {
            "USA": (6_975, 12_887, 16_506, 18_449),
            "China inkl. Hongkong": (11_533, 10_483, 11_155, 14_470),
            "Singapur": (4_479, 9_559, 10_796, 21_895),
            "Übrige Länder inkl. Taiwan": (12_832, 18_645, 18_979 + 6_451, 25_924 + 25_793),
        })
        report["methods"]["geography"] = "Umsatz nach Lieferort, wie im Geschäftsbericht ausgewiesen. Taiwan ist für den Zeitvergleich den übrigen Ländern zugeordnet."
        report["sources"].append({"label": "Broadcom · FY2026-Ergebnisse und Segmentdaten", "url": AVGO_RELEASE})
        report["sources"].append({"label": "Broadcom · FY2025-Geschäftsbericht", "url": AVGO_PRIOR_REPORT})
    return report


def jepq():
    return {
        "ticker": "JEPQ", "isin": "US46654Q2030", "currency": "USD",
        "profile": {
            "name": "JPMorgan Nasdaq Equity Premium Income ETF",
            "description": "Der aktiv verwaltete US-ETF hält vorwiegend US-Großunternehmen und erzielt zusätzliche Erträge aus einem Optionsengagement, unter anderem über Equity-Linked Notes. Er strebt monatliche Ausschüttungen an.",
            "manager": "J.P. Morgan Investment Management Inc.", "founded": "2022",
            "exchange": "Nasdaq", "website": FUND_PROFILE,
        },
        "fund": {
            "asOf": "2026-10-30", "netAssets": 42_490_000_000, "nav": 57.56, "ter": 0.35,
            "incomeTreatment": "Ausschüttend, monatlich angestrebt",
            "replication": "Aktiv, Aktien und Optionsengagement",
        },
        "sources": [
            {"label": "J.P. Morgan Asset Management · Fondsprofil", "url": FUND_PROFILE},
            {"label": "SEC EDGAR · Annual Shareholder Report", "url": FUND_REPORT},
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("companyfacts", type=Path)
    parser.add_argument("--as-of", default=date.today().isoformat())
    parser.add_argument("--output", type=Path, default=ROOT / "client/deep-research-ts-us.json")
    args = parser.parse_args()
    date.fromisoformat(args.as_of)
    api = runpy.run_path(str(ROOT / "scripts/build-hp-filings.py"))
    market = json.loads((ROOT / "purchase-timing/growth-market.json").read_text())
    splits = {item["ticker"]: item.get("splits", []) for item in market}
    earnings = json.loads((ROOT / "purchase-timing/growth-earnings.json").read_text())
    reports = {}
    for ticker, cik in MAIN_CIK.items():
        document = json.loads((args.companyfacts / f"{ticker}.json").read_text())
        if document["cik"] != cik:
            raise ValueError(f"{ticker}: unexpected issuer CIK")
        reports[ticker] = reported_report(api, document, ticker, args.as_of, splits, earnings)
    reports["JEPQ"] = jepq()
    args.output.write_text(json.dumps(reports, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
