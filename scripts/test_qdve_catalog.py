"""Public synthetic ETF fixtures: no providers, private portfolios or live calls."""
from copy import deepcopy
from datetime import datetime
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import update_data as m


START = "2026-11-29T18:00:00+01:00"
FETCH = "2026-11-29T18:00:01+01:00"
CHECK = "2026-11-29T18:00:02+01:00"
TICKER = "QDVE.DE"


def history():
    dates = pd.bdate_range("2015-12-03", "2026-11-27", tz="Europe/Berlin")
    prices = [10 * 1.1 ** ((day - dates[0]).days / 365.2425) for day in dates]
    frame = pd.DataFrame({field: prices for field in ("Open", "High", "Low", "Close", "Adj Close")}, index=dates)
    frame["Volume"] = 1000
    frame["Dividends"] = 0.0
    frame["Capital Gains"] = 0.0
    frame["Stock Splits"] = 0.0
    return frame


def info(currency="EUR"):
    return dict(symbol=TICKER, currency=currency, exchangeTimezoneName="Europe/Berlin",
                currentPrice=40.645, trailingPE=999, forwardPE=888, priceToSalesTrailing12Months=777,
                returnOnEquity=.2, dividendYield=.9,
                regularMarketTime=int(datetime.fromisoformat("2026-11-27T17:36:00+01:00").timestamp()),
                currentTradingPeriod={"regular": {"end": int(datetime.fromisoformat("2026-11-27T17:30:00+01:00").timestamp())}})


class CapturedPipe:
    def __init__(self):
        self.messages = []

    def send(self, value):
        self.messages.append(deepcopy(value))

    def close(self):
        pass

    def payload(self):
        result = {"warnings": []}
        for original in self.messages:
            message = deepcopy(original)
            result["warnings"].extend(message.pop("warnings", []))
            result.update(message)
        return result


class QdveCatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frame = history()
        with patch.object(m, "iso_now", return_value=CHECK):
            cls.seed_data = m.build_seed_data(datetime.fromisoformat(START))
            cls.seed = next(row for row in cls.seed_data["security_universe"]["stocks"] if row["ticker"] == TICKER)
            technicals, _ = m.calculate_technicals(cls.frame.tail(280))
            distributions, _ = m.calculate_distributions(cls.frame.tail(280))
            technicals.update(distributions, history_currency="EUR")
            cls.good = dict(info=info(), technicals=technicals, info_retrieved_at=FETCH,
                            history_retrieved_at=FETCH, warnings=[],
                            fundamentals=deepcopy(m.QDVE_FUNDAMENTALS_REFERENCE))
            cls.good["fundamentals"]["retrieved_at"] = FETCH
            cls.good["fundamentals"]["verified_at"] = FETCH
            cls.good.update(m.calculate_reserve_history_payload(cls.frame, TICKER, info(), FETCH))

    def merge(self, payload=None, previous=None):
        with patch.object(m, "iso_now", return_value=CHECK):
            return m.merge_stock(deepcopy(self.seed), deepcopy(previous or {}),
                                 deepcopy(self.good if payload is None else payload), "universe", START)

    def test_identity_is_backend_only_with_etf_seed_keys(self):
        self.assertIn(TICKER, m.RESERVE_TICKERS)
        self.assertIn(TICKER, m.ETF_TICKERS)
        self.assertIn("JEPQ", m.ETF_TICKERS)
        self.assertFalse(any(row["ticker"] == TICKER for group in self.seed_data["portfolios"] for row in group["stocks"]))
        self.assertEqual(self.seed_data["expected_stock_count"], sum(len(group["stocks"]) for group in m.PORTFOLIOS))
        self.assertEqual(self.seed["isin"], "IE00B3WJKG14")
        self.assertEqual(self.seed["wkn"], "A142N1")
        self.assertEqual(self.seed["quote_currency"], "EUR")
        self.assertEqual(self.seed["financial_currency"], "USD")
        self.assertEqual(self.seed["cluster"], "Technologie")
        self.assertTrue(self.seed["logo"]["data_uri"].startswith("data:image/svg+xml;base64,"))
        for field in m.ETF_NUMERIC_FIELDS:
            self.assertIsNone(self.seed[field])
            self.assertEqual(self.seed["field_sources"][field], "unavailable")
            self.assertIsNone(self.seed["field_updated_at"][field])
        for field in ("forward_pe", "ps_ratio", "roe", "div_yield"):
            self.assertEqual(self.seed["field_sources"][field], "not_applicable")
        self.assertIn("2021", str(self.seed["field_metadata"]["hist_pe"]["source_checks"]))
        self.assertIsNone(self.seed["hist_pe"])
        self.assertIsNone(self.seed["hist_ps"])
        self.assertIn("Median der historischen iShares-Stichtage", self.seed["buy_trigger"])

    def test_constituent_names_and_research_industries_preserve_listing_identity(self):
        stocks = {row['ticker']: row for row in self.seed_data['security_universe']['stocks']
                  if row.get('fund_constituent') == m.QDVE_ISIN}
        self.assertTrue(all(row.get('research_industry') for row in stocks.values()))
        for ticker, name, industry in (
            ('OKTA', 'Okta', 'Cyber Security'),
            ('MRVL', 'Marvell Technology', 'Semiconductors'),
            ('KLAC', 'KLA', 'Semiconductors'),
            ('DDOG', 'Datadog', 'Cloud & Data Infrastructure'),
            ('PLTR', 'Palantir', 'Enterprise Software'),
            ('DELL', 'Dell Technologies', 'Computer Hardware'),
            ('IBM', 'IBM', 'Cloud & Data Infrastructure'),
        ):
            with self.subTest(ticker=ticker):
                stock = stocks[ticker]
                self.assertEqual((stock['name'], stock['research_industry']), (name, industry))
                self.assertEqual(stock['isin'], m._QDVE_EQUITY_ISINS[ticker])
                self.assertEqual(stock['cluster'], 'Information Technology')
        self.assertIn('DATADOG INC CLASS A', stocks['DDOG']['aliases'])

    def test_verified_accumulation_has_zero_cash_without_fake_growth(self):
        growth = self.good["dividend_growth"]
        self.assertEqual(growth["status"], "no_dividend")
        self.assertIsNone(growth["rate_pct"])
        self.assertIsNone(growth["years"])
        self.assertIsNone(growth["start"])
        self.assertEqual(growth["end_annual_dividend"], 0)
        self.assertEqual(growth["projection_rate_pct"], 0)
        self.assertEqual(growth["cash_events"], [])
        self.assertEqual(growth["primary_source_url"], m.QDVE_SOURCE)
        self.assertIsNotNone(m.valid_dividend_growth(growth, TICKER, "EUR"))
        self.assertEqual(self.good["technicals"]["distributions_per_share_ttm"], 0)

    def test_missing_sparse_invalid_or_positive_cash_is_rejected(self):
        frames = [self.frame.drop(columns="Dividends"), self.frame.iloc[::10].copy(), self.frame.copy(), self.frame.copy(), self.frame.copy()]
        frames[2].iloc[-3, frames[2].columns.get_loc("Dividends")] = float("nan")
        frames[3].iloc[-3, frames[3].columns.get_loc("Dividends")] = .1
        frames[4].iloc[-3, frames[4].columns.get_loc("Capital Gains")] = .1
        for frame in frames:
            with self.subTest(rows=len(frame), columns=list(frame)):
                with self.assertRaises(ValueError):
                    m.calculate_dividend_growth(frame, TICKER, info(), FETCH)
        with self.assertRaises(ValueError):
            m.calculate_dividend_growth(self.frame, "UNCONFIRMED", info(), FETCH)
        forged = deepcopy(self.good["dividend_growth"])
        forged["years"] = 10
        self.assertIsNone(m.valid_dividend_growth(forged, TICKER, "EUR"))

    def test_price_total_returns_equal_and_ten_year_history_is_observed(self):
        total, price = self.good["returns"], self.good["price_returns"]
        self.assertEqual(total["currency"], "EUR")
        self.assertEqual(total["since"], "2015-12-03")
        self.assertIsNotNone(total["periods"]["10y"]["value"])
        self.assertAlmostEqual(total["periods"]["10y"]["value"], 10, places=6)
        for period in m.RETURN_PERIODS:
            self.assertEqual(total["periods"][period]["value"], price["periods"][period]["value"])
        self.assertEqual(price["basis"], "price_return")

    def empty_quote(self, date="2026-03-06"):
        frame = self.frame.copy()
        frame.loc[date, ["Open", "High", "Low", "Close", "Adj Close"]] = float("nan")
        frame.loc[date, "Volume"] = 0
        return frame

    def test_old_empty_accumulating_placeholder_has_exact_endpoint_return_without_imputation(self):
        frame = self.empty_quote()
        original = frame.copy(deep=True)
        payload = m.calculate_reserve_history_payload(frame, TICKER, info(), FETCH)
        pd.testing.assert_frame_equal(frame, original)
        self.assertEqual(payload["returns"]["history_omissions"]["dates"], ["2026-03-06"])
        self.assertTrue(payload["returns"]["history_omissions"]["no_price_imputation"])
        for basis in ("returns", "price_returns"):
            for period in m.RETURN_PERIODS:
                self.assertEqual(payload[basis]["periods"][period]["value"], self.good[basis]["periods"][period]["value"])
        self.assertIsNotNone(m.valid_period_returns(payload["returns"], TICKER, CHECK))
        self.assertIsNotNone(m.valid_price_returns(payload["price_returns"], TICKER, CHECK))
        cleaned, _ = m.prepare_accumulating_return_history(frame, TICKER)
        self.assertNotIn(pd.Timestamp("2026-03-06", tz="Europe/Berlin"), cleaned.index)
        pd.testing.assert_frame_equal(cleaned, frame.drop(pd.Timestamp("2026-03-06", tz="Europe/Berlin")))

    def test_partial_eventful_adjacent_and_recent_missing_quotes_remain_invalid(self):
        variants = []
        for field, value in (("Open", 22), ("Adj Close", 22), ("Volume", 1),
                             ("Dividends", .1), ("Capital Gains", .1), ("Stock Splits", 2)):
            frame = self.empty_quote()
            frame.loc["2026-03-06", field] = value
            variants.append(frame)
        frame = self.empty_quote()
        frame.loc["2026-03-05", ["Open", "High", "Low", "Close", "Adj Close"]] = float("nan")
        frame.loc["2026-03-05", "Volume"] = 0
        variants.extend([frame, self.empty_quote("2026-11-26")])
        for frame in variants:
            with self.subTest(variant=len(frame), values=frame.loc[frame["Close"].isna(), "Volume"].tolist()):
                cleaned, omissions = m.prepare_accumulating_return_history(frame, TICKER)
                self.assertIsNone(omissions)
                pd.testing.assert_frame_equal(cleaned, frame)
                payload = m.calculate_reserve_history_payload(frame, TICKER, info(), FETCH)
                self.assertIsNone(payload["returns"]["periods"]["10y"]["value"])
        untouched, omissions = m.prepare_accumulating_return_history(self.empty_quote(), "MSFT")
        self.assertIsNone(omissions)
        pd.testing.assert_frame_equal(untouched, self.empty_quote())

    def test_full_merge_is_ready_and_company_metrics_remain_inapplicable(self):
        original_seed, original_payload = deepcopy(self.seed), deepcopy(self.good)
        row = self.merge()
        self.assertEqual(self.seed, original_seed)
        self.assertEqual(self.good, original_payload)
        self.assertTrue(row["simulation_ready"])
        self.assertEqual(row["distribution_yield_ttm"], 0)
        self.assertEqual(row["dividend_annual"], 0)
        self.assertNotIn("issuer_snapshot", row)
        self.assertNotIn("buy_indicator", row)
        self.assertEqual(row["current_pe"], self.good["fundamentals"]["current_pe"])
        self.assertEqual(row["field_updated_at"]["current_pe"], FETCH)
        self.assertEqual(row["field_metadata"]["current_pe"]["as_of"], "2026-11-27")
        for field in ("forward_pe", "ps_ratio", "roe", "div_yield"):
            self.assertIsNone(row[field])
            self.assertEqual(row["field_sources"][field], "not_applicable")
        required = m.required_refresh_fields(row, "universe")
        self.assertNotIn("current_pe", required)
        self.assertNotIn("roe", required)
        self.assertIn("price_returns", required)
        result = dict(portfolios=[], security_universe=dict(stocks=[row]))
        m.finalize_refresh_batch(result, START, CHECK)
        self.assertEqual(row["refresh"]["status"], "live")

    def test_wrong_quote_currency_cannot_populate_or_convert_eur_fields(self):
        with self.assertRaises(ValueError):
            m.calculate_reserve_history_payload(self.frame, TICKER, info("USD"), FETCH)
        bad = deepcopy(self.good)
        bad["info"]["currency"] = "USD"
        bad["technicals"]["history_currency"] = "USD"
        for field in ("returns", "price_returns", "dividend_growth"):
            bad[field]["currency"] = "USD"
        row = self.merge(bad)
        self.assertIsNone(row["price"])
        self.assertIsNone(row["currency"])
        self.assertFalse(row["simulation_ready"])
        # A separately verified EUR history can still survive a bad info endpoint.
        bad["technicals"] = deepcopy(self.good["technicals"])
        repaired = self.merge(bad)
        self.assertEqual(repaired["currency"], "EUR")
        self.assertAlmostEqual(repaired["price"], self.good["technicals"]["history_price"], places=6)
        self.assertEqual(repaired["field_updated_at"]["currency"], FETCH)

    def test_fund_pe_provenance_validation_and_dated_fallback(self):
        source = deepcopy(self.good["fundamentals"])
        self.assertIsNotNone(m.valid_qdve_fundamentals(source, CHECK))
        for key, value in [("isin", "WRONG"), ("ticker", "IUIT.L"), ("current_pe", True),
                           ("current_pe", 0), ("current_pe", 61), ("source_url", "https://example.org/"),
                           ("as_of", "2026-12-01"), ("as_of", "2020-01-01"), ("method", ""),
                           ("retrieved_at", "2026-11-29T18:00:01"), ("retrieved_at", "2027-01-01T00:00:00Z")]:
            with self.subTest(field=key, value=value):
                broken = {**source, key: value}
                self.assertIsNone(m.valid_qdve_fundamentals(broken, CHECK))
        payload = deepcopy(self.good)
        payload["fundamentals"] = {**source, "isin": "WRONG"}
        row = self.merge(payload)
        self.assertEqual(row["current_pe"], m.QDVE_FUNDAMENTALS_REFERENCE["current_pe"])
        self.assertEqual(row["field_sources"]["current_pe"], "previous")
        self.assertEqual(row["field_updated_at"]["current_pe"], m.QDVE_FUNDAMENTALS_REFERENCE["retrieved_at"])

    def test_watchdog_failure_preserves_historical_timestamps_without_turning_green(self):
        first = self.merge()
        row = self.merge({}, first)
        self.assertTrue(row["simulation_ready"])
        for field in ("price", "sma200", "rsi14", "currency", *m.ETF_NUMERIC_FIELDS):
            self.assertEqual(row["field_updated_at"][field], first["field_updated_at"][field])
            self.assertEqual(row["field_sources"][field], "previous")
        for field in ("returns", "price_returns", "dividend_growth"):
            self.assertEqual(row[field]["retrieved_at"], first[field]["retrieved_at"])
            self.assertEqual(row[field]["source_status"], "previous")
        result = dict(portfolios=[], security_universe=dict(stocks=[row]))
        m.finalize_refresh_batch(result, START, CHECK)
        self.assertNotEqual(row["refresh"]["status"], "live")
        empty = self.merge({})
        self.assertFalse(empty["simulation_ready"])
        self.assertIsNone(empty["distribution_yield_ttm"])

    def worker(self, history_metadata=None, quote_currency="EUR"):
        calls = []
        frame = self.frame

        class Security:
            def __init__(self, ticker):
                self.ticker = ticker

            @property
            def info(self):
                return info(quote_currency)

            def get_history_metadata(self):
                return deepcopy(info() if history_metadata is None else history_metadata)

            def history(self, **kwargs):
                calls.append(deepcopy(kwargs))
                return frame.tail(280).copy() if kwargs["period"] == "1y" else frame.copy()

        provider = types.ModuleType("yfinance")
        provider.Ticker = Security
        issuer = types.ModuleType("issuer_qdve")
        issuer.SOURCE_URL = "https://example.test/issuer"
        issuer._network_fetch = lambda url: b"issuer fixture"
        issuer.fetch_qdve_fundamentals = lambda fetcher: deepcopy(self.good["fundamentals"])
        issuer.fetch_qdve_research = lambda document: {"isin": m.QDVE_ISIN}
        pipe = CapturedPipe()
        with patch.dict(sys.modules, {"yfinance": provider, "issuer_qdve": issuer}), patch.object(m, "iso_now", return_value=FETCH):
            m._fetch_worker(TICKER, pipe, 1)
        return pipe, calls

    def test_worker_requests_etf_cash_and_delivers_histories_before_optional_issuer_fetch(self):
        pipe, calls = self.worker()
        payload = pipe.payload()
        self.assertTrue(calls[0]["actions"])
        self.assertTrue(calls[0]["keepna"])
        self.assertEqual(payload["technicals"]["history_currency"], "EUR")
        self.assertEqual(payload["technicals"]["distributions_per_share_ttm"], 0)
        self.assertIn("returns", payload)
        self.assertIn("price_returns", payload)
        self.assertIn("fundamentals", payload)
        self.assertEqual(payload["etf_research"]["isin"], m.QDVE_ISIN)
        self.assertLess(next(i for i, msg in enumerate(pipe.messages) if "returns" in msg),
                        next(i for i, msg in enumerate(pipe.messages) if "fundamentals" in msg))

    def test_missing_history_currency_uses_verified_same_listing_info(self):
        pipe, _ = self.worker(history_metadata={"symbol": TICKER, "exchangeTimezoneName": "Europe/Berlin"})
        payload = pipe.payload()
        self.assertEqual(payload["technicals"]["history_currency"], "EUR")
        self.assertEqual(payload["technicals"]["distributions_per_share_ttm"], 0)
        self.assertIsNotNone(payload["technicals"]["sma200"])
        self.assertFalse(any("Handelswährung" in warning for warning in payload["warnings"]))

    def test_conflicting_or_entirely_missing_currency_remains_rejected(self):
        for metadata, quote_currency in [({"currency": "USD"}, "EUR"), ({}, None)]:
            with self.subTest(metadata=metadata, quote_currency=quote_currency):
                pipe, _ = self.worker(history_metadata=metadata, quote_currency=quote_currency)
                payload = pipe.payload()
                self.assertNotIn("technicals", payload)
                self.assertTrue(any("Handelswährung" in warning for warning in payload["warnings"]))


if __name__ == "__main__":
    unittest.main()
