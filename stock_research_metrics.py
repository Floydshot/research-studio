"""Recover specific missing vendor fields from dated SEC issuer filings."""

from datetime import date, datetime, timezone
import json
from urllib.request import Request, urlopen

AGENT = 'Research Studio 140447217+Floydshot@users.noreply.github.com'


def observations(facts, tag, unit, today):
    for row in facts.get(tag, {}).get('units', {}).get(unit, []):
        if (row.get('form') in {'10-Q','10-K','10-Q/A','10-K/A'} and row.get('filed','9999')<=today.isoformat()
                and type(row.get('val')) in (int,float) and row.get('end') and row.get('accn')):
            yield row


def trailing(facts, tag, unit, today):
    """Use a filed year or four contiguous quarters, never an annualized stub."""
    annual, quarters = {}, {}
    for row in sorted(observations(facts,tag,unit,today),key=lambda row:row['filed']):
        if not row.get('start'):
            continue
        start,end=date.fromisoformat(row['start']),date.fromisoformat(row['end'])
        days=(end-start).days
        if 320<=days<=390:
            annual[end]=row
        elif 70<=days<=105:
            quarters[end]=row
    ends=sorted(set(annual)|set(quarters))
    if not ends or not 0<=(today-ends[-1]).days<=150:
        return None
    end=ends[-1]
    if end in annual:
        return end,annual[end]['val'],[annual[end]]
    latest=[quarters[key] for key in sorted(quarters)[-4:]]
    if len(latest)!=4:
        return None
    for left,right in zip(latest,latest[1:]):
        if (date.fromisoformat(right['start'])-date.fromisoformat(left['end'])).days!=1:
            return None
    return end,sum(row['val'] for row in latest),latest


def recovered_metrics(facts, info, cik, checked):
    today=checked.date()
    stamp=checked.isoformat(timespec='seconds')
    source=f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json'
    result={}
    price=info.get('regularMarketPrice') or info.get('currentPrice')
    if info.get('currency')!='USD' or info.get('financialCurrency')!='USD' or not info.get('mostRecentQuarter'):
        return result
    period=datetime.fromtimestamp(info['mostRecentQuarter'],timezone.utc).date()

    def record(field,value,rows,method):
        result[field]={'value':value,'currency':'USD','as_of':period.isoformat(),'source_url':source,
                       'filing_ids':list(dict.fromkeys(row['accn'] for row in rows)),
                       'retrieved_at':stamp,'label':'US-GAAP · SEC','method':method}

    if info.get('trailingPE') is None and type(price) in (float,int) and price>0:
        earnings=trailing(facts,'EarningsPerShareDiluted','USD/shares',today)
        if earnings and earnings[0]==period and earnings[1]>0:
            record('current_pe',price/earnings[1],earnings[2],'Regulärer USD-Kurs / veröffentlichtes verwässertes US-GAAP-TTM-EPS je Stammaktie.')
    if info.get('returnOnEquity') is None:
        income=trailing(facts,'NetIncomeLoss','USD',today)
        equity=list(observations(facts,'StockholdersEquity','USD',today))
        recent=sorted((row for row in equity if row['end']==period.isoformat()),key=lambda row:row['filed'])
        opening=sorted((row for row in equity if 355<=(period-date.fromisoformat(row['end'])).days<=375),key=lambda row:row['filed'])
        if income and income[0]==period and recent and opening:
            denominator=(recent[-1]['val']+opening[-1]['val'])/2
            if denominator>0:
                record('roe',income[1]/denominator*100,[*income[2],opening[-1],recent[-1]],
                       'US-GAAP-TTM-Nettogewinn / durchschnittliches Eigenkapital der Stammaktionäre am Anfang und Ende des TTM-Zeitraums.')
    return result


def recover_from_sec(cik,info):
    if info.get('trailingPE') is not None and info.get('returnOnEquity') is not None:
        return {}
    request=Request(f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json',headers={'User-Agent':AGENT})
    with urlopen(request,timeout=10) as response:
        facts=json.load(response).get('facts',{}).get('us-gaap',{})
    return recovered_metrics(facts,info,cik,datetime.now(timezone.utc))
