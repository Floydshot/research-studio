"""Offline safety and field-selection checks for the official QDVE parser."""
from datetime import datetime, timezone
from html import escape
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from issuer_qdve import (FUND_NAME, ISIN, MAX_BYTES, SOURCE_URL,
                         _allowed_url, _OfficialRedirectHandler,
                         fetch_qdve_fundamentals, parse_qdve_fundamentals)

NOW = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
METHOD = ("Each holdings' P/E is the latest closing price divided by the latest 12 months' earnings per share. "
          "Negative earnings are excluded, extraordinary items are excluded, and P/E ratios over 60 are set to 60.")


def components():
    def point(name, value, **extra):
        return {"fullName": name, "name": name.rsplit(".", 1)[-1], "value": value, **extra}
    groups = {
        "fundHeader": [point("fundHeader.fundName.fundName", FUND_NAME),
                       point("fundHeader.fundName.productIsin", ISIN)],
        "keyFundFacts": [point("keyFundFacts.isin", ISIN),
                         point("keyFundFacts.baseCurrencyCode", "USD"),
                         point("keyFundFacts.useOfProfitsCode", "Accumulating"),
                         point("keyFundFacts.emeaMgt", 0.15),
                         point("keyFundFacts.domicile", "Ireland")],
        "fundamentalsAndRisk": [point("fundamentalsAndRisk.priceBook", 11.2),
                                point("fundamentalsAndRisk.priceEarnings", 30.38753,
                                      asOfDate=20261126, active=True, infoBubble=METHOD)],
    }
    return [{"componentId": name, "containersByNameMap": {"default": {
        "dataPointsByNameMap": {p["name"]: p for p in points}}}}
            for name, points in groups.items()]


def html(groups=None):
    # A deliberately tempting unrelated first P/E must never be selected.
    return '<p>P/E 999, ISIN XX</p>' + "".join(
        '<walrus-render-on-client componentprops="' + escape(json.dumps(c), quote=True)
        + '"></walrus-render-on-client>' for c in (groups if groups is not None else components()))


def field(groups, component, key):
    return next(g for g in groups if g["componentId"] == component)["containersByNameMap"]["default"]["dataPointsByNameMap"][key]


class QdveTests(unittest.TestCase):
    def test_exact_current_field_date_and_method(self):
        result = parse_qdve_fundamentals(html(), NOW)
        self.assertEqual(result["current_pe"], 30.38753)
        self.assertEqual(result["as_of"], "2026-11-26")
        self.assertEqual(result["isin"], ISIN)
        self.assertEqual(result["share_class_currency"], "USD")
        self.assertEqual(result["ter_percent"], 0.15)
        self.assertEqual(result["distribution_policy"], "accumulating")
        self.assertEqual(result["cash_distribution_yield"], 0)
        self.assertIsNone(result["historical_pe"])
        self.assertNotIn("forward_pe", result)
        self.assertEqual(result["retrieved_at"], NOW.isoformat(timespec="seconds"))

    def test_wrong_isin_in_either_required_component_rejected(self):
        for component, key in [("fundHeader", "productIsin"), ("keyFundFacts", "isin")]:
            groups = components()
            field(groups, component, key)["value"] = "IE00B4L5Y983"
            with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_wrong_name_currency_or_distribution_rejected(self):
        for component, key, value in [("fundHeader", "fundName", "Other Fund"),
                                      ("keyFundFacts", "baseCurrencyCode", "EUR"),
                                      ("keyFundFacts", "useOfProfitsCode", "Distributing")]:
            groups = components()
            field(groups, component, key)["value"] = value
            with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_missing_or_invalid_pe_never_uses_rendered_or_other_numbers(self):
        for value in (None, 0, -1, 61, True, "30.39", float("nan"), float("inf")):
            groups = components()
            item = field(groups, "fundamentalsAndRisk", "priceEarnings")
            item.update(value=value, formattedValue="30.39")
            with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_missing_stale_future_or_impossible_date_rejected(self):
        for value in (None, "20261126", 20261031, 20261130, 20260231, True):
            groups = components()
            field(groups, "fundamentalsAndRisk", "priceEarnings")["asOfDate"] = value
            with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_changed_or_missing_method_rejected(self):
        for value in (None, "Forward earnings estimate", METHOD.replace("over 60", "over 100")):
            groups = components()
            field(groups, "fundamentalsAndRisk", "priceEarnings")["infoBubble"] = value
            with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_missing_conflicting_or_malformed_components_rejected(self):
        groups = components()
        altered = json.loads(json.dumps(groups[-1]))
        field([altered], "fundamentalsAndRisk", "priceEarnings")["value"] = 25
        for document in (html(groups[:-1]), html(groups + [altered]),
                         '<walrus-render-on-client componentprops="{broken}">'):
            with self.assertRaises(ValueError): parse_qdve_fundamentals(document, NOW)

    def test_only_published_datapoints_not_config_accepted(self):
        groups = components()
        groups[-1]["componentConfig"] = groups[-1].pop("containersByNameMap")
        with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_inactive_or_misnamed_metric_rejected(self):
        for key, value in [("active", False), ("name", "forwardPE"), ("fullName", "other.priceEarnings")]:
            groups = components()
            field(groups, "fundamentalsAndRisk", "priceEarnings")[key] = value
            with self.assertRaises(ValueError): parse_qdve_fundamentals(html(groups), NOW)

    def test_single_bounded_fetch_and_completed_timestamp(self):
        called = []
        completed = datetime(2026, 11, 29, 12, 1, tzinfo=timezone.utc)
        clock = [NOW]
        def fetch(url):
            called.append(url)
            clock[0] = completed
            return html().encode()
        with patch("issuer_qdve._clock", side_effect=lambda value: value if value is not None else clock[0]):
            result = fetch_qdve_fundamentals(fetcher=fetch)
        self.assertEqual(called, [SOURCE_URL])
        self.assertEqual(result["retrieved_at"], completed.isoformat(timespec="seconds"))

    def test_oversized_wrong_type_and_naive_clock_rejected(self):
        for content in (b"x" * (MAX_BYTES + 1), html(), None):
            with self.assertRaises(ValueError): fetch_qdve_fundamentals(NOW, lambda url: content)
        with self.assertRaises(ValueError): fetch_qdve_fundamentals(datetime(2026, 11, 29), lambda url: b"")

    def test_source_and_redirect_validation(self):
        _allowed_url(SOURCE_URL)
        for url in ("http://www.ishares.com/uk/products/280510/fund", "https://evil.example/products/280510/fund",
                    "https://www.ishares.com/products/other/fund", SOURCE_URL + "#part",
                    "https://user@www.ishares.com/products/280510/fund", "https://www.ishares.com:444/products/280510/fund"):
            with self.assertRaises(ValueError): _allowed_url(url)
        with self.assertRaises(ValueError):
            _OfficialRedirectHandler().redirect_request(None, None, 302, "Found", {}, "https://evil.example/fund")


if __name__ == "__main__":
    unittest.main()
