"""Publish current-session quotes alongside the verified daily market snapshot."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timezone
import json
import math
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from refresh_due import BERLIN, instant

PAGES_DATA = 'https://floydshot.github.io/research-studio/data.json'
EUR_LISTINGS = Path(__file__).with_name('eur-listings.json')
SESSIONS = {
    'EUR': ('Europe/Berlin', time(9), time(17, 45)),
    'CHF': ('Europe/Zurich', time(9), time(17, 45)),
    'USD': ('America/New_York', time(9, 30), time(16, 15)),
    'JPY': ('Asia/Tokyo', time(9), time(15, 45)),
    'SGD': ('Asia/Singapore', time(9), time(17, 15)),
}


def stocks(data):
    for group in [*data.get('portfolios', []), data.get('security_universe') or {}]:
        yield from group.get('stocks', [])


def market_due(currency, now):
    session = SESSIONS.get(currency)
    if not session:
        return False
    zone, start, end = session
    local = now.astimezone(ZoneInfo(zone))
    return local.weekday() < 5 and start <= local.time() <= end


def provider_epoch(value):
    if isinstance(value, datetime) and value.tzinfo is not None:
        value = value.timestamp()
    return value if type(value) in (float, int) and math.isfinite(value) else None


def confirmed_quote(meta, ticker, currency, now):
    if (meta.get('symbol'), meta.get('currency')) != (ticker, currency):
        return None
    price = meta.get('regularMarketPrice')
    epoch = provider_epoch(meta.get('regularMarketTime'))
    session = (meta.get('currentTradingPeriod') or {}).get('regular') or {}
    start, end = provider_epoch(session.get('start')), provider_epoch(session.get('end'))
    if type(price) not in (float, int) or None in (epoch, start, end):
        return None
    # Use the listing's regular session and the provider's observation time.
    # The margin after the close allows for providers with delayed quotes.
    if not 0 < price < float('inf') or not start <= epoch <= min(end + 60, now.timestamp()):
        return None
    observed = datetime.fromtimestamp(epoch, timezone.utc)
    zone = ZoneInfo(SESSIONS[currency][0])
    if observed.astimezone(zone).date() != now.astimezone(zone).date():
        return None
    return {'price': round(price, 6), 'currency': currency,
            'as_of': observed.isoformat(timespec='seconds'),
            'retrieved_at': now.isoformat(timespec='seconds')}


def fetch_quote(ticker, currency):
    import yfinance as yf

    try:
        meta = yf.Ticker(ticker).get_history_metadata()
        return confirmed_quote(meta, ticker, currency, datetime.now(timezone.utc))
    except Exception as exc:
        print(f'{ticker}: Kursabruf fehlgeschlagen ({type(exc).__name__})')
        return None


def fetch_eur_listing(listing):
    import yfinance as yf

    symbol = listing['symbol']
    try:
        ticker = yf.Ticker(symbol)
        history = ticker.history(period='5d', interval='1d', auto_adjust=False, timeout=12)
        meta = ticker.get_history_metadata()
        now = datetime.now(timezone.utc)
        return verified_eur_listing(listing, meta, history['Close'].items(), now)
    except Exception as exc:
        print(f'{symbol}: EUR-Kursabruf fehlgeschlagen ({type(exc).__name__})')
        return None


def verified_eur_listing(listing, meta, closes, now):
    if (meta.get('exchangeName') != listing['exchange']
            or meta.get('instrumentType') not in {'EQUITY', 'ETF'}):
        return None
    mark = confirmed_quote(meta, listing['symbol'], 'EUR', now)
    if not mark:
        return None
    quote = {**mark, **{key: listing[key] for key in ('symbol', 'venue', 'isin')}}
    quote_day = instant(mark['as_of']).astimezone(BERLIN).date()
    points = [dict(date=day.date().isoformat(), close=round(float(close), 4))
              for day, close in closes if day.date() < quote_day and 0 < close < float('inf')]
    return {'eur_quote': quote, 'eur_price_history': {'symbol': listing['symbol'],
            'currency': 'EUR', 'rows': points}}


def merge_eur_listing(stock, previous, fetched, listing, now):
    if not listing or stock.get('currency') == 'EUR' or (stock.get('isin') and stock['isin'] != listing['isin']):
        stock.pop('eur_quote', None)
        stock.pop('eur_price_history', None)
        return False
    prior = previous.get('eur_quote') or {}
    old_observation = instant(prior.get('as_of'))
    if ((prior.get('symbol'), prior.get('isin'), prior.get('currency')) != (listing['symbol'], listing['isin'], 'EUR')
            or not old_observation or old_observation > now
            or type(prior.get('price')) not in (int, float) or not 0 < prior['price'] < float('inf')):
        prior = {}
        old_observation = None
    current = (fetched or {}).get('eur_quote') or {}
    new_observation = instant(current.get('as_of'))
    changed = bool(new_observation and (old_observation is None or new_observation > old_observation
                   or (new_observation == old_observation and current['price'] != prior['price'])))
    source = fetched if changed else previous if prior else {}
    for key in ('eur_quote', 'eur_price_history'):
        if key in source:
            stock[key] = source[key]
        else:
            stock.pop(key, None)
    return changed


def previous_public_data(now):
    url = f'{PAGES_DATA}?intraday={int(now.timestamp())}'
    request = Request(url, headers={'Accept': 'application/json', 'Cache-Control': 'no-cache'})
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def newer(quote, stock):
    observed = instant(quote.get('as_of'))
    last = instant(stock.get('as_of'))
    return (quote.get('currency') == stock.get('currency') and observed is not None
            and (last is None or observed > last))


def merge_quotes(base, published, fetched, now, listings=None, fetched_eur=None):
    batch = base['refresh_batch']
    old_batch = published.get('refresh_batch') or {}
    same_batch = batch.get('id') == old_batch.get('id')
    day = now.astimezone(BERLIN).date().isoformat()
    if same_batch:
        prior = {stock['ticker']: stock['intraday_quote'] for stock in stocks(published)
                 if stock.get('intraday_quote')}
    else:
        prior = {}
    changed = False
    quotes, eur_quotes = {}, {}
    old_stocks = {stock['ticker']: stock for stock in stocks(published)}
    for stock in stocks(base):
        key = stock['ticker']
        if listings is not None:
            changed |= merge_eur_listing(stock, old_stocks.get(key, {}), (fetched_eur or {}).get(key), listings.get(key), now)
        candidate = fetched.get(key)
        last = prior.get(key)
        if candidate and newer(candidate, last or stock):
            quote = candidate
            changed = True
        else:
            quote = last
        if quote and newer(quote, stock):
            stock['intraday_quote'] = quote
        mark = stock.get('intraday_quote') or stock
        if mark.get('price') and mark.get('currency') and instant(mark.get('as_of')):
            if stock.get('intraday_quote') or stock.get('field_sources', {}).get('price') == 'live':
                quotes[key] = [mark['price'], mark['currency'], mark['as_of']]
        if eur := stock.get('eur_quote'):
            eur_quotes[key] = [eur['price'], 'EUR', eur['as_of'], eur['symbol']]

    snapshots = {item['date']: item for item in base.get('performance_refreshes', [])}
    for item in published.get('performance_refreshes', []):
        previous = snapshots.get(item['date'])
        if item['date'] < day or (same_batch and item['date'] == day):
            if previous is None or instant(item['retrieved_at']) > instant(previous['retrieved_at']):
                snapshots[item['date']] = item
    if changed:
        stamp = now.isoformat(timespec='seconds')
        fx = base.get('fx_rates') or {}
        snapshots[day] = dict(date=day, retrieved_at=stamp, quotes=quotes,
                              fx_as_of=fx.get('as_of'), fx_rates=fx.get('rates') or {})
        if eur_quotes:
            snapshots[day]['eur_quotes'] = eur_quotes
        base['intraday_updated_at'] = stamp
    elif same_batch and published.get('intraday_updated_at'):
        base['intraday_updated_at'] = published['intraday_updated_at']
    base['performance_refreshes'] = [snapshots[key] for key in sorted(snapshots)[-8:]]
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('--fetch', action='store_true')
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    base = json.loads(args.data.read_text(encoding='utf-8'))
    listings = json.loads(EUR_LISTINGS.read_text(encoding='utf-8'))
    eligible = {stock['ticker']: stock['currency'] for stock in stocks(base)
                if market_due(stock.get('currency'), now)} if args.fetch else {}
    eur_eligible = {}
    if args.fetch and market_due('EUR', now):
        eur_eligible = {
            stock['ticker']: listing for stock in stocks(base)
            if (listing := listings.get(stock['ticker'])) and stock.get('currency') != 'EUR'
            and stock.get('isin') in (None, '', listing['isin'])
        }
    # On a quote-only run never replace the live feed if reading it failed.
    try:
        published = previous_public_data(now)
    except (OSError, ValueError) as exc:
        print(f'Veröffentlichter Stand vorübergehend nicht erreichbar ({type(exc).__name__})')
        if args.fetch:
            print('unavailable')
            return
        published = {}
    old_batch = (published.get('refresh_batch') or {}).get('completed_at')
    base_batch = base['refresh_batch']['completed_at']
    if args.fetch and old_batch and instant(old_batch) > instant(base_batch):
        print('unavailable')
        return
    if eligible:
        with ThreadPoolExecutor(max_workers=4) as pool:
            marks = pool.map(fetch_quote, eligible, eligible.values())
        fetched = {ticker: mark for ticker, mark in zip(eligible, marks) if mark}
    else:
        fetched = {}
    fetched_eur = {}
    if eur_eligible:
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = pool.map(fetch_eur_listing, eur_eligible.values())
            fetched_eur = {ticker: result for ticker, result in zip(eur_eligible, results) if result}
    if args.fetch:
        print(f'Reguläre Börsensitzung: {len(fetched)} von {len(eligible)} abgerufenen Kursen bestätigt.')
        print(f'EUR-Notierungen: {len(fetched_eur)} von {len(eur_eligible)} abgerufenen Kursen bestätigt.')
    changed = merge_quotes(base, published, fetched, datetime.now(timezone.utc), listings, fetched_eur)
    # A benchmark-only publish still needs the validated carry-forward stock snapshot.
    args.data.write_text(json.dumps(base, ensure_ascii=False, allow_nan=False) + '\n', encoding='utf-8')
    print('true' if changed else 'false')


if __name__ == '__main__':
    main()
