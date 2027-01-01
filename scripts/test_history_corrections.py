"""Exercise the exact evidence and boundaries for close corrections."""
from pathlib import Path
from copy import deepcopy
from datetime import date, datetime, timedelta
import sys
import types
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import history_corrections as c
import update_data as m


STAMP = "2026-11-27T12:00:00+01:00"


class XtrackersMilanHistoryTests(unittest.TestCase):
    def setUp(self):
        days = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]
        self.frame = pd.DataFrame(
            dict(Close=[30.885, 30.695, 30.875, float("nan")], Volume=[100, 100, 100, 0],
                 Dividends=0.0, **{"Stock Splits": 0.0, "Capital Gains": 0.0}),
            index=pd.to_datetime(days).tz_localize("Europe/Rome"),
        )
        self.metadata = dict(
            symbol="XD3E.MI", exchangeName="MIL", fullExchangeName="Milan", currency="EUR",
            exchangeTimezoneName="Europe/Rome", dataGranularity="1d", instrumentType="ETF",
        )

    def repair(self, frame=None, metadata=None, stamp="2027-01-01T12:00:00+01:00"):
        return c.repair_verified_xtrackers_milan_close(
            self.frame if frame is None else frame, "XD3E.MI",
            history_metadata=self.metadata if metadata is None else metadata, retrieved_at=stamp,
        )

    def test_exact_milan_close_repair_preserves_other_provider_data(self):
        corrected, notes = self.repair()
        self.assertTrue(pd.isna(self.frame["Close"].iloc[-1]))
        self.assertEqual(corrected["Close"].iloc[-1], 31.16)
        pd.testing.assert_frame_equal(corrected.iloc[:-1], self.frame.iloc[:-1])
        pd.testing.assert_frame_equal(corrected.drop(columns="Close"), self.frame.drop(columns="Close"))
        self.assertEqual(notes[0]["verification"], "official_milan_close")
        self.assertEqual(notes[0]["source_url"], c.XTRACKERS_MILAN_CHART)
        self.assertEqual(notes[0]["isin"], "LU0292095535")

    def test_venue_evidence_age_unmatched_closes_and_cash_event_reject_repair(self):
        self.assertEqual(self.repair(metadata={**self.metadata, "fullExchangeName": "XETRA"})[1], [])
        self.assertEqual(self.repair(stamp="2026-12-31T12:00:00+01:00")[1], [])
        for field in ("Close", "Volume", "Dividends"):
            amended = self.frame.copy()
            amended.loc[amended.index[-1], field] = 50
            self.assertEqual(self.repair(frame=amended)[1], [])
        amended = self.frame.copy()
        amended.loc[amended.index[0], "Close"] = 31.12
        self.assertEqual(self.repair(frame=amended)[1], [])

    def test_catalogue_keeps_same_listing_basis_and_historical_valuation(self):
        stock = m.ETF_REFERENCES["XD3E.MI"]
        self.assertEqual((stock["isin"], stock["exchange"], stock["quote_currency"]),
                         ("LU0292095535", "Milan", "EUR"))
        self.assertEqual(m.DISTRIBUTION_FREQUENCY["XD3E.MI"], 4)
        self.assertEqual(stock["etf_profile"]["issuer_nav_per_share"]["currency"], "EUR")
        self.assertIn("Quartalsend-Median", stock["buy_trigger"])


