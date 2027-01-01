"""Provenance and separation of JEPG cash from daily Milan closes."""
from datetime import date
from decimal import Decimal
from pathlib import Path
import sys
import unittest

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import history_corrections as closes
import issuer_jepg as cash
import update_data as m


class JepgCashTests(unittest.TestCase):
    def test_primary_table_uses_the_ex_date_and_exact_usd_amount(self):
        page = '''IE0003UVYC20
        <!-- table result:begin -->
        <table><tr><th>Dividend Date</th></tr>
          <tr><td>26/06/11</td><td>0.1866</td><td>USD</td><td>26/07/08</td></tr>
        </table><!-- table result:end -->'''
        self.assertEqual(cash.parse_milan_cash_page(page), ({date(2026, 6, 11): Decimal("0.1866")}, None))
        with self.assertRaises(ValueError):
            cash.parse_milan_cash_page(page.replace("USD", "EUR"))
        with self.assertRaises(ValueError):
            cash.parse_milan_cash_page(page.replace("IE0003UVYC20", "IE00064TWYK9"))

    def test_duplicate_yahoo_record_date_removed_only_on_cash_series(self):
        history = pd.DataFrame(dict(Close=[23.2, 23.1], Dividends=[0.162008, 0.161217]),
                               index=pd.to_datetime(["2026-06-11", "2026-06-12"]).tz_localize("Europe/Rome"))
        confirmed = {"events": [dict(date="2025-01-16", amount=0.15),
                                dict(date="2026-06-11", amount=0.1624),
                                dict(date="2026-07-09", amount=0.15)]}
        with self.assertRaisesRegex(ValueError, "noch nicht durch die Börse bestätigt"):
            cash.apply_jepg_milan_cash(history, confirmed)
        verified = history.assign(Dividends=[0.162008, 0.0])
        historical = verified.copy()
        historical.loc[pd.Timestamp("2026-06-12", tz="Europe/Rome"), "Dividends"] = 0.161217
        historical.loc[pd.Timestamp("2026-07-09", tz="Europe/Rome")] = [23.4, 0.16]
        clean = cash.apply_jepg_milan_cash(historical, confirmed)
        pd.testing.assert_series_equal(clean["Close"], historical["Close"])
        self.assertEqual(clean["Dividends"].tolist(), [0.1624, 0.0, 0.15])
        self.assertEqual(historical["Dividends"].tolist(), [0.162008, 0.161217, 0.16])

    def test_quoted_venue_and_confirmed_closing_observation(self):
        history = pd.DataFrame({"Close": [24.35, 24.335, 24.53, float("nan")], "Volume": [10, 10, 10, 0],
                                "Dividends": 0.0, "Stock Splits": 0.0},
                               index=pd.date_range("2026-12-15", periods=4, tz="Europe/Rome"))
        metadata = dict(symbol="JEPG.MI", exchangeName="MIL", fullExchangeName="Milan", currency="EUR",
                        exchangeTimezoneName="Europe/Rome", instrumentType="ETF", dataGranularity="1d")
        options = dict(history_metadata=metadata, retrieved_at="2027-01-01T10:00:00+01:00")
        repaired, evidence = closes.repair_verified_milan_close(history, "JEPG.MI", **options)
        self.assertEqual(repaired["Close"].iloc[-1], 24.915)
        self.assertEqual(evidence[0]["isin"], "IE0003UVYC20")
        self.assertTrue(pd.isna(history["Close"].iloc[-1]))
        self.assertEqual(closes.repair_verified_milan_close(history, "JGPI.DE", **options)[1], [])
        profile = m.ETF_REFERENCES["JEPG.MI"]
        self.assertEqual((profile["quote_currency"], profile["share_class_currency"]), ("EUR", "USD"))
        self.assertEqual(profile["listing_date"], "2025-01-28")
        self.assertIn("JGPI", profile["aliases"])
        self.assertEqual(m.DISTRIBUTION_FREQUENCY["JEPG.MI"], 12)

    def test_missing_cash_keeps_price_returns_and_prelisting_periods_are_unavailable(self):
        sessions = pd.bdate_range("2025-01-28", "2026-12-30", tz="Europe/Rome")
        history = pd.DataFrame(dict(Close=[23 + i / len(sessions) for i in range(len(sessions))],
                                    Dividends=0.0, **{"Stock Splits": 0.0}), index=sessions)
        info = dict(currency="EUR", exchangeTimezoneName="Europe/Rome")
        stamp = "2027-01-01T10:00:00+01:00"
        unavailable = m.calculate_reserve_history_payload(history, cash.JEPG_TICKER, info, stamp)
        self.assertIn("returns_error", unavailable)
        self.assertIn("dividend_growth_error", unavailable)
        self.assertNotIn("returns", unavailable)
        self.assertNotIn("dividend_growth", unavailable)
        price = unavailable["price_returns"]
        self.assertEqual(price["source_status"], "live")
        self.assertEqual(price["since"], "2025-01-28")
        for period in ("3y", "5y", "10y"):
            self.assertIsNone(price["periods"][period]["value"])
            self.assertIn("vollständigen Zeitraum", price["periods"][period]["reason"])

        months = pd.bdate_range("2024-01-01", "2026-12-30", freq="BMS")
        sources = dict(source_url=cash.JEPG_MILAN_CASH, fx_source_url=cash.JEPG_ECB,
                       events=[dict(date=day.date().isoformat(), amount=.15, usd=.17, usd_per_eur=.17/.15,
                                    source_url=cash.JEPG_MILAN_CASH) for day in months])
        verified = m.calculate_reserve_history_payload(history, cash.JEPG_TICKER, info, stamp, jepg_cash=sources)
        self.assertEqual(verified["returns"]["source_status"], "live")
        self.assertEqual(verified["dividend_growth"]["growth_periods"]["all"]["start"], "2024-12-30")
        self.assertNotIn("yield_growth_pct", verified["dividend_growth"]["growth_periods"]["all"].keys())
        valuation = verified["shopping_etf_valuation"]
        self.assertEqual(valuation["cash_source_url"], cash.JEPG_MILAN_CASH)
        self.assertEqual(valuation["fx_source_url"], cash.JEPG_ECB)
