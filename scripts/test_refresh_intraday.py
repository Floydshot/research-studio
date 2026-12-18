import unittest
from datetime import datetime

from refresh_intraday import confirmed_quote, market_due, merge_quotes


def instant(value):
    return datetime.fromisoformat('2026-12-18T' + value + '+00:00')


def packet(batch='07:30:00'):
    return {'refresh_batch': {'id': batch}, 'portfolios': [{'stocks': [
        {'ticker': 'SAP.DE', 'currency': 'EUR', 'price': 100, 'as_of': instant('07:00:00').isoformat(),
         'field_sources': {'price': 'live'}, 'current_pe': 20, 'refresh': {'status': 'live'}}]}]}


def quote_at(time, currency='EUR', price=110):
    return dict(currency=currency, price=price, as_of=instant(time).isoformat(), retrieved_at=instant('16:00:00').isoformat())


class IntradayRefreshTest(unittest.TestCase):
    def test_exchange_hours_and_weekends(self):
        self.assertTrue(market_due('EUR', instant('09:00:00')))
        self.assertFalse(market_due('USD', instant('09:00:00')))
        self.assertTrue(market_due('USD', instant('16:00:00')))
        self.assertFalse(market_due('EUR', datetime.fromisoformat('2026-12-19T10:00:00+00:00')))
        self.assertTrue(market_due('JPY', instant('01:00:00')))

    def test_quote_requires_matching_symbol_currency_and_regular_session(self):
        now = instant('14:20:00')
        meta = {'symbol': 'SAP.DE', 'currency': 'EUR', 'regularMarketPrice': 110,
                'regularMarketTime': instant('14:10:00').timestamp(),
                'currentTradingPeriod': {'regular': {'start': instant('08:00:00').timestamp(), 'end': instant('16:30:00').timestamp()}}}
        self.assertEqual(confirmed_quote(meta, 'SAP.DE', 'EUR', now)['price'], 110)
        formatted = dict(meta, regularMarketTime=instant('14:10:00'),
                         currentTradingPeriod={'regular': {'start': instant('08:00:00'), 'end': instant('16:30:00')}})
        self.assertEqual(confirmed_quote(formatted, 'SAP.DE', 'EUR', now)['price'], 110)
        self.assertIsNone(confirmed_quote(meta, 'SAP.DE', 'JPY', now))
        self.assertIsNone(confirmed_quote(meta, 'OTHER.DE', 'EUR', now))
        self.assertIsNone(confirmed_quote(dict(meta, regularMarketTime=instant('07:00:00').timestamp()), 'SAP.DE', 'EUR', now))

    def test_keep_daily_valuation_and_retain_latest_intraday_quote(self):
        latest = quote_at('14:10:00')
        first = packet()
        self.assertTrue(merge_quotes(first, {}, {'SAP.DE': latest}, instant('14:21:00')))
        second = packet()
        self.assertFalse(merge_quotes(second, first, {'SAP.DE': quote_at('14:00:00')}, instant('14:31:00')))
        stock = second['portfolios'][0]['stocks'][0]
        self.assertEqual((stock['price'], stock['current_pe'], stock['refresh']['status']), (100, 20, 'live'))
        self.assertEqual(stock['intraday_quote'], latest)
        self.assertEqual(len(second['performance_refreshes']), 1)
        self.assertEqual(second['performance_refreshes'][0]['quotes']['SAP.DE'][0], 110)
        third = packet('14:32:00')
        merge_quotes(third, second, {}, instant('14:33:00'))
        self.assertNotIn('intraday_quote', third['portfolios'][0]['stocks'][0])


if __name__ == '__main__':
    unittest.main()
