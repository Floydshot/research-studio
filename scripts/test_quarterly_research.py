import unittest

from issuer_quarterly import map_provider_tables
from quarterly_ir import discover, exhibit_features
from refresh_quarterly_research import apply_release, context_due, presentation_due


class QuarterlyResearchTests(unittest.TestCase):
    def test_press_uses_first_consolidated_quarter_and_true_units(self):
        data = b'''<html><body><h1>Northwind reports fourth quarter results</h1>
        <p>December 14, 2026</p><p>Management guidance for next quarter: EPS of $9.</p>
        <h2>Condensed Consolidated Statements of Operations</h2><p>In millions, except per share</p>
        <table><tr><th></th><th>Three Months Ended November 30,</th><th>Year Ended November 30,</th></tr>
          <tr><th></th><th>2026</th><th>2025</th></tr>
          <tr><td>Total revenues</td><td>$</td><td>12,500</td><td>9,600</td></tr>
          <tr><td>Cost of revenue</td><td>7,000</td><td>5,000</td></tr>
          <tr><td>Net income</td><td>(13)</td><td>8</td></tr>
          <tr><td>Diluted net income per share</td><td>(0.12)</td><td>0.15</td></tr>
        </table></body></html>'''
        result = exhibit_features(data, '2026-11-30', '2026-12-14')
        self.assertEqual(result['periodEnd'], '2026-11-30')
        self.assertEqual(result['metrics']['revenue'], 12_500_000_000)
        self.assertEqual(result['metrics']['netIncome'], -13_000_000)
        self.assertEqual(result['metrics']['dilutedEps'], -0.12)
        self.assertIsNone(exhibit_features(data, '2026-08-31', '2026-12-14'))

    def test_source_ready_report_replaces_the_month_end_alias(self):
        latest = {'quarters':[{'periodEnd':'2026-10-31', 'revenue':9_500_000_000,
                               'providerPeriodEnd':'2026-10-31'}]}
        event = {'periodEnd':'2026-10-24','releaseDate':'2026-11-12',
                 'metrics':{'revenue':10_000_000_000,'dilutedEps':1.14},
                 'sourceUrl':'https://ir.example.com/results/2026-q4'}
        self.assertTrue(apply_release(latest,event))
        self.assertEqual(len(latest['quarters']),1)
        self.assertEqual(latest['quarters'][0]['periodEnd'],'2026-10-24')
        self.assertEqual(latest['quarters'][0]['reportedAt'],'2026-11-12')
        self.assertFalse(apply_release(latest,{**event, 'periodEnd':'2027-01-24','metrics':{'revenue':10_000_000}}))

    def test_next_day_retry_and_new_period_without_earnings_window(self):
        old = {'calendar':{'windowStart':'2026-11-12','latestProviderPeriod':'2026-07-26'},
               'financialsCheckedAt':'2026-11-12T10:00:00+00:00',
               'quarters':[{'periodEnd':'2026-07-26'}]}
        self.assertTrue(context_due(old,{},'2026-11-13'))
        self.assertFalse(context_due(old,{},'2026-11-12'))
        self.assertTrue(context_due(old,{'latestProviderPeriod':'2026-10-24'},'2026-11-12'))

    def test_presentation_is_retried_after_financials_are_already_available(self):
        quarter = {'periodEnd':'2026-10-24','reportedAt':'2026-11-12'}
        report = {'quarters':[quarter],'quarterlyDocuments':[{'kind':'report','periodEnd':'2026-10-24'}]}
        self.assertTrue(presentation_due(report, [], '2026-11-13'))
        self.assertFalse(presentation_due(report, [], '2026-12-01'))
        self.assertFalse(presentation_due(report, [{'kind':'presentation','periodEnd':'2026-10-24'}], '2026-11-13'))

    def test_conference_call_page_matches_its_quarter_slides_only(self):
        page = 'https://ir.example.com/results/2026-q4'
        deck = 'https://ir.example.com/static-files/slides'
        other = 'https://ir.example.com/static-files/conference'
        payload = f"""<h1>Q4 2026 Earnings Conference Call</h1>
        <a href="{other}">Investor Day Presentation</a>
        <a href="{deck}">Earnings Slides</a>""".encode()

        def read(url, limit, timeout=5):
            return {page:payload,deck:b'%PDF-1.6'}[url]

        item, = discover(None, [page], '2026-10-24', 2026, 'Q4', None, read)
        self.assertEqual((item['url'],item['periodEnd'],item['kind']), (deck,'2026-10-24','presentation'))

    def test_operating_revenue_is_read_when_total_revenue_is_omitted(self):
        raw = {'quarterly':{'income':{'2026-10-31':{'OperatingRevenue':1000, 'DilutedEPS':-0.21,
                                                    'TotalOperatingIncomeAsReported':225, 'OperatingIncome':230}}}}
        row, = map_provider_tables(raw,'quarter','2026-12-01',[])
        self.assertEqual(row['revenue'],1000)
        self.assertEqual(row['operatingIncome'],225)
        self.assertEqual(row['dilutedEps'],-0.21)
        self.assertNotIn('reportedAt',row)


if __name__ == '__main__':
    unittest.main()
