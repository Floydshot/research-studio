import importlib.util
from datetime import datetime, timezone
from pathlib import Path
import unittest

SPEC = importlib.util.spec_from_file_location(
    "purchase_rating_sources", Path(__file__).with_name("refresh-purchase-rating-sources.py"))
sources = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sources)


class PurchaseRatingSourcesTest(unittest.TestCase):
    def test_sentiment_keeps_only_published_daily_values(self):
        instant = datetime(2026, 12, 4, tzinfo=timezone.utc).timestamp() * 1000
        rows = [
            {"x": instant, "y": 33, "rating": "fear"},
            {"x": instant + 1000, "y": 50, "rating": "neutral"},
            {"x": instant + 86_400_000, "y": 50, "rating": "neutral"},
        ]
        result = sources.sentiment_rows({"fear_and_greed_historical": {"data": rows}}, "2026-12-03", "2026-12-05")
        self.assertEqual(result, {"2026-12-04": [33, "fear"]})

    def test_close_continuation_rejects_split_basis_change(self):
        base = {"2026-12-01": 101, "2026-12-02": 102, "2026-12-03": 103}
        candidate = {**base, "2026-12-04": 110}
        self.assertEqual(sources.merge_prices({}, base, candidate, "2026-12-03"), {"2026-12-04": 110})
        with self.assertRaises(ValueError):
            sources.merge_prices({}, base, {day: price / 2 for day, price in candidate.items()}, "2026-12-03")

    def test_partial_run_does_not_mutate_or_discard_prior_snapshots(self):
        baseline = {"ticker": "AMD", "through": "2026-12-03", "rows": [
            {"date": f"2026-12-0{day}", "close": 100, "fx": 1.1} for day in range(1,4)
        ]}
        prior = {"version":1,"quotes":{},"filings":{},"sentiment":{"2026-12-04":[40,"fear"]},"fx":{}}
        payload = {"fear_and_greed_historical":{"data":[
            {"x":datetime(2026,12,7,tzinfo=timezone.utc).timestamp()*1000,"y":50,"rating":"neutral"}
        ]}}
        after = sources.update_rating_sources(
            {}, datetime(2026,12,8,15,tzinfo=timezone.utc), prior, baseline, [], {}, False,
            payload, b'<root><Cube time="2026-12-07"><Cube currency="USD" rate="1.11" /></Cube></root>')
        self.assertEqual(prior["sentiment"], {"2026-12-04":[40,"fear"]})
        self.assertEqual(after["sentiment"], {"2026-12-04":[40,"fear"],"2026-12-07":[50,"neutral"]})
        self.assertEqual(after["fx"], {"2026-12-07":1.11})


if __name__ == "__main__":
    unittest.main()
