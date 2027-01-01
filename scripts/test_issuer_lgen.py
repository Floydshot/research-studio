"""Regression checks for Legal & General's same-share London/Frankfurt units."""
from copy import deepcopy
from datetime import date
import unittest
from unittest.mock import patch

import issuer_lgen as lgen
import update_data as m


STAMP = "2027-01-01T12:05:00+01:00"
EVIDENCE = dict(
    retrieved_at="2027-01-01T12:04:59+01:00",
    quote_as_of="2026-12-30T12:33:53+00:00",
    fx_date="2026-12-30",
    gbp_per_eur=.83448,
    consensus=dict(as_of="2026-12-18", eps_pence=24.97, analysts=11, fiscal_year=2027),
    issued=dict(observed_at="2026-12-31T12:50:20+00:00", shares=5318037228),
    report_digests=lgen.REPORTS,
)
INFO = dict(symbol=lgen.TICKER, exchange="FRA", currency="EUR", financialCurrency="GBP",
            quoteType="EQUITY", regularMarketTime=1798634033)
STOCK = dict(isin=lgen.ISIN, price=3.729, currency="EUR", field_sources={"price": "live"})


class LegalGeneralTests(unittest.TestCase):
    def test_exact_quote_day_conversion_and_retained_results(self):
        facts = lgen.calculate_metrics(STOCK, INFO, EVIDENCE, STAMP)
        self.assertAlmostEqual(facts["current_pe"][0], 14.0690550072)
        self.assertAlmostEqual(facts["forward_pe"][0], 12.4620581498)
        self.assertAlmostEqual(facts["ps_ratio"][0], 1.49530497766)
        self.assertEqual(facts["ps_ratio"][1]["revenue_gbp"], 11_067_000_000)
        self.assertEqual(facts["current_pe"][1]["accounting_basis"], lgen.ACCOUNTING_BASIS)
        self.assertEqual(facts["forward_pe"][1]["label"], "Forward core operating P/E")
        reference = lgen.catalogue_reference()
        self.assertAlmostEqual(reference["hist_pe"], 12.1632868304)
        self.assertAlmostEqual(reference["hist_ps"], 1.3400276878)
        self.assertEqual([x["fiscal_year"] for x in reference["field_metadata"]["hist_pe"]["observations"]], [2024, 2025])

    def test_wrong_venue_fx_missing_report_or_stale_retrieval_cannot_confirm_multiples(self):
        for evidence, info in (
            ({**EVIDENCE, "fx_date": "2026-12-31"}, INFO),
            ({**EVIDENCE, "report_digests": {}}, INFO),
            (EVIDENCE, {**INFO, "symbol": "LGEN.L", "currency": "GBp", "exchange": "LSE"}),
            ({**EVIDENCE, "retrieved_at": "2027-01-01T10:00:00+01:00"}, INFO),
        ):
            with self.subTest(evidence=evidence, info=info), self.assertRaises(ValueError):
                lgen.calculate_metrics(STOCK, info, evidence, STAMP)
        stock = deepcopy(STOCK)
        stock.update(field_metadata={}, field_updated_at={})
        lgen.apply_valuation(stock, {}, INFO, None, STAMP)
        self.assertIsNone(stock["forward_pe"])
        self.assertIsNone(stock["ps_ratio"])
        self.assertEqual(stock["field_sources"]["ps_ratio"], "unavailable")
        self.assertIn("ps_ratio", m.required_refresh_fields({**stock, "ticker": "LGI.F"}, "universe"))

    def test_consensus_has_explicit_basic_operating_eps_pence_and_target_fiscal_year(self):
        row = ["Core Operating Earnings Per Share (pence)", "FY27 Consensus 24.97",
               "Low 24.30", "High 26.62", "Median 24.81", "Analyst count 11"]
        html = "<p>As of 18 December 2026</p><tr>" + "".join(f"<td>{x}</td>" for x in row) + "</tr>"
        self.assertEqual(lgen.parse_consensus(html, date(2027, 1, 1)), EVIDENCE["consensus"])
        for bad in (html.replace("FY27", "FY26"), html.replace("(pence)", "(GBP)"),
                    html.replace("24.97", "247.97")):
            with self.assertRaises(ValueError):
                lgen.parse_consensus(bad, date(2027, 1, 1))

    def test_reference_rates_have_to_match_the_frankfurt_quote_date(self):
        xml = b'<rates><cube time="2026-12-30"><rate currency="GBP" rate="0.83448"/></cube><cube time="2026-12-31"><rate currency="GBP" rate="0.833"/></cube></rates>'
        self.assertAlmostEqual(lgen.parse_quote_date_fx(xml, date(2026, 12, 30)), .83448)
        with self.assertRaises(ValueError):
            lgen.parse_quote_date_fx(xml, date(2027, 1, 1))

    def test_normal_universe_merge_preserves_issuer_forward_metadata(self):
        seed = next(s for s in m.build_seed_data()["security_universe"]["stocks"] if s["ticker"] == lgen.TICKER)
        payload = dict(info={**INFO, "regularMarketPrice": 3.729}, info_retrieved_at=STAMP,
                       lgen_valuation=EVIDENCE)
        with patch.object(m, "iso_now", return_value=STAMP):
            stock = m.merge_stock(seed, {}, payload, "universe", STAMP)
        self.assertEqual(stock["field_metadata"]["forward_pe"]["source_url"], lgen.CONSENSUS)
        self.assertEqual(stock["field_metadata"]["forward_pe"]["fact_type"], "core_operating_basic_eps_consensus")
        self.assertEqual(stock["field_sources"]["forward_pe"], "live")


if __name__ == "__main__":
    unittest.main()
