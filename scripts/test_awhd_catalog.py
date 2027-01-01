import copy
from datetime import date
import unittest

import pandas as pd

import history_corrections as corrections
import update_data as market
from reserve_income_etfs import AWHD_ISIN, AWHD_LISTED, AWHD_TICKER, AWHD_XETRA_LISTING


STAMP = "2027-01-01T11:00:00+00:00"
FINISHED = "2027-01-01T11:05:00+00:00"
QUOTED = "2026-12-30T13:05:51+00:00"
METADATA = dict(symbol=AWHD_TICKER, currency="EUR", exchangeName="GER", fullExchangeName="XETRA",
                instrumentType="ETF", exchangeTimezoneName="Europe/Berlin", dataGranularity="1d")


def seed():
    return next(row for row in market.build_seed_data()["security_universe"]["stocks"] if row["ticker"] == AWHD_TICKER)


def history():
    days = pd.to_datetime(["2026-06-29", AWHD_LISTED, "2026-12-08", "2026-12-15", "2026-12-16",
                          "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-29", "2026-12-30"]).tz_localize("Europe/Berlin")
    closes = [4.9506, 4.344, 4.79, 4.807, 4.7865, 4.842, float("nan"), 4.924, 5.04, 5.112]
    return pd.DataFrame(dict(Open=closes, High=closes, Low=closes, Close=closes,
                             Dividends=[0, 0, .05518, 0, 0, 0, 0, 0, 0, 0], Capital_Gains=0, Stock_Splits=0,
                             Volume=[0, 0, 12000, 115464, 19370, 25524, 0, 59338, 10100, 20023]),
                        index=days).rename(columns={"Capital_Gains": "Capital Gains", "Stock_Splits": "Stock Splits"})


class AwHdAdmissionTest(unittest.TestCase):
    def test_only_the_confirmed_venue_close_and_prelisting_marker_are_changed(self):
        frame = history()
        fixed, records = corrections.repair_verified_xetra_close(
            frame, AWHD_TICKER, history_metadata=METADATA, retrieved_at=STAMP)
        self.assertEqual(fixed.index[0].date().isoformat(), AWHD_LISTED)
        self.assertTrue(pd.isna(frame.loc["2026-12-18", "Close"]))
        self.assertEqual(fixed.loc["2026-12-18", "Close"], 4.917)
        self.assertEqual(fixed.loc["2026-12-18", "Volume"], 0)
        self.assertEqual([row["verification"] for row in records], ["official_xetra_listing_date", "official_xetra_close"])
        self.assertEqual(records[0]["source_url"], AWHD_XETRA_LISTING)
        self.assertTrue(records[1]["source_url"].endswith("currency=EUR&mic=XETR"))
        self.assertEqual(records[1]["evidence_retrieved_on"], "2027-01-01")
        wrong = dict(METADATA, fullExchangeName="Milan")
        result, rejected = corrections.repair_verified_xetra_close(
            frame, AWHD_TICKER, history_metadata=wrong, retrieved_at=STAMP)
        self.assertIs(result, frame)
        self.assertEqual(rejected, [])

    def test_valid_prices_and_unknown_actions_are_never_overwritten(self):
        for field, value in (("Close", 4.923), ("Dividends", .06)):
            with self.subTest(field=field):
                frame = history()
                frame.loc["2026-12-18", field] = value
                fixed, records = corrections.repair_verified_xetra_close(
                    frame, AWHD_TICKER, history_metadata=METADATA, retrieved_at=STAMP)
                self.assertEqual(fixed.loc["2026-12-18", field], value)
                self.assertEqual([row["verification"] for row in records], ["official_xetra_listing_date"])

    def test_only_proven_age_limits_complete_the_batch(self):
        item = seed()
        self.assertEqual(item["isin"], AWHD_ISIN)
        self.assertFalse(item["active_in_portfolios"])
        self.assertFalse(any(row.get("isin") == AWHD_ISIN or row["ticker"] == AWHD_TICKER
                             for portfolio in market.build_seed_data()["portfolios"] for row in portfolio["stocks"]))
        self.assertTrue(item["logo"]["data_uri"].startswith("data:image/png;base64,"))
        observed = market.awhd_age_limits(item, date(2027, 1, 1))
        self.assertEqual(set(observed), {"distribution_yield_ttm", "dividend_growth", "sma200"})
        self.assertEqual(observed["sma200"]["at_most_sessions"], 130)
        self.assertEqual(market.awhd_age_limits(item, date(2027, 4, 12))["sma200"]["at_most_sessions"], 199)
        self.assertNotIn("sma200", market.awhd_age_limits(item, date(2027, 4, 13)))
        self.assertEqual(market.awhd_age_limits(item, date(2027, 7, 1)), {})
        self.assertEqual(market.awhd_age_limits(dict(item, isin="WRONG"), date(2027, 1, 1)), {})
        self.assertEqual(market.awhd_age_limits(dict(item, exchange="Milan"), date(2027, 1, 1)), {})
        item.update(price=5.112, rsi14=57.4, currency="EUR", as_of=QUOTED)
        for field in ("price", "rsi14", "currency"):
            item["field_sources"][field] = "live"
            item["field_updated_at"][field] = STAMP
        for field in ("returns", "price_returns"):
            item[field] = dict(source_status="live", retrieved_at=STAMP, as_of="2026-12-30", since=AWHD_LISTED,
                               periods=dict(all=dict(value=18.9)))
        wrapper = dict(portfolios=[], security_universe=dict(stocks=[item]))
        market.finalize_refresh_batch(wrapper, STAMP, FINISHED)
        self.assertEqual(item["refresh"]["status"], "live")
        self.assertEqual(set(item["refresh"]["not_applicable_fields"]), set(observed))
        # December 18 is older than the generic 10-day gap check. It still
        # disqualifies this young fund's supposedly complete listing history.
        damaged = copy.deepcopy(item)
        damaged["returns"]["quality_notes"] = [dict(date="2026-12-18", reason="Ungültiger Schlusskurs im Zeitraum")]
        market.finalize_refresh_batch(dict(portfolios=[], security_universe=dict(stocks=[damaged])), STAMP, FINISHED)
        self.assertEqual(damaged["refresh"]["missing_fields"], ["returns"])
        self.assertEqual(damaged["refresh"]["status"], "partial")

    def test_first_disclosed_cash_is_required_in_total_return(self):
        frame, _ = corrections.repair_verified_xetra_close(
            history(), AWHD_TICKER, history_metadata=METADATA, retrieved_at=STAMP)
        real = market.calculate_reserve_history_payload(frame, AWHD_TICKER, METADATA, STAMP)
        self.assertEqual(real["returns"]["since"], AWHD_LISTED)
        self.assertGreater(real["returns"]["periods"]["all"]["value"], real["price_returns"]["periods"]["all"]["value"])
        self.assertIn("dividend_growth_error", real)
        frame.loc["2026-12-08", "Dividends"] = 0
        damaged = market.calculate_reserve_history_payload(frame, AWHD_TICKER, METADATA, STAMP)
        self.assertIn("returns_error", damaged)
        self.assertNotIn("returns", damaged)
        self.assertIn("price_returns", damaged)


if __name__ == "__main__":
    unittest.main()
