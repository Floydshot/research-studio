import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from research_stock_requests import annual_observations, verified_listing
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
