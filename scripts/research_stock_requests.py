"""Hosted stock admission. Only verified US common-stock references are emitted."""

import argparse
import base64
from datetime import date, datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from statistics import median, quantiles
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from scripts.issuer_stock_reports import exchange_directory, issuer_years
REGISTRY = ROOT / 'stock_research_catalog.json'
WORKER = 'https://research-studio.research-studio.workers.dev'
API = WORKER + '/api/projects/stock-research'
SEC_INDEX = 'https://www.sec.gov/files/company_tickers_exchange.json'
AGENT = 'Research Studio 140447217+Floydshot@users.noreply.github.com'
COMMON = re.compile(r'^[A-Z][A-Z0-9-]{0,9}$')
REVENUE = ('RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet')
PRICE_REFERENCE = 'Median of up to five recent fiscal year-ends with verified U.S. GAAP figures and USD closing prices.'


class EvidenceMissing(ValueError):
    pass


def get_json(url, *, token=None, body=None):
    headers = {'User-Agent': AGENT, 'Accept': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    if body is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(body).encode()
    with urlopen(Request(url, data=body, headers=headers), timeout=18) as response:
        return json.load(response)


def oidc():
    endpoint = urlsplit(os.environ['ACTIONS_ID_TOKEN_REQUEST_URL'])
    query = [(key,value) for key,value in parse_qsl(endpoint.query) if key!='audience']
    target = urlunsplit(endpoint._replace(query=urlencode([*query,('audience','research-studio-stock-requests')])))
    return get_json(target, token=os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN'])['value']


def name_key(name):
    if not isinstance(name,str):
        return ''
    words = re.sub(r'[^a-z0-9]+', ' ', name.lower()).split()
    suffixes = {'company', 'corp', 'corporation', 'inc', 'incorporated', 'ltd', 'limited', 'plc', 'co'}
    while words and words[-1] in suffixes:
        words.pop()
    return ' '.join(words)


def index_rows(payload):
    return [dict(zip(payload['fields'], row)) for row in payload['data']]


def listing_matches(job, listing):
    ticker = name_key(listing['ticker'])
    name = name_key(listing['name'])
    requested = name_key(job['name'])
    hint = str(job.get('ticker') or '').strip().upper().replace('.', '-')
    return (not hint or hint == listing['ticker']) and requested in {
        ticker, name, f'{ticker} {name}', f'{name} {ticker}'
    }


def verified_listing(job, index):
    matches = [row for row in index if listing_matches(job, row)]
    if len(matches) != 1:
        return None
    listing = matches[0]
    if not COMMON.fullmatch(listing['ticker']) or listing['exchange'] not in {'Nasdaq','NYSE'}:
        return None
    # Multiple listed US classes under a single filer need class-level EPS and sales validation.
    return listing if sum(row['cik']==listing['cik'] for row in index)==1 else None


def facts_for(facts, tag, unit):
    return [row for row in facts.get(tag, {}).get('units', {}).get(unit, []) if row.get('form') in {'10-K','10-K/A'}
            and type(row.get('val')) in (int,float) and math.isfinite(row['val'])]


def annual_fact(rows, end, today, *, instant=False):
    latest = None
    for row in rows:
        if row.get('end')!=end or not row.get('filed') or row['filed']>today:
            continue
        start = row.get('start')
        if not instant and (not start or not 320<=(date.fromisoformat(end)-date.fromisoformat(start)).days<=390):
            continue
        if latest is None or row['filed']>latest['filed']:
            latest = row
    return latest


def market_observations(years, closes, today, cash_events=(), *, positive_only=False):
    cutoff = today-timedelta(days=365*5+150)
    result=[]
    for year in sorted(years,key=lambda row:row['fiscal_end']):
        end=year['fiscal_end']
        fiscal_end=date.fromisoformat(end)
        last=next(((day,px) for day,px in reversed(closes) if day<=end),None)
        if not (cutoff<=fiscal_end<today and last and
                0<=(fiscal_end-date.fromisoformat(last[0])).days<=5):
            continue
        earnings, revenue, shares = (year[field] for field in ('eps','revenue','shares'))
        if min(revenue,shares,last[1])<=0 or (positive_only and earnings<=0):
            continue
        cutoff_cash=(date.fromisoformat(last[0])-timedelta(days=365)).isoformat()
        result.append(dict(year,as_of=last[0],close=last[1],pe=last[1]/earnings if earnings>0 else None,
                           ps=last[1]*shares/revenue,
                           div_yield_pct=100*sum(cash for day,cash in cash_events if cutoff_cash<day<=last[0])/last[1]))
    return result[-5:]


def annual_observations(facts, closes, cik, today, cash_events=(), *, positive_only=True):
    eps=facts_for(facts,'EarningsPerShareDiluted','USD/shares')
    revenues=[facts_for(facts,tag,'USD') for tag in REVENUE]
    shares=facts_for(facts,'CommonStockSharesOutstanding','shares')
    if not shares:
        shares=facts_for(facts,'WeightedAverageNumberOfDilutedSharesOutstanding','shares')
    ends=sorted({row['end'] for row in eps if row.get('end')})
    years=[]
    checked=today.isoformat()
    def source(row):
        return f"https://www.sec.gov/Archives/edgar/data/{cik}/{row['accn'].replace('-','')}/{row['accn']}-index.htm"
    for end in ends:
        earnings=annual_fact(eps,end,checked)
        revenue=next((found for rows in revenues if (found:=annual_fact(rows,end,checked))),None)
        share_count=annual_fact(shares,end,checked,instant=True)
        if earnings and revenue and share_count:
            years.append(dict(fiscal_end=end,eps=earnings['val'],revenue=revenue['val'],shares=share_count['val'],
                              sources=list(dict.fromkeys(source(row) for row in (earnings,revenue,share_count)))))
    return market_observations(years,closes,today,cash_events,positive_only=positive_only)


@lru_cache(maxsize=1)
def sec_directory():
    return index_rows(get_json(SEC_INDEX))


@lru_cache(maxsize=1)
def listings_on_exchange():
    return exchange_directory()


def resolve_listing(job):
    try:
        index=sec_directory()
        listing=verified_listing(job,index)
        if listing:
            return dict(listing,source_url=SEC_INDEX)
        if any(listing_matches(job,row) for row in index):
            raise EvidenceMissing('SEC share-class or multi-class structure requires a separate review.')
    except (OSError, KeyError) as error:
        # Keep the fallback in the current job instead of queuing an identical SEC read.
        print(f'SEC-Verzeichnis nicht verfügbar ({type(error).__name__}); prüfe die Börsenliste.',flush=True)
    directory=listings_on_exchange()
    matches=[row for row in directory if listing_matches(job,row)]
    if len(matches)==1:
        listing=matches[0]
        if sum(name_key(row['name'])==name_key(listing['name']) for row in directory)==1:
            return listing
    raise EvidenceMissing('A unique U.S. common stock listing could not be verified with the SEC and exchange. Please provide the exchange, ISIN or issuer report.')


def comparable(samples, today):
    return sum(row['pe'] is not None for row in samples)>=3 and (
        today-date.fromisoformat(samples[-1]['fiscal_end'])).days<=550


def issuer_observations(listing, closes, today, payouts, *, website=None):
    cik=listing.get('cik')
    if cik:
        identity=f'https://data.sec.gov/submissions/CIK{cik:010d}.json'
        facts_url=f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json'
        try:
            issuer=get_json(identity)
            if issuer.get('sic') in {'6798','6799','6722','6726'} or listing['ticker'] not in issuer.get('tickers',[]):
                raise EvidenceMissing('Funds, REITs, BDCs and different SEC share classes require a separate valuation basis.')
            facts=get_json(facts_url).get('facts',{}).get('us-gaap',{})
            samples=annual_observations(facts,closes,cik,today,payouts,positive_only=False)
            if comparable(samples,today):
                return samples, facts_url, [listing['source_url'],identity], 'SEC XBRL and Yahoo closing prices'
        except (OSError, KeyError) as error:
            print(f'{listing["ticker"]}: SEC-Finanzdaten nicht verfügbar ({type(error).__name__}); prüfe Originalberichte.',flush=True)
    rows=issuer_years(listing,today,name_key,website=website)
    samples=market_observations(rows,closes,today,payouts)
    if comparable(samples,today):
        return samples, samples[-1]['sources'][0], [listing['source_url']], 'Original 10-K filings and Yahoo closing prices'
    fields='at least three fiscal years of positive diluted GAAP EPS, revenue and share counts on the same basis'
    raise EvidenceMissing(f'The SEC and reviewed 10-K filings lack {fields} or matching USD closing prices. Usable years: {len(samples)}.')


def research(listing):
    import yfinance as yf

    ticker=listing['ticker']
    instrument=yf.Ticker(ticker)
    info=instrument.get_info()
    if (info.get('symbol'),info.get('quoteType'),info.get('currency'),info.get('financialCurrency'),info.get('country')) != (ticker,'EQUITY','USD','USD','United States'):
        raise EvidenceMissing('The exchange and Yahoo do not clearly agree on the share class, U.S. listing or reporting currency.')
    industry=info.get('industry') or info.get('sector') or ''
    if re.search(r'(REIT|asset management|investment trust|business development)',industry,re.I):
        raise EvidenceMissing('Check NAV, distribution coverage or a sector-specific valuation for this stock.')
    history=instrument.history(period='6y',interval='1d',auto_adjust=False,actions=True,timeout=12)
    market=instrument.get_history_metadata()
    if (market.get('symbol'),market.get('currency'))!=(ticker,'USD') or history.empty:
        raise EvidenceMissing('Yahoo is missing USD closing prices for the exchange-verified listing.')
    if history['Stock Splits'].fillna(0).ne(0).any():
        raise EvidenceMissing('Reconstruct the historical SEC and price share basis after the split.')
    closes=sorted((dt.date().isoformat(),float(px)) for dt,px in history['Close'].dropna().items() if math.isfinite(px) and px>0)
    today=datetime.now(timezone.utc).date()
    payouts=[(dt.date().isoformat(),float(cash)) for dt,cash in history['Dividends'].dropna().items() if math.isfinite(cash) and cash>0]
    samples,source,identity_sources,provider=issuer_observations(listing,closes,today,payouts,website=info.get('website'))
    profitable=[row for row in samples if row['pe'] is not None]
    historical_pe=median(row['pe'] for row in profitable)
    historical_ps=median(row['ps'] for row in samples)
    maximum_pe=round(quantiles([row['pe'] for row in profitable],n=4,method='inclusive')[0],6)
    history_url=f'https://finance.yahoo.com/quote/{ticker}/history/'
    share_basis=f'{listing["exchange"]} {ticker} · U.S. common stock · USD'
    period=f'{samples[0]["fiscal_end"]} to {samples[-1]["fiscal_end"]}'
    meta=dict(reference_version=1,provider=provider,source_label='U.S. GAAP / prices',
              source_url=source,history_source_url=history_url,period=period,share_basis=share_basis,currency='USD',
              verified_at=today.isoformat())
    def reference(rows,method,**extra):
        return dict(meta,sample_count=len(rows),observations=rows,method=PRICE_REFERENCE+' '+method) | extra
    if not re.fullmatch(r"[\w &,/().’-]{2,100}",industry):
        raise EvidenceMissing('Industry classification could not be verified.')
    name=info.get('shortName') or listing['name']
    if not isinstance(name,str) or len(name)>160 or any(ord(char)<32 or char in '<>' for char in name):
        name=listing['name']
    ref=dict(ticker=ticker,name=name,cluster=industry,asset_type='stock',instrument_subtype='us_common_stock',
             exchange=listing['exchange'],currency='USD',quote_currency='USD',financial_currency='USD',share_basis=share_basis,
             identity_sources=identity_sources,hist_pe=historical_pe,hist_ps=historical_ps,
             hist_div=median(row['div_yield_pct'] for row in samples),
             field_metadata={
                 'hist_pe':reference(profitable,'Closing price divided by diluted annual GAAP EPS. Loss-making years are excluded.',comparable_to_current=True),
                 'hist_ps':reference(samples,'Closing price times reported common shares, divided by annual revenue. The issuer filing fallback uses diluted annual average shares.'),
                 'hist_div':reference(samples,'Actual trailing twelve-month cash distributions relative to the price.',source_label='U.S. cash dividends'),
             },
             buy_trigger=f'P/E at most {maximum_pe:.2f}× and forward P/E at most {historical_pe:.2f}×. P/S also at most {historical_ps:.2f}×.',
             buy_trigger_rationale='Proposed rule for '+name+': use the lower quartile of historical P/E as the current P/E ceiling. Historical median P/E and P/S serve as the limits for forward P/E and P/S to help account for high margins or temporary earnings peaks.',
             buy_trigger_sources=list(dict.fromkeys([source,history_url,*[u for row in samples for u in row['sources']]])),
             research_rule=dict(currency='USD',maximum_pe=maximum_pe,maximum_forward_pe=historical_pe,maximum_ps=historical_ps),
             logo_kind='symbol_monogram')
    if listing.get('cik'):
        ref['sec_cik']=listing['cik']
    return ref


def buy_ratings(items, batch):
    if not items:
        return {}
    javascript = """
const fs = require('node:fs');
const evaluate = require('./client/research-buy-rating.js');
const {items,batch} = JSON.parse(fs.readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(Object.fromEntries(items.map(stock=>[stock.ticker,evaluate(stock,batch)]))));
"""
    answer=subprocess.run(['node','-e',javascript],cwd=ROOT,input=json.dumps(dict(items=items,batch=batch)),
                          text=True,capture_output=True,check=True,timeout=15)
    return json.loads(answer.stdout)


def rating_note(rating):
    return f'Buy rating at publication: {rating["label"]}.'


def state(row, stage, *, ticker=None, detail=''):
    return dict(id=row['id'],stage=stage,ticker=ticker,detail=detail[:1700])


def stocks(payload):
    for group in [*payload['portfolios'],payload.get('security_universe',{})]:
        yield from group.get('stocks',[])


def active_security(stock):
    return stock.get('refresh',{}).get('status')=='live' and bool(stock.get('buy_trigger')) and (stock.get('hist_pe') or 0)>0 and (stock.get('hist_ps') or 0)>0


def read_json(path, default):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else default


def write_json(path, payload):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(payload,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf-8')


def run():
    token=oidc()
    try:
        jobs=get_json(API,token=token)
    except HTTPError as error:
        if error.code==401:
            def decode(part):
                return json.loads(base64.urlsafe_b64decode(part+'='*(-len(part)%4)))
            header,body,_=token.split('.')
            claims,header=decode(body),decode(header)
            audience=claims.get('aud')
            if not isinstance(audience,list):
                audience=[audience]
            now=datetime.now(timezone.utc).timestamp()
            check=dict(algorithm=header.get('alg')=='RS256',issuer=claims.get('iss')=='https://token.actions.githubusercontent.com',
                       audience='research-studio-stock-requests' in audience,repo=claims.get('repository')=='Floydshot/research-studio',
                       repo_id=str(claims.get('repository_id'))=='1429576660',ref=claims.get('ref')=='refs/heads/main',
                       workflow=(claims.get('workflow_ref') or claims.get('job_workflow_ref'))=='Floydshot/research-studio/.github/workflows/daily_update.yml@refs/heads/main',
                       dispatch=claims.get('event_name')=='workflow_dispatch',run=str(claims.get('run_id')).isdigit(),
                       clock=claims.get('nbf',now)<=now+30<claims.get('exp',0))
            print('Cloudflare intake OIDC checks: '+json.dumps(check))
        raise
    if not jobs:
        print('Cloudflare intake authenticated; no due requests.')
        return False
    data=read_json(ROOT/'data.json',{})
    catalog=read_json(REGISTRY,[])
    by_ticker={stock['ticker']:stock for stock in stocks(data)}
    try:
        published=get_json(WORKER+'/data.json?_refresh=stock-research')
    except (OSError,ValueError):
        get_json(API,token=oidc(),body=[retry_state(job,'The published catalog was unavailable for verification.') for job in jobs])
        return False
    live={stock['ticker']:stock for stock in stocks(published)}
    live_ratings=buy_ratings([stock for stock in live.values() if stock.get('research_rule')],published.get('refresh_batch'))
    updates=[]
    prepared=[]
    references={}

    for job in jobs:
        hint=(job.get('resolved_ticker') or job.get('ticker') or '').upper()
        name=name_key(job['name'])
        matches=[stock['ticker'] for stock in by_ticker.values() if listing_matches(job,stock) or
                 (not hint and name in {name_key(stock.get('isin')),name_key(stock.get('wkn'))})]
        existing=matches[0] if len(matches)==1 else None
        try:
            listing=resolve_listing(job) if not existing else None
            ticker=existing or listing['ticker']
            if ticker in live:
                rating=live_ratings.get(ticker)
                if job['stage']=='prepared' and (not active_security(live[ticker]) or not rating):
                    raise EvidenceMissing('Already in the live feed. An up-to-date buy rating is still pending.')
                status='live' if job['stage']=='prepared' else 'in_catalog'
                detail='Verified in the published catalog.'
                if rating:
                    detail+=' '+rating_note(rating)
                updates.append(state(job,status,ticker=ticker,detail=detail))
                continue
            if ticker not in by_ticker and ticker not in references:
                references[ticker]=research(listing)
            prepared.append((job,ticker))
        except EvidenceMissing as error:
            updates.append(retry_state(job,str(error)))
        except HTTPError as error:
            provider=urlsplit(error.url).hostname or 'Data source'
            updates.append(retry_state(job,f'{provider} returned HTTP {error.code}.'))
        except (OSError,ValueError,TypeError,KeyError) as error:
            updates.append(retry_state(job,f'Exchange or fundamental data could not be loaded ({type(error).__name__}).'))

    available={}
    blocked={}
    if references:
        available,blocked=stage_references(data,catalog,references)
    for job,ticker in prepared:
        if ticker in blocked:
            updates.append(retry_state(job,blocked[ticker],ticker=ticker))
        elif ticker in available:
            updates.append(state(job,'prepared',ticker=ticker,
                                 detail='Data is ready. Publication is being verified. '+rating_note(available[ticker])))
        elif ticker in by_ticker:
            rating=buy_ratings([by_ticker[ticker]],data.get('refresh_batch')).get(ticker)
            if rating and active_security(by_ticker[ticker]):
                updates.append(state(job,'prepared',ticker=ticker,detail='Publication is being checked again. '+rating_note(rating)))
            else:
                updates.append(retry_state(job,'The buy rating is no longer up to date.',ticker=ticker))
    get_json(API,token=oidc(),body=updates)
    return any(row['stage']=='prepared' for row in updates)


def retry_state(job, detail, *, ticker=None):
    return state(job,'retry' if job['attempts']<4 else 'needs_research',ticker=ticker,detail=detail)


def stage_references(data, catalog, references):
    write_json(REGISTRY,catalog+list(references.values()))
    accepted={}
    saved=False
    try:
        import update_data as market

        batch=data['refresh_batch']
        start=batch['started_at']
        universe=data['security_universe']
        seeds={row['ticker']:row for row in market.build_seed_data()['security_universe']['stocks']
               if row['ticker'] in references}
        def fetch(ticker):
            return market.fetch_ticker(ticker,timeout=40)
        with ThreadPoolExecutor(max_workers=min(len(references),4)) as pool:
            candidates=[market.merge_stock(seeds[ticker],{},payload,'universe',start)
                        for ticker,payload in zip(references,pool.map(fetch,references))]
        admission={'portfolios':[],'security_universe':{'stocks':candidates}}
        market.repair_incomplete_stocks(
            admission,seeds={('universe',ticker):seed for ticker,seed in seeds.items()},previous={},
            fetcher=fetch,merge_stock=market.merge_stock,finalize_refresh_batch=market.finalize_refresh_batch,
            started_at=start,max_rounds=1,budget_seconds=45)
        original=list(universe['stocks'])
        universe['stocks']=original+candidates
        completed=market.iso_now()
        market.finalize_refresh_batch(data,start,completed)
        ratings=buy_ratings(candidates,data['refresh_batch'])
        blocked={}
        for item in candidates:
            ticker=item['ticker']
            rating=ratings.get(ticker)
            if not active_security(item) or not item.get('simulation_ready') or not rating:
                fields=item.get('refresh',{}).get('missing_fields',[])
                blocked[ticker]='Still to verify: '+(', '.join(fields) or 'current, comparable inputs for the buy rating.')
                continue
            accepted[ticker]=rating
            item['initial_research_rating']=rating
            references[ticker]['initial_research_rating']=rating
        if accepted:
            universe['stocks']=original+[item for item in candidates if item['ticker'] in accepted]
            universe['expected_stock_count']=len(universe['stocks'])
            universe['status_counts']=dict(market.Counter(stock['source_status'] for stock in universe['stocks']))
            market.finalize_refresh_batch(data,start,completed)
            if data['data_mode']!='stale':
                data['data_mode']=data['refresh_batch']['status']
            market.atomic_write_json(ROOT/'data.json',data)
            saved=True
    finally:
        write_json(REGISTRY,catalog+[ref for ticker,ref in references.items() if saved and ticker in accepted])
    return accepted,blocked


def confirm():
    rows=get_json(API+'?prepared=1',token=oidc())
    if not rows:
        return
    payload=get_json(WORKER+'/data.json?_refresh=stock-research-confirm')
    expected={row['ticker'] for row in rows}
    live={stock['ticker']:stock for stock in stocks(payload) if stock['ticker'] in expected and active_security(stock)}
    ratings=buy_ratings(list(live.values()),payload.get('refresh_batch'))
    done=[dict(row,stage='live',detail='Confirmed in the published catalog. '+rating_note(ratings[row['ticker']]))
          for row in rows if ratings.get(row['ticker'])]
    if done:
        get_json(API,token=oidc(),body=done)
    if len(done)!=len(rows):
        print('::warning::Veröffentlichung oder Kaufrating noch nicht vollständig bestätigt. Offene Aufträge bleiben für den Retry erhalten.')
    for row in done:
        print(f"Live im Katalog: {row['ticker']} · {ratings[row['ticker']]['label']}")


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--confirm',action='store_true')
    if parser.parse_args().confirm:
        confirm()
    else:
        published=run()
        with open(os.environ['GITHUB_OUTPUT'],'a',encoding='utf-8') as output:
            output.write(f'publish={str(published).lower()}\n')