def history(*, maximum=False):
    dates = ["2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]
    closes = [67.339996, 66.110001, float("nan"), 66.239998, 65.440002, 65.849998]
    if maximum:
        dates = ["2005-12-30", "2005-12-31", "2006-01-03"] + dates
        closes = [12.0, float("nan"), 12.1] + closes
    frame = pd.DataFrame({field: closes for field in ("Open", "High", "Low", "Close", "Adj Close")},
                         index=pd.to_datetime(dates).tz_localize("Asia/Singapore"))
    frame["Volume"] = 1000
    frame["Dividends"] = 0.0
    frame["Stock Splits"] = 0.0
    frame["Capital Gains"] = 0.0
    frame.loc[frame["Close"].isna(), "Volume"] = 0
    frame.attrs["provider"] = "Yahoo Finance"
    return frame


def apply(frame, **overrides):
    arguments = dict(ticker="D05.SI", currency="SGD", isin="SG1L01001701",
                     auto_adjust=False, retrieved_at=STAMP)
    arguments.update(overrides)
    return c.apply_history_corrections(frame, **arguments)


class HistoryCorrectionTests(unittest.TestCase):
    def assert_unchanged(self, frame, **overrides):
        original = frame.copy(deep=True)
        result, metadata = apply(frame, **overrides)
        self.assertIsNot(result, frame)
        pd.testing.assert_frame_equal(frame, original)
        pd.testing.assert_frame_equal(result, original)
        self.assertEqual(metadata, [])

    def test_only_the_missing_close_changes_on_a_copy(self):
        frame = history(maximum=True)
        original = frame.copy(deep=True)
        result, metadata = apply(frame)
        pd.testing.assert_frame_equal(frame, original)
        pd.testing.assert_frame_equal(result.drop(columns="Close"), original.drop(columns="Close"))
        other_dates = result.index.date != pd.Timestamp(c.DBS_CLOSE_DATE).date()
        pd.testing.assert_series_equal(result.loc[other_dates, "Close"], original.loc[other_dates, "Close"])
        self.assertEqual(result.loc[c.DBS_CLOSE_DATE, "Close"], 65.76)
        self.assertEqual(len(result), len(original))
        self.assertTrue(pd.isna(result.loc["2005-12-31", "Close"]))
        self.assertEqual(len(metadata), 1)
        self.assertEqual(metadata[0]["source_url"], c.DBS_HISTORY_SOURCE)
        self.assertEqual(metadata[0]["evidence_retrieved_on"], "2026-11-27")
        self.assertEqual(metadata[0]["source_as_of"], "2026-11-23")
        self.assertEqual(metadata[0]["applied_at"], STAMP)
        self.assertEqual(len(metadata[0]["overlap_checks"]), 5)
        self.assertIsNone(metadata[0]["original"])

    def test_identity_and_raw_price_basis_are_required(self):
        for overrides in (
            dict(ticker="DBSDY"), dict(ticker="D05.SI "), dict(currency="USD"),
            dict(currency=None), dict(isin=None), dict(isin="US23304Y1001"),
            dict(auto_adjust=True), dict(auto_adjust=None), dict(auto_adjust=0),
        ):
            with self.subTest(overrides=overrides):
                self.assert_unchanged(history(), **overrides)

    def test_no_valid_positive_yahoo_close_is_overwritten(self):
        for close in (65.76, 60.0, 0.01, float("inf"), "unrecognized"):
            with self.subTest(close=close):
                frame = history()
                if isinstance(close, str):
                    frame["Close"] = frame["Close"].astype(object)
                frame.loc[c.DBS_CLOSE_DATE, "Close"] = close
                self.assert_unchanged(frame)

    def test_zero_and_negative_price_can_be_replaced(self):
        for close in (0.0, -1.0):
            with self.subTest(close=close):
                frame = history()
                frame.loc[c.DBS_CLOSE_DATE, "Close"] = close
                result, metadata = apply(frame)
                self.assertEqual(result.loc[c.DBS_CLOSE_DATE, "Close"], 65.76)
                self.assertEqual(metadata[0]["original"], close)

    def test_every_one_of_five_overlap_prices_is_required(self):
        for session, _ in c.DBS_OVERLAP_CLOSES:
            for value in (float("nan"), 0.0, 10.0):
                with self.subTest(session=session, value=value):
                    frame = history()
                    frame.loc[session, "Close"] = value
                    self.assert_unchanged(frame)
            with self.subTest(missing_session=session):
                self.assert_unchanged(history().drop(pd.Timestamp(session, tz="Asia/Singapore")))

    def test_quote_rounding_tolerance_does_not_allow_a_changed_share_basis(self):
        frame = history()
        frame.loc["2026-11-19", "Close"] = 67.3449
        result, metadata = apply(frame)
        self.assertEqual(len(metadata), 1)
        frame.loc["2026-11-19", "Close"] = 67.3451
        self.assert_unchanged(frame)
        self.assert_unchanged(history().assign(Close=history()["Close"] / 2))

    def test_does_not_add_missing_target_or_repair_another_day(self):
        frame = history()
        frame.loc["2026-11-20", "Close"] = float("nan")
        self.assert_unchanged(frame)
        self.assert_unchanged(history().drop(pd.Timestamp(c.DBS_CLOSE_DATE, tz="Asia/Singapore")))

    def test_timezone_aware_utc_and_naive_session_dates_are_supported(self):
        for zone in ("UTC", "America/New_York", None):
            with self.subTest(zone=zone):
                frame = history()
                frame.index = frame.index.tz_localize(None) if zone is None else frame.index.tz_convert(zone)
                original_index = frame.index.copy()
                result, metadata = apply(frame)
                self.assertEqual(len(metadata), 1)
                pd.testing.assert_index_equal(result.index, original_index)
                target = 2
                self.assertEqual(result.iloc[target]["Close"], 65.76)

    def test_duplicate_or_invalid_sessions_are_not_silently_selected(self):
        frame = history()
        self.assert_unchanged(pd.concat([frame, frame.loc[[pd.Timestamp(c.DBS_CLOSE_DATE, tz="Asia/Singapore")]]]))
        different_time = frame.loc[[pd.Timestamp(c.DBS_CLOSE_DATE, tz="Asia/Singapore")]].copy()
        different_time.index += pd.Timedelta(hours=1)
        self.assert_unchanged(pd.concat([frame, different_time]))
        invalid = frame.copy()
        invalid.index = pd.DatetimeIndex([pd.NaT, *list(frame.index[1:])])
        self.assert_unchanged(invalid)

    def test_cannot_apply_before_the_evidence_or_without_an_aware_timestamp(self):
        for stamp in ("2026-11-26T12:00:00+08:00", "2026-11-27T12:00:00", "invalid", None):
            with self.subTest(stamp=stamp):
                self.assert_unchanged(history(), retrieved_at=stamp)

    def test_future_application_keeps_original_source_evidence_date(self):
        _, metadata = apply(history(), retrieved_at="2027-01-02T08:00:00+01:00")
        self.assertEqual(metadata[0]["evidence_retrieved_on"], "2026-11-27")
        self.assertEqual(metadata[0]["date"], "2026-11-23")

    def test_cash_fields_are_never_repaired_or_zeroed(self):
        frame = history()
        frame.loc[c.DBS_CLOSE_DATE, ["Dividends", "Stock Splits", "Capital Gains"]] = [1.0, 2.0, 0.3]
        result, metadata = apply(frame)
        self.assertEqual(len(metadata), 1)
        pd.testing.assert_frame_equal(result[["Dividends", "Stock Splits", "Capital Gains"]],
                                      frame[["Dividends", "Stock Splits", "Capital Gains"]])

    def test_actual_returns_recover_recent_window_but_preserve_older_gap(self):
        frame = history(maximum=True)
        info = dict(currency="SGD", exchangeTimezoneName="Asia/Singapore")
        before = m.calculate_period_returns(frame, "D05.SI", info, STAMP)
        self.assertIsNone(before["periods"]["1w"]["value"])
        self.assertEqual(before["available_history"]["start"], "2026-11-24")
        corrected, _ = apply(frame)
        after = m.calculate_period_returns(corrected, "D05.SI", info, STAMP)
        self.assertIsNotNone(m.valid_period_returns(after, "D05.SI", STAMP))
        self.assertAlmostEqual(after["periods"]["1w"]["value"], (65.849998 / 67.339996 - 1) * 100, places=5)
        self.assertEqual(after["available_history"]["start"], "2006-01-03")
        self.assertEqual([note["date"] for note in after["quality_notes"]], ["2005-12-31"])
        self.assertIsNone(after["periods"]["all"]["value"])

    def test_correction_is_idempotent(self):
        first, first_metadata = apply(history())
        self.assertEqual(len(first_metadata), 1)
        second, second_metadata = apply(first)
        pd.testing.assert_frame_equal(second, first)
        self.assertEqual(second_metadata, [])

    def test_worker_uses_the_same_corrected_close_for_technicals_and_returns(self):
        frame = history()
        original = frame.copy(deep=True)
        calls, messages = [], []

        class Security:
            info = dict(currency="SGD", symbol="D05.SI", currentPrice=65.85,
                        trailingPE=12, exchangeTimezoneName="Asia/Singapore")

            def __init__(self, ticker):
                pass

            def history(self, **kwargs):
                calls.append(kwargs)
                return frame.copy(deep=True)

            def get_history_metadata(self):
                return dict(self.info)

        class Pipe:
            def send(self, value):
                messages.append(value)

            def close(self):
                pass

        provider = types.ModuleType("yfinance")
        provider.Ticker = Security
        issuer = types.ModuleType("issuer_dbs")
        issuer.fetch_dbs_roe = lambda: {}
        with patch.dict(sys.modules, {"yfinance": provider, "issuer_dbs": issuer}), patch.object(m, "iso_now", return_value=STAMP):
            m._fetch_worker("D05.SI", Pipe(), 1)
        payload = {key: value for message in messages for key, value in message.items()}
        self.assertNotIn("returns_error", payload)
        self.assertTrue(all(call["keepna"] for call in calls))
        self.assertEqual(payload["technicals"]["price_corrections"][0]["value"], 65.76)
        self.assertEqual(payload["returns"]["price_corrections"][0]["date"], c.DBS_CLOSE_DATE)
        self.assertEqual(payload["returns"]["available_history"]["price_corrections"], payload["returns"]["price_corrections"])
        self.assertIn(c.DBS_HISTORY_SOURCE, payload["returns"]["method"])
        self.assertIsNotNone(payload["returns"]["periods"]["1w"]["value"])
        pd.testing.assert_frame_equal(frame, original)

    def test_fallback_technicals_preserve_correction_evidence_and_old_timestamp(self):
        seed = next(stock for group in m.build_seed_data()["portfolios"] for stock in group["stocks"] if stock["ticker"] == "D05.SI")
        previous = deepcopy(seed)
        previous.update(currency="SGD", sma200=60.0, rsi14=45.0)
        _, corrections = apply(history())
        previous["field_metadata"] = {}
        for field in ("sma200", "rsi14"):
            previous["field_sources"][field] = "live"
            previous["field_updated_at"][field] = "2026-11-26T08:00:00+01:00"
            previous["field_metadata"][field] = dict(price_corrections=deepcopy(corrections), retrieved_at=previous["field_updated_at"][field])
        result = m.merge_stock(seed, previous, {}, "value", STAMP)
        for field in ("sma200", "rsi14"):
            self.assertEqual(result[field], previous[field])
            self.assertEqual(result["field_sources"][field], "previous")
            self.assertEqual(result["field_updated_at"][field], previous["field_updated_at"][field])
            self.assertEqual(result["field_metadata"][field], previous["field_metadata"][field])


class YahooPreviousCloseTests(unittest.TestCase):
    stamp = "2026-12-02T09:30:00+01:00"
    close_date = "2026-12-01"

    def evidence(self, ticker="ALV.DE", value=465.60):
        exchange, name, zone, currency = {
            "ALV.DE": ("GER", "XETRA", "Europe/Berlin", "EUR"),
            "CS.PA": ("PAR", "Paris", "Europe/Paris", "EUR"),
            "SLHN.SW": ("EBS", "Swiss", "Europe/Zurich", "CHF"),
            "QDVE.DE": ("GER", "XETRA", "Europe/Berlin", "EUR"),
        }[ticker]
        frame = pd.DataFrame(
            {"Close": [462.0, 463.4, 466.8, float("nan"), 466.9], "Dividends": 0.0, "Stock Splits": 0.0},
            index=pd.to_datetime(["2026-11-26", "2026-11-27", "2026-11-30", self.close_date, "2026-12-02"]).tz_localize(zone),
        )
        frame["Adj Close"] = frame["Close"] - 0.50
        frame["Capital Gains"] = 0.0
        daily = {
            "symbol": ticker, "exchangeName": exchange, "fullExchangeName": name,
            "exchangeTimezoneName": zone, "currency": currency, "dataGranularity": "1d",
            "instrumentType": "ETF" if ticker == "QDVE.DE" else "EQUITY",
            "regularMarketTime": int(datetime.fromisoformat("2026-12-02T09:27:00+01:00").timestamp()),
            "currentTradingPeriod": {"regular": {
                "start": int(datetime.fromisoformat("2026-12-02T09:00:00+01:00").timestamp()),
                "end": int(datetime.fromisoformat("2026-12-02T17:30:00+01:00").timestamp()),
            }},
        }
        intraday = {**deepcopy(daily), "range": "1d", "dataGranularity": "1m",
                    "previousClose": value, "chartPreviousClose": value}
        prior = dict(
            ticker=ticker, currency=currency, field_source="live", price=value,
            as_of="2026-12-01T16:35:04+00:00", retrieved_at="2026-12-02T07:41:34+01:00",
            batch_id="2026-12-02T07:41:23+01:00", batch_started_at="2026-12-02T07:41:23+01:00",
            batch_completed_at="2026-12-02T07:42:17+01:00",
        )
        return frame, dict(ticker=ticker, history_metadata=daily, prior_quote=prior,
                           intraday_metadata=intraday, retrieved_at=self.stamp)

    @staticmethod
    def detect(frame, params):
        return c.yahoo_previous_close_gap(frame, **{key: value for key, value in params.items() if key != "intraday_metadata"})

    def assert_rejected(self, frame, params, *, eligible=False):
        original = frame.copy(deep=True)
        self.assertEqual(self.detect(frame, params), self.close_date if eligible else None)
        corrected, notes = c.repair_yahoo_previous_close(frame, **params)
        pd.testing.assert_frame_equal(frame, original)
        pd.testing.assert_frame_equal(corrected, original)
        self.assertEqual(notes, [])

    def test_fill_one_close_only_and_keep_sources(self):
        for ticker, price in (("ALV.DE", 465.60), ("CS.PA", 46.06), ("SLHN.SW", 984.60), ("QDVE.DE", 42.095)):
            with self.subTest(ticker=ticker):
                frame, params = self.evidence(ticker, price)
                self.assertEqual(self.detect(frame, params), self.close_date)
                original = frame.copy(deep=True)
                corrected, notes = c.repair_yahoo_previous_close(frame, **params)
                pd.testing.assert_frame_equal(frame, original)
                expected = original.copy(deep=True)
                expected.loc[self.close_date, "Close"] = price
                pd.testing.assert_frame_equal(corrected, expected)
                self.assertEqual(len(notes), 1)
                note = notes[0]
                self.assertEqual(note["source_as_of"], self.close_date)
                self.assertEqual(note["next_session"], "2026-12-02")
                self.assertEqual(note["quote_as_of"], params["prior_quote"]["as_of"])
                self.assertEqual(note["quote_batch_id"], params["prior_quote"]["batch_id"])
                self.assertEqual(note["provider"], "Yahoo Finance")
                self.assertEqual(note["value"], price)
                self.assertIn(f"/{ticker}?period1=1796166000&period2=1796252400&interval=1m", note["source_url"])
                self.assertEqual(self.detect(corrected, params), None)

    def test_accept_yfinance_formatted_metadata_and_alternate_index_timezone(self):
        from collections import UserDict
        frame, params = self.evidence()
        frame.index = frame.index.tz_convert("UTC")
        for parameter in ("history_metadata", "intraday_metadata"):
            metadata = params[parameter]
            metadata["regularMarketTime"] = pd.to_datetime(metadata["regularMarketTime"], unit="s", utc=True)
            for key, seconds in metadata["currentTradingPeriod"]["regular"].items():
                metadata["currentTradingPeriod"]["regular"][key] = pd.to_datetime(seconds, unit="s", utc=True)
            params[parameter] = UserDict(metadata)
        corrected, notes = c.repair_yahoo_previous_close(frame, **params)
        self.assertEqual(len(notes), 1)
        self.assertEqual(corrected["Close"].iloc[-2], 465.60)

    def test_present_close_unrecognized_value_and_additional_recent_holes_are_unchanged(self):
        for date, close in ((self.close_date, 465.60), (self.close_date, 0), (self.close_date, float("inf")),
                            ("2026-11-30", float("nan")), ("2026-12-02", float("nan"))):
            with self.subTest(date=date, close=close):
                frame, params = self.evidence()
                frame.loc[date, "Close"] = close
                self.assert_rejected(frame, params)
        frame, params = self.evidence()
        self.assert_rejected(frame.drop(frame.index[-2]), params)
        self.assert_rejected(frame.drop(frame.index[-1]), params)
        self.assert_rejected(pd.concat([frame.iloc[:-1], frame.iloc[[-2]], frame.iloc[[-1]]]), params)

    def test_no_repair_across_corporate_action_or_unknown_event(self):
        for date in (self.close_date, "2026-12-02"):
            for column, event in (("Stock Splits", 2), ("Dividends", 1.50), ("Capital Gains", float("nan"))):
                with self.subTest(date=date, column=column, event=event):
                    frame, params = self.evidence()
                    frame.loc[date, column] = event
                    self.assert_rejected(frame, params)

    def test_require_exact_listing_identity_and_current_regular_session(self):
        for key, invalid in (("symbol", "ALV.DU"), ("exchangeName", "FRA"), ("fullExchangeName", "Frankfurt"),
                             ("exchangeTimezoneName", "America/New_York"), ("currency", "CHF"),
                             ("instrumentType", "FUND"), ("YF repair?", True),
                             ("regularMarketTime", "2026-12-01T17:35:00+01:00"),
                             ("regularMarketTime", "2026-12-02T08:50:00+01:00"),
                             ("regularMarketTime", "2026-12-02T09:40:00+01:00"),
                             ("currentTradingPeriod", None), ("dataGranularity", "1wk")):
            for label in ("history_metadata", "intraday_metadata"):
                with self.subTest(label=label, key=key, invalid=invalid):
                    frame, params = self.evidence()
                    params[label][key] = invalid
                    self.assert_rejected(frame, params, eligible=label == "intraday_metadata")
        frame, params = self.evidence()
        params["intraday_metadata"]["range"] = "5d"
        self.assert_rejected(frame, params, eligible=True)

    def test_require_fresh_same_morning_post_close_quote_to_match_both_fields(self):
        for key, invalid in (("ticker", "ALV.DU"), ("currency", "CHF"), ("field_source", "previous"),
                             ("price", 0), ("price", False), ("as_of", "2026-12-01T17:00:00+01:00"),
                             ("as_of", "2026-12-01T20:00:00+01:00"), ("as_of", "2026-11-30T17:35:00+01:00"),
                             ("batch_id", "2026-12-01T07:41:23+01:00"),
                             ("retrieved_at", "2026-12-02T07:29:00+01:00"), ("retrieved_at", "2026-12-02T08:00:00+01:00"),
                             ("batch_completed_at", "2026-12-02T09:05:00+01:00")):
            with self.subTest(key=key, invalid=invalid):
                frame, params = self.evidence()
                params["prior_quote"][key] = invalid
                self.assert_rejected(frame, params)
        for key in ("previousClose", "chartPreviousClose"):
            for invalid in (None, float("inf"), 465.59):
                with self.subTest(key=key, invalid=invalid):
                    frame, params = self.evidence()
                    params["intraday_metadata"][key] = invalid
                    self.assert_rejected(frame, params, eligible=True)

    @staticmethod
    def published_batch(params):
        prior = params["prior_quote"]
        stock = {
            "ticker": prior["ticker"], "currency": prior["currency"], "price": prior["price"],
            "as_of": prior["as_of"], "field_updated_at": {"price": prior["retrieved_at"]},
            "field_sources": {"price": "live", "currency": "live"},
            "refresh": {"batch_id": prior["batch_id"], "missing_fields": ["returns"]},
        }
        return {
            "refresh_batch": {"version": 1, "status": "partial", "id": prior["batch_id"],
                              "started_at": prior["batch_started_at"], "completed_at": prior["batch_completed_at"]},
            "portfolios": [{"stocks": [stock]}],
        }

    def test_extract_only_same_batch_live_quotes_for_return_gaps(self):
        _, params = self.evidence()
        published = self.published_batch(params)
        stock = published["portfolios"][0]["stocks"][0]
        self.assertEqual(m.previous_yahoo_close_quotes(published), {"ALV.DE": params["prior_quote"]})
        scenarios = [
            {"refresh": {"batch_id": "older", "missing_fields": ["returns"]}},
            {"refresh": {"batch_id": stock["refresh"]["batch_id"], "missing_fields": ["returns", "rsi14"]}},
            {"field_sources": {"price": "previous", "currency": "live"}},
            {"field_sources": {"price": "live", "currency": "previous"}},
        ]
        for overrides in scenarios:
            with self.subTest(overrides=overrides):
                candidate = deepcopy(published)
                candidate["portfolios"][0]["stocks"][0].update(overrides)
                self.assertEqual(m.previous_yahoo_close_quotes(candidate), {})
        published["security_universe"] = {"stocks": [{**stock, "price": 466.00}]}
        self.assertEqual(m.previous_yahoo_close_quotes(published), {})

    def test_extract_closing_quote_even_when_the_early_history_was_complete(self):
        _, params = self.evidence()
        published = self.published_batch(params)
        published["portfolios"][0]["stocks"][0]["refresh"]["missing_fields"] = []
        self.assertEqual(m.previous_yahoo_close_quotes(published), {"ALV.DE": params["prior_quote"]})

    def fetch_with_evidence(self, frame, params, *, currency=None):
        calls, messages = [], []
        ticker = params["ticker"]
        metadata = params["history_metadata"]
        prior_quote = m.previous_yahoo_close_quotes(self.published_batch(params))[ticker]

        class Security:
            info = dict(symbol=ticker, currency=currency or metadata["currency"], currentPrice=frame["Close"].iloc[-1],
                        regularMarketTime=metadata["regularMarketTime"], trailingPE=16)

            def __init__(self, symbol):
                self.interval = None

            def history(self, **kwargs):
                calls.append(kwargs)
                self.interval = kwargs["interval"]
                return frame.copy(deep=True)

            def get_history_metadata(self):
                return params["intraday_metadata"] if self.interval == "1m" else metadata

        class Pipe:
            def send(self, value):
                messages.append(value)

            def close(self):
                pass

        provider = types.ModuleType("yfinance")
        provider.Ticker = Security
        issuer = types.ModuleType("issuer_qdve")
        issuer.fetch_qdve_fundamentals = lambda: {}
        with patch.dict(sys.modules, {"yfinance": provider, "issuer_qdve": issuer}), patch.object(m, "iso_now", return_value=self.stamp):
            m._fetch_worker(ticker, Pipe(), 1, prior_quote)
        return calls, {key: value for message in messages for key, value in message.items()}

    def test_worker_repairs_total_and_price_returns_for_equity_and_reserve(self):
        for ticker, price in (("ALV.DE", 465.60), ("QDVE.DE", 42.095)):
            with self.subTest(ticker=ticker):
                frame, params = self.evidence(ticker, price)
                calls, payload = self.fetch_with_evidence(frame, params)
                self.assertEqual([call["interval"] for call in calls], ["1d", "1d", "1m"])
                self.assertIn("returns", payload, payload)
                self.assertIn("price_returns", payload, payload)
                for field in ("returns", "price_returns"):
                    series = payload[field]
                    self.assertEqual(series["as_of"], self.close_date)
                    self.assertEqual(series["currency"], params["prior_quote"]["currency"])
                    corrections = series["price_corrections"]
                    self.assertEqual(corrections, series["available_history"]["price_corrections"])
                    self.assertEqual(corrections[0]["provider"], "Yahoo Finance")
                    self.assertEqual(corrections[0]["value"], price)
                    self.assertAlmostEqual(series["periods"]["1d"]["value"], (price / 466.8 - 1) * 100, places=5)
                self.assertIn(payload["returns"]["price_corrections"][0]["source_url"], payload["returns"]["method"])
                self.assertTrue(pd.isna(frame.loc[self.close_date, "Close"]))

    def test_worker_skips_intraday_when_close_or_currency_is_ineligible(self):
        frame, params = self.evidence()
        calls, payload = self.fetch_with_evidence(frame, params, currency="CHF")
        self.assertEqual([call["interval"] for call in calls], ["1d", "1d"])
        self.assertNotIn("price_corrections", payload.get("returns", {}))
        frame.loc[self.close_date, "Close"] = 467.0
        calls, payload = self.fetch_with_evidence(frame, params)
        self.assertEqual([call["interval"] for call in calls], ["1d", "1d"])
        self.assertEqual(payload["returns"]["as_of"], self.close_date)
        self.assertNotIn("price_corrections", payload["returns"])


class YahooDatedCloseTests(unittest.TestCase):
    def setUp(self):
        self.stamp = "2026-12-08T07:46:30+01:00"
        self.ticker = "ALV.DE"
        self.span = ("2026-12-07", "2026-12-08")
        self.long = pd.DataFrame(
            {"Close": [462.0, 467.5, float("nan")], "Dividends": 0.0, "Stock Splits": 0.0},
            index=pd.to_datetime(["2026-12-03", "2026-12-04", "2026-12-07"]).tz_localize("Europe/Berlin"),
        )
        self.dated = self.long.tail(1).copy()
        self.dated["Close"] = 471.6000061035156
        self.meta = dict(symbol=self.ticker, exchangeName="GER", fullExchangeName="XETRA",
                         exchangeTimezoneName="Europe/Berlin", currency="EUR", dataGranularity="1d",
                         instrumentType="EQUITY", regularMarketPrice=471.6,
                         regularMarketTime=datetime.fromisoformat("2026-12-07T17:37:57+01:00"))

    def repair(self, fetch):
        return c.repair_yahoo_dated_close(self.long, self.ticker, history_metadata=self.meta,
                                         retrieved_at=self.stamp, fetch_day=fetch)

    def test_repairs_the_missing_completed_session_using_the_dated_bar(self):
        fetch = unittest.mock.Mock(return_value=(self.dated, self.meta))
        result, corrections = self.repair(fetch)
        fetch.assert_called_once_with(*self.span)
        self.assertTrue(pd.isna(self.long["Close"].iloc[-1]))
        self.assertEqual(result["Close"].iloc[-1], self.dated["Close"].iloc[0])
        pd.testing.assert_frame_equal(result.iloc[:-1], self.long.iloc[:-1])
        self.assertEqual(corrections[0]["source_as_of"], self.span[0])
        self.assertEqual(corrections[0]["verification"], "dated_daily_bar")
        self.assertIn("period1=", corrections[0]["source_url"])
        returns = m.calculate_period_returns(result, self.ticker, self.meta, self.stamp)
        m.attach_history_corrections(returns, corrections)
        self.assertIsNotNone(m.valid_period_returns(returns, self.ticker, self.stamp))
        self.assertIn("datierten Yahoo-Tagesabruf", returns["method"])

    def test_repairs_xetra_year_end_auction_close_on_the_following_morning(self):
        self.stamp = "2026-12-31T07:46:30+01:00"
        self.long.index = pd.to_datetime(["2026-12-28", "2026-12-29", "2026-12-30"]).tz_localize("Europe/Berlin")
        self.dated.index = self.long.index[-1:]
        self.meta["regularMarketTime"] = "2026-12-30T13:05:27+00:00"
        fetch = unittest.mock.Mock(return_value=(self.dated, self.meta))
        result, corrections = self.repair(fetch)

        fetch.assert_called_once_with("2026-12-30", "2026-12-31")
        self.assertTrue(pd.isna(self.long["Close"].iloc[-1]))
        self.assertEqual(result["Close"].iloc[-1], self.dated["Close"].iloc[0])
        self.assertEqual(corrections[0]["source_as_of"], "2026-12-30")
        self.assertEqual(corrections[0]["quote_as_of"], "2026-12-30T14:05:27+01:00")
        returns = m.calculate_period_returns(result, self.ticker, self.meta, self.stamp)
        m.attach_history_corrections(returns, corrections)
        self.assertIsNotNone(m.valid_period_returns(returns, self.ticker, self.stamp))

    def test_repairs_paris_and_amsterdam_short_session_from_dated_daily_close(self):
        for day in (24, 31):
            session = f"2026-12-{day}"
            next_day = (date.fromisoformat(session) + timedelta(days=1)).isoformat()
            self.stamp = f"{next_day}T07:46:30+01:00"
            for ticker, exchange, name, zone, close_time in (
                ("CS.PA", "PAR", "Paris", "Europe/Paris", "14:01:27"),
                ("NN.AS", "AMS", "Amsterdam", "Europe/Amsterdam", "14:00:01"),
            ):
                with self.subTest(day=day, ticker=ticker):
                    self.long.index = pd.date_range(end=session, periods=3, tz=zone)
                    self.dated.index = self.long.index[-1:]
                    self.ticker = ticker
                    self.meta.update(symbol=ticker, exchangeName=exchange, fullExchangeName=name,
                                     exchangeTimezoneName=zone, regularMarketTime=f"{session}T{close_time}+01:00")
                    fetch = unittest.mock.Mock(return_value=(self.dated, self.meta))
                    result, corrections = self.repair(fetch)

                    fetch.assert_called_once_with(session, next_day)
                    self.assertTrue(pd.isna(self.long["Close"].iloc[-1]))
                    self.assertEqual(result["Close"].iloc[-1], self.dated["Close"].iloc[0])
                    self.assertEqual(corrections[0]["source_as_of"], session)
                    returns = m.calculate_period_returns(result, ticker, self.meta, self.stamp)
                    m.attach_history_corrections(returns, corrections)
                    self.assertIsNotNone(m.valid_period_returns(returns, ticker, self.stamp))

    def test_rejects_early_auction_observations_outside_xetra_year_end_window(self):
        self.stamp = "2026-12-31T07:46:30+01:00"
        for day, close_time, ticker, exchange, name, zone in (
            (30, "14:04:59", "ALV.DE", "GER", "XETRA", "Europe/Berlin"),
            (30, "14:10:01", "ALV.DE", "GER", "XETRA", "Europe/Berlin"),
            (30, "17:35:00", "ALV.DE", "GER", "XETRA", "Europe/Berlin"),
            (29, "14:05:27", "ALV.DE", "GER", "XETRA", "Europe/Berlin"),
            (30, "14:05:27", "CS.PA", "PAR", "Paris", "Europe/Paris"),
        ):
            with self.subTest(day=day, close_time=close_time, ticker=ticker):
                session = f"2026-12-{day}"
                self.long.index = pd.date_range(end=session, periods=3, tz=zone)
                self.ticker = ticker
                self.meta.update(symbol=ticker, exchangeName=exchange, fullExchangeName=name,
                                 exchangeTimezoneName=zone, regularMarketTime=f"{session}T{close_time}+01:00")
                fetch = unittest.mock.Mock()
                result, corrections = self.repair(fetch)
                self.assertIs(result, self.long)
                self.assertEqual(corrections, [])
                fetch.assert_not_called()

    def test_rejects_yahoo_quotes_outside_the_published_euronext_short_session_window(self):
        self.stamp = "2027-01-02T07:46:30+01:00"
        self.ticker = "CS.PA"
        for session, close_time in (("2026-12-30", "14:00:14"), ("2026-12-31", "13:59:59"),
                                    ("2026-12-31", "14:05:01"), ("2026-12-31", "17:35:00"),
                                    ("2027-01-01", "14:00:14")):
            with self.subTest(session=session, close_time=close_time):
                self.long.index = pd.date_range(end=session, periods=3, tz="Europe/Paris")
                self.meta.update(symbol=self.ticker, exchangeName="PAR", fullExchangeName="Paris",
                                 exchangeTimezoneName="Europe/Paris", regularMarketTime=f"{session}T{close_time}+01:00")
                fetch = unittest.mock.Mock()
                result, corrections = self.repair(fetch)
                self.assertIs(result, self.long)
                self.assertEqual(corrections, [])
                fetch.assert_not_called()

    def test_repairs_a_nasdaq_close_before_todays_empty_bar(self):
        self.ticker = "GOOGL"
        self.long.index = self.long.index.tz_localize(None).tz_localize("America/New_York")
        self.long.loc[pd.Timestamp("2026-12-08", tz="America/New_York")] = [float("nan"), 0.0, 0.0]
        self.dated.index = self.dated.index.tz_localize(None).tz_localize("America/New_York")
        self.meta.update(symbol=self.ticker, exchangeName="NMS", fullExchangeName="NasdaqGS",
                         exchangeTimezoneName="America/New_York", currency="USD",
                         regularMarketTime=datetime.fromisoformat("2026-12-07T16:00:01-05:00"))
        fetch = unittest.mock.Mock(return_value=(self.dated, self.meta))
        result, corrections = self.repair(fetch)
        fetch.assert_called_once_with(*self.span)
        self.assertEqual(result["Close"].iloc[-2], self.dated["Close"].iloc[0])
        self.assertTrue(pd.isna(result["Close"].iloc[-1]))
        self.assertEqual(corrections[0]["exchange_code"], "NMS")
        time_before_close = {**self.meta, "regularMarketTime": "2026-12-07T15:59:59-05:00"}
        fetch.reset_mock()
        untouched, rejected = c.repair_yahoo_dated_close(
            self.long, self.ticker, history_metadata=time_before_close, retrieved_at=self.stamp, fetch_day=fetch)
        self.assertIs(untouched, self.long)
        self.assertFalse(rejected)
        fetch.assert_not_called()

    def test_rejects_mismatched_listings_dates_quotes_or_corporate_actions(self):
        for frame, metadata in (
            (self.dated, {**self.meta, "currency": "USD"}),
            (self.dated, {**self.meta, "regularMarketTime": "2026-12-07T17:30:00+01:00"}),
            (self.dated.assign(Close=471.5), self.meta),
            (self.dated.assign(Dividends=1), self.meta),
            (self.dated.shift(1, freq="D"), self.meta),
        ):
            with self.subTest(metadata=metadata, frame=frame):
                result, corrections = self.repair(lambda *_: (frame, metadata))
                self.assertIs(result, self.long)
                self.assertEqual(corrections, [])

    def test_leaves_published_closes_and_today_alone(self):
        fetch = unittest.mock.Mock()
        self.long.loc[self.long.index[-1], "Close"] = 471.6
        self.assertEqual(self.repair(fetch)[1], [])
        self.long.loc[self.long.index[-1], "Close"] = float("nan")
        self.stamp = "2026-12-07T16:00:00+01:00"
        self.assertEqual(self.repair(fetch)[1], [])
        fetch.assert_not_called()


class OfficialXetraCloseTests(unittest.TestCase):
    def test_only_repairs_the_matching_raw_history_without_a_cash_event(self):
        frame = pd.DataFrame(
            {"Close": [5.046, 5.024, 5.017, float("nan")], "Dividends": 0.0, "Stock Splits": 0.0},
            index=pd.to_datetime(["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"]).tz_localize("Europe/Berlin"),
        )
        metadata = dict(symbol="WINC.DE", exchangeName="GER", fullExchangeName="XETRA",
                        exchangeTimezoneName="Europe/Berlin", currency="EUR", dataGranularity="1d",
                        instrumentType="ETF")
        repair = lambda history, meta: c.repair_verified_xetra_close(
            history, "WINC.DE", history_metadata=meta, retrieved_at="2026-12-16T08:35:00+01:00")
        fixed, records = repair(frame, metadata)
        self.assertEqual(fixed["Close"].iloc[-1], 4.9325)
        self.assertEqual(records[0]["isin"], "IE000KJPDY61")
        self.assertEqual(records[0]["provider"], "Deutsche Börse Xetra")
        self.assertTrue(pd.isna(frame["Close"].iloc[-1]))
        self.assertEqual(repair(frame.assign(Dividends=1), metadata)[1], [])
        self.assertEqual(repair(frame.assign(Close=frame["Close"] * 2), metadata)[1], [])
        self.assertEqual(repair(frame, {**metadata, "currency": "USD"})[1], [])


    def test_recovers_both_missing_etf_sessions_on_the_verified_euro_basis(self):
        observations = {
            "QDVE.DE": ([39.225, 39.335, 41.745], [42.685, 42.96]),
            "LDGL.DE": ([9.65, 9.573, 9.689], [9.835, 9.81]),
            "WINC.DE": ([4.9325, 4.9125, 4.985], [5.068, 5.062]),
            "VDIV.DE": ([54.47, 53.93, 54.36], [55.11, 55.49]),
            "EXSH.DE": ([25.38, 25.215, 25.465], [25.815, 26.05]),
        }
        sessions = pd.date_range("2026-12-15", "2026-12-21", freq="B", tz="Europe/Berlin")
        for ticker, (overlap, expected) in observations.items():
            with self.subTest(ticker=ticker):
                frame = pd.DataFrame({"Close": [*overlap, float("nan"), float("nan")],
                                      "Dividends": 0.0, "Stock Splits": 0.0}, index=sessions)
                metadata = dict(symbol=ticker, exchangeName="GER", fullExchangeName="XETRA",
                                exchangeTimezoneName="Europe/Berlin", currency="EUR",
                                dataGranularity="1d", instrumentType="ETF")
                early, _ = c.repair_verified_xetra_close(
                    frame, ticker, history_metadata=metadata, retrieved_at="2026-12-21T23:59:00+01:00")
                self.assertTrue(early["Close"].iloc[-2:].isna().all())
                retrieved = "2026-12-22T09:55:00+01:00"
                fixed, records = c.repair_verified_xetra_close(
                    frame, ticker, history_metadata=metadata, retrieved_at=retrieved)
                self.assertEqual(list(fixed["Close"].iloc[-2:]), expected)
                self.assertEqual([r["source_as_of"] for r in records], ["2026-12-18", "2026-12-21"])
                self.assertTrue(all(r["evidence_retrieved_on"] == "2026-12-22" for r in records))
                self.assertTrue(frame["Close"].iloc[-2:].isna().all())
                for key in ("returns", "price_returns"):
                    price_only = key == "price_returns"
                    result = m.calculate_period_returns(fixed, ticker, metadata, retrieved, price_only=price_only)
                    self.assertEqual(result["as_of"], "2026-12-21")
                    self.assertAlmostEqual(result["periods"]["1d"]["value"], (expected[1] / expected[0] - 1) * 100, places=5)

    def test_repairs_consecutive_benchmark_gaps_only_after_the_official_close(self):
        frame = pd.DataFrame(
            {"Close": [126.945, 126.635, 126.275, float("nan"), float("nan"), float("nan")],
             "Dividends": 0.0, "Stock Splits": 0.0},
            index=pd.to_datetime(["2026-12-10", "2026-12-11", "2026-12-14",
                                  "2026-12-15", "2026-12-16", "2026-12-17"]).tz_localize("Europe/Berlin"),
        )
        metadata = dict(symbol="EUNL.DE", exchangeName="GER", fullExchangeName="XETRA",
                        exchangeTimezoneName="Europe/Berlin", currency="EUR", dataGranularity="1d",
                        instrumentType="ETF")
        early, _ = c.repair_verified_xetra_close(
            frame, "EUNL.DE", history_metadata=metadata, retrieved_at="2026-12-17T08:35:00+01:00")
        self.assertTrue(pd.isna(early["Close"].iloc[-1]))
        fixed, records = c.repair_verified_xetra_close(
            frame, "EUNL.DE", history_metadata=metadata, retrieved_at="2026-12-18T08:35:00+01:00")
        self.assertEqual(list(fixed["Close"].iloc[-3:]), [124.33, 124.045, 127.705])
        self.assertEqual(records[-1]["source_as_of"], "2026-12-17")
        self.assertEqual(records[-1]["isin"], "IE00B4L5Y983")


if __name__ == "__main__":
    unittest.main()
