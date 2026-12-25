"""A rejected history must stay distinguishable from a missing history."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import update_data as m


class ReturnsRejectionTests(unittest.TestCase):
    def setUp(self):
        self.stamp = "2026-11-26T07:31:20+01:00"
        history = pd.DataFrame(
            {"Close": [100.0, 101.0, 102.0, 103.0], "Dividends": 0.0},
            index=pd.to_datetime(["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]).tz_localize("Europe/Paris"),
        )
        info = {"currency": "EUR", "exchangeTimezoneName": "Europe/Paris"}
        self.prior = m.calculate_period_returns(history.iloc[:-1], "CS.PA", info, "2026-11-25T07:31:20+01:00")
        self.fresh = m.calculate_period_returns(history, "CS.PA", info, self.stamp)

    def test_rejected_candidate_preserves_prior_dates_and_values(self):
        candidate = deepcopy(self.fresh)
        candidate["periods"]["1d"]["end"] = "2026-11-27"
        previous = {"returns": deepcopy(self.prior)}
        before = deepcopy(previous)
        stock = {"ticker": "CS.PA"}
        m.apply_period_returns(stock, previous, {"returns": candidate}, self.stamp)
        result = stock["returns"]
        self.assertEqual(result["source_status"], "previous")
        self.assertIn("Prüfung", result["refresh_note"])
        for field in ("as_of", "retrieved_at", "periods", "available_history"):
            self.assertEqual(result[field], self.prior[field])
        self.assertEqual(previous, before)

    def test_valid_candidate_can_replace_prior_without_mutating_input(self):
        payload = {"returns": deepcopy(self.fresh)}
        before = deepcopy(payload)
        stock = {"ticker": "CS.PA"}
        m.apply_period_returns(stock, {"returns": self.prior}, payload, self.stamp)
        self.assertEqual(stock["returns"], self.fresh)
        self.assertEqual(payload, before)
        self.assertNotIn("refresh_note", stock["returns"])

    def test_price_feed_keeps_actual_completed_daily_closes(self):
        sessions = pd.DataFrame(
            {"Close": [100., 110., 105., 108., 112., 120., 125.]},
            index=pd.to_datetime(["2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08",
                                  "2026-12-09", "2026-12-10", "2026-12-11"]).tz_localize("America/New_York"),
        )
        stamp = "2026-12-11T16:00:00+01:00"
        result = m.calculate_reserve_price_returns(sessions, "AMD",
                                                    {"currency": "USD", "exchangeTimezoneName": "America/New_York"}, stamp)
        self.assertEqual(result["recent_closes"][-2:], [
            ["2026-12-09", 112., "2026-12-09T21:00:00+00:00"],
            ["2026-12-10", 120., "2026-12-10T21:00:00+00:00"],
        ])
        self.assertEqual(len(result["recent_closes"]), 6)
        self.assertEqual(m.valid_price_returns(result, "AMD", stamp), result)

    def test_price_feed_retains_year_end_baseline_beyond_the_last_64_sessions(self):
        sessions = pd.bdate_range("2025-12-01", "2026-07-31", tz="Europe/Berlin")
        closes = pd.Series(100.0, index=sessions)
        now = m.datetime.fromisoformat("2026-08-01T10:00:00+02:00")
        rows = m._recent_price_closes(closes, {}, {"exchangeTimezoneName": "Europe/Berlin"}, now)
        self.assertEqual(rows[0], ["2025-12-31", 100.0, "2025-12-31T16:30:00+00:00"])
        self.assertEqual(rows[-1][0], "2026-07-31")
        self.assertGreater(len(rows), 64)
        early_year = closes.loc[:"2026-01-08"]
        rows = m._recent_price_closes(early_year, {}, {}, now)
        self.assertEqual(len(rows), len(early_year))

    def test_rejected_first_response_never_creates_observed_returns(self):
        stock = {"ticker": "CS.PA"}
        m.apply_period_returns(stock, {}, {"returns": {}}, self.stamp)
        result = stock["returns"]
        self.assertEqual(result["source_status"], "unavailable")
        self.assertTrue(all(period["value"] is None for period in result["periods"].values()))
        self.assertTrue(all("Prüfung" in period["reason"] for period in result["periods"].values()))

    def test_provider_error_still_retains_its_specific_diagnosis(self):
        stock = {"ticker": "CS.PA"}
        m.apply_period_returns(stock, {"returns": self.prior}, {"returns_error": "Gesamtrendite-Historie: Timeout"}, self.stamp)
        self.assertEqual(stock["returns"]["refresh_note"], "Gesamtrendite-Historie: Timeout")
        self.assertEqual(stock["returns"]["retrieved_at"], self.prior["retrieved_at"])

    def test_price_returns_ignore_wrong_currency_and_keep_older_valid_observation(self):
        basis = dict(basis="price_return", type="price_return", method=m.PRICE_RETURN_METHOD)
        prior = dict(deepcopy(self.prior), **basis)
        prior["available_history"].update(basis)
        fresh = dict(deepcopy(self.fresh), **basis, currency="USD")
        fresh["available_history"].update(basis, currency="USD")
        payload = {"price_returns": fresh, "price_returns_error": "Abruf in falscher Währung"}
        stock = dict(ticker="CS.PA", currency="EUR", field_sources={}, field_updated_at={})
        m.apply_price_returns(stock, {"price_returns": prior}, payload, self.stamp)
        self.assertEqual(stock["price_returns"], dict(prior, source_status="previous", refresh_note=payload["price_returns_error"]))
        self.assertEqual(stock["field_sources"]["price_returns"], "previous")
        self.assertEqual(stock["field_updated_at"]["price_returns"], prior["retrieved_at"])


if __name__ == "__main__":
    unittest.main()
