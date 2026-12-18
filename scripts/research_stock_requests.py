"""Hosted stock admission. Only verified US common-stock references are emitted."""

import argparse
import base64
from datetime import date, datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import sys
from statistics import median, quantiles
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
REGISTRY = ROOT / 'stock_research_catalog.json'
WORKER = 'https://research-studio.research-studio.workers.dev'
API = WORKER + '/api/projects/stock-research'
SEC_INDEX = 'https://www.sec.gov/files/company_tickers_exchange.json'
AGENT = 'Research Studio 140447217+Floydshot@users.noreply.github.com'
COMMON = re.compile(r'^[A-Z][A-Z0-9-]{0,9}$')
REVENUE = ('RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet')
PRICE_REFERENCE = 'Median der letzten bis zu fünf Geschäftsjahresenden mit belegten USD-Schlusskursen und US-GAAP-Berichtszahlen.'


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


def annual_observations(facts, closes, cik, today, cash_events=()):
    eps = facts_for(facts,'EarningsPerShareDiluted','USD/shares')
    revenues = [facts_for(facts,tag,'USD') for tag in REVENUE]
    shares = facts_for(facts,'CommonStockSharesOutstanding','shares')
    if not shares:
        shares = facts_for(facts,'WeightedAverageNumberOfDilutedSharesOutstanding','shares')
    cutoff = today-timedelta(days=365*5+150)
    ends = sorted({row['end'] for row in eps if row.get('end') and cutoff<=date.fromisoformat(row['end'])<today})
    result=[]
    for end in ends:
        e = annual_fact(eps,end,today.isoformat())
        if not e:
            continue
        revenue = next((found for rows in revenues if (found:=annual_fact(rows,end,today.isoformat()))),None)
        share_count=annual_fact(shares,end,today.isoformat(),instant=True)
        last=next(((day,px) for day,px in reversed(closes) if day<=end),None)
        if not last or (date.fromisoformat(end)-date.fromisoformat(last[0])).days>5 or not revenue or not share_count:
            continue
        if min(e['val'],revenue['val'],share_count['val'],last[1])<=0:
            continue
        source=lambda row:f"https://www.sec.gov/Archives/edgar/data/{cik}/{row['accn'].replace('-','')}/{row['accn']}-index.htm"
        result.append(dict(fiscal_end=end,as_of=last[0],close=last[1],eps=e['val'],revenue=revenue['val'],
                           shares=share_count['val'],pe=last[1]/e['val'],ps=last[1]*share_count['val']/revenue['val'],
                           div_yield_pct=100*sum(cash for day,cash in cash_events if (date.fromisoformat(last[0])-timedelta(days=365)).isoformat()<day<=last[0])/last[1],
                           sources=list(dict.fromkeys(source(row) for row in (e,revenue,share_count)))))
    return result[-5:]


