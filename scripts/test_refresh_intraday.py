import json
from contextlib import redirect_stdout
from datetime import datetime
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import refresh_intraday

from refresh_intraday import confirmed_quote, market_due, merge_quotes, verified_eur_listing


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

    def test_benchmark_only_publish_preserves_current_stock_overlays(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'data.json'
            base = packet()
            base['refresh_batch']['completed_at'] = instant('07:31:00').isoformat()
            path.write_text(json.dumps(base), encoding='utf-8')
            published = json.loads(path.read_text(encoding='utf-8'))
            latest = quote_at('14:10:00')
            merge_quotes(published, {}, {'SAP.DE': latest}, instant('14:21:00'))
            with patch('sys.argv', ['refresh_intraday.py', str(path), '--fetch']), \
                    patch.object(refresh_intraday, 'market_due', return_value=False), \
                    patch.object(refresh_intraday, 'previous_public_data', return_value=published), \
                    redirect_stdout(StringIO()) as output:
                refresh_intraday.main()
            self.assertEqual(output.getvalue().splitlines()[-1], 'false')
            staged = json.loads(path.read_text(encoding='utf-8'))
            self.assertEqual(staged['portfolios'][0]['stocks'][0]['intraday_quote'], latest)
            self.assertEqual(staged['performance_refreshes'], published['performance_refreshes'])

    def test_eur_listing_keeps_native_stock_data_and_survives_daily_refresh(self):
        listing = dict(symbol='ABEA.DE', exchange='GER', venue='Xetra', isin='US02079K3059')
        meta = {'symbol': listing['symbol'], 'currency': 'EUR', 'instrumentType': 'EQUITY',
                'exchangeName': 'GER', 'regularMarketPrice': 273.25,
                'regularMarketTime': instant('09:12:00'),
                'currentTradingPeriod': {'regular': {'start': instant('08:00:00'), 'end': instant('16:30:00')}}}
        now = instant('09:20:00')
        closes = [(datetime.fromisoformat('2026-12-17'), 264.2), (instant('00:00:00'), 273.25)]
        fetched = verified_eur_listing(listing, meta, closes, now)
        self.assertEqual(fetched['eur_price_history']['rows'], [{'date': '2026-12-17', 'close': 264.2}])
        self.assertIsNone(verified_eur_listing(listing, dict(meta, exchangeName='FRA'), closes, now))
        self.assertIsNone(verified_eur_listing(listing, dict(meta, currency='USD'), closes, now))

        def native_packet(batch):
            data = packet(batch)
            data['portfolios'][0]['stocks'][0].update(ticker='GOOGL', currency='USD', price=282.49)
            return data

        first = native_packet('07:30:00')
        self.assertTrue(merge_quotes(first, {}, {}, now, {'GOOGL': listing}, {'GOOGL': fetched}))
        stock = first['portfolios'][0]['stocks'][0]
        self.assertEqual((stock['price'], stock['currency']), (282.49, 'USD'))
        self.assertEqual((stock['eur_quote']['price'], stock['eur_quote']['isin']), (273.25, listing['isin']))
        self.assertEqual(first['performance_refreshes'][0]['eur_quotes']['GOOGL'], [273.25, 'EUR', stock['eur_quote']['as_of'], 'ABEA.DE'])

        second = native_packet('14:32:00')
        self.assertFalse(merge_quotes(second, first, {}, instant('14:33:00'), {'GOOGL': listing}))
        self.assertEqual(second['portfolios'][0]['stocks'][0]['eur_quote'], stock['eur_quote'])
        self.assertFalse(merge_quotes(second, first, {}, instant('14:33:00'), {'GOOGL': dict(listing, symbol='ABEA.F')}))
        self.assertNotIn('eur_quote', second['portfolios'][0]['stocks'][0])


if __name__ == '__main__':
    unittest.main()
