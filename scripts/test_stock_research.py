import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from research_stock_requests import (annual_observations, issuer_observations, name_key, resolve_listing,
                                     verified_listing)
from scripts.issuer_stock_reports import exchange_directory, report_financials
from stock_research_metrics import recovered_metrics


def row(start,end,value,form='10-K',filed=None):
    return dict(start=start,end=end,val=value,form=form,filed=filed or str(int(end[:4])+1)+'-02-15',accn='00001-22-000001')


class StockResearchTests(unittest.TestCase):
    def test_listing_requires_unambiguous_name_and_share_class(self):
        rows=[dict(cik=1,ticker='ACME',name='Acme Inc.',exchange='Nasdaq')]
        self.assertEqual(verified_listing(dict(name='Acme'),rows)['ticker'],'ACME')
        self.assertIsNone(verified_listing(dict(name='Different',ticker='ACME'),rows))
        self.assertIsNone(verified_listing(dict(name='Acme'),rows+[dict(rows[0],ticker='ACMA')]))
        self.assertIsNone(verified_listing(dict(name='Acme'),[dict(rows[0],exchange='OTC')]))

    def test_annual_reference_uses_matching_price_eps_revenue_and_share_basis(self):
        last='2024-12-31'
        facts={
            'EarningsPerShareDiluted':{'units':{'USD/shares':[row('2024-01-01',last,5)]}},
            'RevenueFromContractWithCustomerExcludingAssessedTax':{'units':{'USD':[row('2024-01-01',last,2000)]}},
            'CommonStockSharesOutstanding':{'units':{'shares':[row(None,last,100)]}},
        }
        answer=annual_observations(facts,[('2024-12-30',100),('2025-01-02',999)],1,date(2025,5,1))
        self.assertEqual((answer[0]['pe'],answer[0]['ps'],answer[0]['as_of']),(20,5,'2024-12-30'))
        self.assertEqual(annual_observations(facts,[('2025-01-02',999)],1,date(2025,5,1)),[])

    def test_after_sec_403_exchange_and_original_report_are_sufficient(self):
        def files(url, limit):
            if url.endswith('nasdaqlisted.txt'):
                return (b'Symbol|Security Name|Test Issue|Financial Status|ETF\n'
                        b'MU|Micron Technology, Inc. - Common Stock|N|N|N\n'
                        b'BAD|Wrong Asset - Preferred Stock|N|N|N\n')
            raise HTTPError(url,503,'unavailable',None,BytesIO())
        failures=HTTPError('https://www.sec.gov/files/company_tickers_exchange.json',403,'blocked',None,BytesIO())
        with patch('research_stock_requests.sec_directory',side_effect=failures), patch(
            'research_stock_requests.listings_on_exchange',return_value=exchange_directory(files)
        ):
            listing=resolve_listing({'name':'micron technology MU'})
        self.assertEqual(listing['ticker'],'MU')
        self.assertNotIn('cik',listing)
        cover=('FORM 10-K For the fiscal year ended September 3, 2026 Micron Technology, Inc. '
               'Common Stock MU Nasdaq Global Select Market')
        statement="""Consolidated Statements of Operations
(In millions, except per share amounts)
September 3,
2026
August 28,
2025
August 29,
2024
Revenue $ 133,188 $ 37,378 $ 25,111
Earnings per share
Diluted 74.33 7.59 0.70
Number of shares used in per share calculations
Diluted 1,143 1,125 1,118
"""
        report=SimpleNamespace(pages=[SimpleNamespace(extract_text=lambda: cover),
                                     SimpleNamespace(extract_text=lambda: statement)])
        self.assertFalse(report_financials(report,dict(listing,ticker='MUN'),name_key,'issuer-pdf'))
        reports=report_financials(report,listing,name_key,'issuer-pdf')
        prices=[('2024-08-29',95.57),('2025-08-28',122),('2026-09-03',958.16)]
        with patch('research_stock_requests.issuer_years',return_value=reports):
            samples,source,_,provider=issuer_observations(listing,prices,date(2026,12,18),[])
        self.assertEqual((len(samples),source,provider),(3,'issuer-pdf','Original 10-K filings and Yahoo closing prices'))
        self.assertAlmostEqual(samples[-1]['pe'],958.16/74.33)
        self.assertAlmostEqual(samples[-1]['ps'],958.16*1143/133188)

    def test_sec_fallback_checks_freshness_and_listing(self):
        last='2025-12-31'
        facts={
            'EarningsPerShareDiluted':{'units':{'USD/shares':[row('2025-01-01',last,5)]}},
            'NetIncomeLoss':{'units':{'USD':[row('2025-01-01',last,100)]}},
            'StockholdersEquity':{'units':{'USD':[row(None,last,1100),row(None,'2024-12-31',900)]}},
        }
        when=datetime(2026,3,1,tzinfo=timezone.utc)
        info=dict(currency='USD',financialCurrency='USD',regularMarketPrice=120,
                  mostRecentQuarter=datetime(2025,12,31,tzinfo=timezone.utc).timestamp())
        answer=recovered_metrics(facts,info,1,when)
        self.assertEqual((answer['current_pe']['value'],answer['roe']['value']),(24,10))
        self.assertEqual(recovered_metrics(facts,dict(info,currency='JPY'),1,when),{})
        self.assertEqual(recovered_metrics(facts,info,1,datetime(2026,8,1,tzinfo=timezone.utc)),{})
        self.assertNotIn('roe',recovered_metrics(facts,dict(info,returnOnEquity=.18),1,when))
