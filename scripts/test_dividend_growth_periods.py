"""Check independent cash and yield CAGRs with fully synthetic prices."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import update_data as m


STAMP = "2026-11-28T09:00:00+01:00"
INFO = dict(currency="EUR", exchangeTimezoneName="Europe/Berlin")
TICKER = "TEST.DE"


def history(start="2004-10-29", end="2026-11-27"):
    dates = pd.bdate_range(start, end, tz="Europe/Berlin")
    closes = [40 * 1.04 ** (day.year - 2010) for day in dates]
    frame = pd.DataFrame(dict(Close=closes, Dividends=0.0, Capital_Gains=0.0), index=dates)
    frame["Adj Close"] = 200.0
    frame = frame.rename(columns={"Capital_Gains": "Capital Gains"})
    for year in range(dates[0].year + 1, dates[-1].year + 1):
        payout = pd.bdate_range(f"{year}-09-01", periods=1, tz="Europe/Berlin")[0]
        frame.loc[payout, "Dividends"] = 2 * 1.08 ** (year - 2010)
    return frame


class DividendGrowthPeriodsTests(unittest.TestCase):
    def test_cash_and_yield_use_distinct_annualized_rates_and_last_prior_close(self):
        result = m.calculate_dividend_growth(history(), TICKER, INFO, STAMP)
        periods = result["growth_periods"]
        for key, years in (("5y", 5), ("10y", 10), ("all", 21)):
            self.assertEqual(periods[key]["years"], years)
            self.assertAlmostEqual(periods[key]["rate_pct"], 8, places=6)
            self.assertAlmostEqual(periods[key]["yield_growth_pct"], (1.08 / 1.04 - 1) * 100, places=6)
        self.assertEqual(periods["5y"]["start"], "2021-11-27")
        self.assertEqual(periods["5y"]["start_close_date"], "2021-11-26")
        self.assertAlmostEqual(periods["5y"]["start_close"], 40 * 1.04 ** 11)
        self.assertEqual(m.valid_dividend_growth(result, TICKER, "EUR"), result)

    def test_short_history_does_not_masquerade_as_longer_lookbacks(self):
        result = m.calculate_dividend_growth(history(start="2022-10-31"), TICKER, INFO, STAMP)
        self.assertEqual(result["status"], "short_history")
        self.assertEqual(set(result["growth_periods"]), {"all"})
        self.assertEqual(result["growth_periods"]["all"]["years"], 3)

    def test_negatives_and_reported_special_cash_are_retained(self):
        frame = history()
        frame.loc["2021-11-15", "Capital Gains"] = 8.0
        five = m.calculate_dividend_growth(frame, TICKER, INFO, STAMP)["growth_periods"]["5y"]
        self.assertAlmostEqual(five["start_annual_dividend"], 2 * 1.08 ** 11 + 8, places=8)
        self.assertLess(five["rate_pct"], 0)
        self.assertLess(five["yield_growth_pct"], 0)

    def test_gapped_close_does_not_invalidate_cash_rate_or_other_periods(self):
        frame = history()
        frame.loc["2021-11-16":"2021-11-27", "Close"] = float("nan")
        periods = m.calculate_dividend_growth(frame, TICKER, INFO, STAMP)["growth_periods"]
        self.assertIn("rate_pct", periods["5y"])
        self.assertNotIn("yield_growth_pct", periods["5y"])
        self.assertIn("yield_growth_pct", periods["10y"])

    def test_noncomparable_old_provider_amounts_are_excluded_from_all_time(self):
        result = m.calculate_dividend_growth(history(), "CS.PA", INFO, STAMP)
        self.assertEqual(result["growth_periods"]["all"]["start"], "2010-11-27")
        self.assertEqual(result["primary_source_url"], "https://www.axa.com/en/investor/dividends")

    def test_optional_records_cannot_invalidate_legacy_cash_result(self):
        result = m.calculate_dividend_growth(history(), TICKER, INFO, STAMP)
        corrupted = deepcopy(result)
        corrupted["growth_periods"]["5y"]["start_close_date"] = "2021-11-29"
        corrupted["growth_periods"]["10y"]["rate_pct"] = 999
        accepted = m.valid_dividend_growth(corrupted, TICKER, "EUR")
        self.assertEqual(accepted["rate_pct"], result["rate_pct"])
        self.assertIn("rate_pct", accepted["growth_periods"]["5y"])
        self.assertNotIn("yield_growth_pct", accepted["growth_periods"]["5y"])
        self.assertNotIn("10y", accepted["growth_periods"])
        self.assertEqual(accepted["growth_periods"]["all"], result["growth_periods"]["all"])

    def test_a_confirmed_nonpayer_does_not_receive_historical_growth(self):
        frame = history()
        frame["Dividends"] = 0.0
        result = m.calculate_dividend_growth(frame, "AMZN", INFO, STAMP)
        self.assertEqual(result["status"], "no_dividend")
        self.assertNotIn("growth_periods", result)


if __name__ == "__main__":
    unittest.main()