def research(job, index, stock_data):
    import yfinance as yf

    listing=verified_listing(job,index)
    if listing is None:
        raise EvidenceMissing('Notierung über SEC-Emittentenverzeichnis nicht eindeutig: internationale Börsen-/Emittentenquelle oder ISIN und Handelsplatz erforderlich.')
    ticker,cik=listing['ticker'],listing['cik']
    for stock in stock_data:
        if stock['ticker']==ticker:
            return ticker,None
    identity=f'https://data.sec.gov/submissions/CIK{cik:010d}.json'
    issuer=get_json(identity)
    if issuer.get('sic') in {'6798','6799','6722','6726'} or ticker not in issuer.get('tickers',[]):
        raise EvidenceMissing('Spezialwert: Fonds-, REIT- oder BDC-Kennzahlen beim Emittenten prüfen; Standard-KGV ist als Regel ungeeignet.')
    facts_url=f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json'
    facts=get_json(facts_url).get('facts',{}).get('us-gaap',{})
    instrument=yf.Ticker(ticker)
    info=instrument.get_info()
    if (info.get('symbol'),info.get('quoteType'),info.get('currency'),info.get('financialCurrency'),info.get('country')) != (ticker,'EQUITY','USD','USD','United States'):
        raise EvidenceMissing('SEC und Yahoo stimmen bei Gattung, US-Notierung oder Berichtswährung nicht eindeutig überein.')
    history=instrument.history(period='6y',interval='1d',auto_adjust=False,actions=True,timeout=12)
    market=instrument.get_history_metadata()
    if (market.get('symbol'),market.get('currency'))!=(ticker,'USD') or history.empty:
        raise EvidenceMissing('USD-Schlusskurse für die SEC-geprüfte Notierung fehlen bei Yahoo.')
    if history['Stock Splits'].fillna(0).ne(0).any():
        raise EvidenceMissing('Historische SEC- und Kursaktienbasis nach Split separat rekonstruieren.')
    closes=[(dt.date().isoformat(),float(px)) for dt,px in history['Close'].dropna().items() if math.isfinite(px) and px>0]
    today=datetime.now(timezone.utc).date()
    payouts=[(dt.date().isoformat(),float(cash)) for dt,cash in history['Dividends'].dropna().items() if math.isfinite(cash) and cash>0]
    samples=annual_observations(facts,closes,cik,today,payouts)
    if len(samples)<3 or (today-date.fromisoformat(samples[-1]['fiscal_end'])).days>550:
        raise EvidenceMissing('Nach SEC-XBRL-Rekonstruktion fehlen mindestens drei vergleichbare, positive Geschäftsjahresendwerte für KGV und KUV. EPS, Umsatz und Aktienzahl in den Original-10-K prüfen.')
    previous=median(row['pe'] for row in samples)
    threshold=round(quantiles([row['pe'] for row in samples],n=4,method='inclusive')[0],6)
    history_url=f'https://finance.yahoo.com/quote/{ticker}/history/'
    share_basis=f'{listing["exchange"]} {ticker} · US-Stammaktie · USD'
    period=f'{samples[0]["fiscal_end"]} bis {samples[-1]["fiscal_end"]}'
    description=PRICE_REFERENCE+' KGV: Schlusskurs / verwässertes Jahres-EPS. KUV: Schlusskurs × berichtete Aktienzahl / Jahresumsatz; bei fehlendem Stichtagsbestand verwässerter Jahresdurchschnitt.'
    meta=dict(reference_version=1,provider='SEC-Emittentenberichte und Yahoo-Schlusskurse',source_label='US-GAAP · SEC / Kurse',
              source_url=facts_url,history_source_url=history_url,method=description,period=period,
              share_basis=share_basis,currency='USD',sample_count=len(samples),verified_at=today.isoformat(),observations=samples)
    sector=info.get('industry') or info.get('sector')
    if not isinstance(sector,str) or not re.fullmatch(r"[\w &,/().’-]{2,100}",sector):
        raise EvidenceMissing('Einordnung nach Branche nicht verifiziert.')
    name=info.get('shortName') or listing['name']
    if not isinstance(name,str) or len(name)>160 or any(ord(char)<32 or char in '<>' for char in name):
        name=listing['name']
    ref=dict(ticker=ticker,name=name,cluster=sector,asset_type='stock',instrument_subtype='us_common_stock',
             exchange=listing['exchange'],currency='USD',quote_currency='USD',financial_currency='USD',share_basis=share_basis,
             sec_cik=cik,identity_sources=[SEC_INDEX,identity],hist_pe=previous,hist_ps=median(row['ps'] for row in samples),
             hist_div=median(row['div_yield_pct'] for row in samples),
             field_metadata={'hist_pe':dict(meta,comparable_to_current=True),'hist_ps':meta,
                             'hist_div':dict(meta,source_url=history_url,method='Median der 12M-Barausschüttungen relativ zum Kurs an denselben Geschäftsjahresenden.')},
             buy_trigger=f'KGV höchstens {threshold:.2f}× (unteres Quartil der eigenen belegten Geschäftsjahresenden) und Forward-P/E höchstens {previous:.2f}× (eigener Median).',
             buy_trigger_rationale='Eigener Bewertungsabschlag als Vorschlag aus dokumentierten Jahresendmultiples. Kein Rücktest, kein Kursziel.',
             buy_trigger_sources=[facts_url,history_url],research_rule=dict(currency='USD',maximum_pe=threshold,maximum_forward_pe=previous),
             logo_kind='symbol_monogram')
    return ticker,ref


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
    live={stock['ticker'] for stock in stocks(get_json(WORKER+'/data.json?_refresh=stock-research'))}
    index=None
    updates=[]
    prepared=[]
    for job in jobs:
        hint=(job.get('resolved_ticker') or job.get('ticker') or '').upper()
        name=name_key(job['name'])
        matches=[stock['ticker'] for stock in by_ticker.values() if listing_matches(job, stock) or
                 (not hint and name in {name_key(stock.get('isin','')),name_key(stock.get('wkn',''))})]
        existing=matches[0] if len(matches)==1 else None
        if existing and existing in live:
            updates.append(state(job,'live' if job['stage']=='prepared' else 'in_catalog',ticker=existing,detail='Im ausgelieferten Katalog geprüft.'))
            continue
        if hint and hint in by_ticker and hint not in live and job.get('resolved_ticker')==hint:
            prepared.append((job,hint,None))
            continue
        try:
            if index is None:
                index=index_rows(get_json(SEC_INDEX))
            ticker,ref=research(job,index,by_ticker.values())
            if ref is None and ticker in live:
                updates.append(state(job,'in_catalog',ticker=ticker,detail='Im ausgelieferten Katalog geprüft.'))
            else:
                prepared.append((job,ticker,ref))
        except EvidenceMissing as error:
            updates.append(state(job,'retry' if job['attempts']<3 else 'needs_research',detail=str(error)))
        except HTTPError as error:
            provider=urlsplit(error.url).hostname or 'Datenquelle'
            updates.append(state(job,'retry' if job['attempts']<3 else 'needs_research',
                                 detail=f'{provider} lieferte HTTP {error.code}. Kein Eintrag veröffentlicht.'))
        except (OSError,ValueError,TypeError,KeyError) as error:
            updates.append(state(job,'retry' if job['attempts']<3 else 'needs_research',
                                 detail=f'SEC/Yahoo-Abruf prüfen ({type(error).__name__}). Kein Eintrag veröffentlicht.'))
    if updates:
        get_json(API,token=oidc(),body=updates)
    if not prepared:
        return False
    references={ticker:ref for _,ticker,ref in prepared if ref is not None and ticker not in by_ticker}
    outcomes=[]
    if references:
        write_json(REGISTRY,catalog+list(references.values()))
        import update_data as market

        try:
            result=market.build_live_data(data,fetcher=lambda ticker:market.fetch_ticker(ticker,timeout=35))
            confirmed={item['ticker'] for item in stocks(result) if item['ticker'] in references and active_security(item)}
        except Exception:
            write_json(REGISTRY,catalog)
            raise
        if confirmed:
            write_json(REGISTRY,catalog+[ref for ticker,ref in references.items() if ticker in confirmed])
            reserve=result['security_universe']
            reserve['stocks']=[stock for stock in reserve['stocks'] if stock['ticker'] not in references or stock['ticker'] in confirmed]
            reserve['expected_stock_count']=len(reserve['stocks'])
            reserve['status_counts']=dict(market.Counter(stock['source_status'] for stock in reserve['stocks']))
            repairs=result.get('refresh_repairs') or {}
            if isinstance(repairs.get('unresolved'),list):
                repairs['unresolved']=[row for row in repairs['unresolved'] if row.get('ticker') not in references or row.get('ticker') in confirmed]
            market.finalize_refresh_batch(result,result['last_attempted_at'])
            if result['data_mode']!='stale':
                result['data_mode']=result['refresh_batch']['status']
            market.capture_performance_refreshes(result,data)
            market.atomic_write_json(ROOT/'data.json',result)
        else:
            write_json(REGISTRY,catalog)
        outcome_by_ticker={item['ticker']:item for item in stocks(result)}
        for job,ticker,ref in prepared:
            if ref is not None and ticker not in confirmed:
                fields=outcome_by_ticker.get(ticker,{}).get('refresh',{}).get('missing_fields',[])
                outcomes.append(state(job,'retry' if job['attempts']<3 else 'needs_research',ticker=ticker,
                                      detail='Nach Vergleich und Refresh fehlen: '+(', '.join(fields) or 'bestätigte Bewertungsbasis')))
            else:
                outcomes.append(state(job,'prepared',ticker=ticker,detail='Daten bereit; Veröffentlichung wird geprüft.'))
    else:
        outcomes=[state(job,'prepared',ticker=ticker,detail='Veröffentlichung wird erneut geprüft.') for job,ticker,_ in prepared]
    get_json(API,token=oidc(),body=outcomes)
    return any(row['stage']=='prepared' for row in outcomes)


def confirm():
    rows=get_json(API+'?prepared=1',token=oidc())
    if not rows:
        return
    live={stock['ticker']:stock for stock in stocks(get_json(WORKER+'/data.json?_refresh=stock-research-confirm'))}
    done=[dict(row,stage='live',detail='Bestätigt im ausgelieferten Katalog.') for row in rows
          if row['ticker'] in live and active_security(live[row['ticker']])]
    if done:
        get_json(API,token=oidc(),body=done)
    if len(done)!=len(rows):
        print('::warning::Veröffentlichung noch nicht vollständig bestätigt. Offene Aufträge bleiben für den Retry erhalten.')
    for row in done:
        print(f"Live im Katalog: {row['ticker']}")


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--confirm',action='store_true')
    if parser.parse_args().confirm:
        confirm()
    else:
        published=run()
        with open(os.environ['GITHUB_OUTPUT'],'a',encoding='utf-8') as output:
            output.write(f'publish={str(published).lower()}\n')
