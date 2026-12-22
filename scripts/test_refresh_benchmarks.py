"""Keep the Performance benchmark feed on its verified Xetra price basis."""

from datetime import datetime
import importlib.util
from pathlib import Path
import unittest
from zoneinfo import ZoneInfo


spec = importlib.util.spec_from_file_location("refresh_benchmarks", Path(__file__).with_name("refresh-benchmarks.py"))
benchmarks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(benchmarks)


NOW = datetime(2026, 12, 22, 10, 0, tzinfo=ZoneInfo("Europe/Berlin"))


def series(rows):
    return {key: {"ticker": ticker, "currency": "EUR", "rows": rows}
            for key, ticker in benchmarks.BENCHMARKS}


def quote(**updates):
    return {"date": "2026-12-22", "currency": "EUR", "price": 115,
            "as_of": "2026-12-22T08:54:00+00:00", "retrieved_at": "2026-12-22T08:58:00+00:00", **updates}


class BenchmarkFeedTests(unittest.TestCase):
    def test_publishes_last_close_and_current_quote_as_separate_observations(self):
        rows = [["2026-12-18", 101]]
        fetched = {"EUNL.DE": {"quote": quote(), "closes": [*rows, ["2026-12-21", 103]]}}
        result = benchmarks.merge_benchmark_marks(series(rows), {}, fetched, NOW)
        self.assertEqual(result["world"]["rows"], [["2026-12-18", 101], ["2026-12-21", 103]])
        self.assertEqual(result["world"]["intraday_quote"], quote())
        self.assertNotIn("intraday_quote", result["nasdaq"])
        self.assertNotIn("intraday_quote", result["sp500"])

    def test_retains_confirmed_rows_and_marks_during_older_or_empty_fetch(self):
        older = series([["2026-12-18", 101]])
        previous = series([["2026-12-18", 101], ["2026-12-21", 103]])
        previous["world"]["intraday_quote"] = quote()
        fetched = {"EUNL.DE": {"quote": quote(as_of="2026-12-22T08:44:00+00:00"), "closes": []}}
        self.assertEqual(benchmarks.merge_benchmark_marks(older, previous, fetched, NOW), previous)

    def test_dated_close_supersedes_intraday_without_rewriting_observation_time(self):
        prior = series([["2026-12-21", 103]])
        prior["world"]["intraday_quote"] = quote()
        closed = series([["2026-12-21", 103], ["2026-12-22", 116]])
        result = benchmarks.merge_benchmark_marks(closed, prior, {}, NOW.replace(day=23))
        self.assertEqual(result, closed)

    def test_incompatible_history_cannot_replace_the_verified_closes(self):
        rows = [["2026-12-18", 101]]
        fetched = {"EUNL.DE": {"quote": quote(), "closes": [["2026-12-18", 51], ["2026-12-21", 53]]}}
        result = benchmarks.merge_benchmark_marks(series(rows), {}, fetched, NOW)
        self.assertEqual(result["world"]["rows"], rows)
        self.assertNotIn("intraday_quote", result["world"])

    def test_wrong_currency_future_or_wrong_day_is_not_a_valid_quote(self):
        for mark in (quote(currency="USD"), quote(date="2026-12-21"), quote(retrieved_at="2026-12-22T11:00:00+00:00")):
            with self.subTest(mark=mark):
                self.assertIsNone(benchmarks.benchmark_mark(mark, NOW, "2026-12-18"))


if __name__ == "__main__":
    unittest.main()
