"""Normalize attributed public financial statements and issuer exhibit identities."""

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import math
from pathlib import Path
import re
import runpy
from urllib.parse import unquote, urlsplit

from lxml import html

REFERENCE = runpy.run_path(str(Path(__file__).with_name('build-hp-filings.py')))
FLOWS = REFERENCE['FLOWS']
BALANCE = REFERENCE['BALANCE']
PER_SHARE = REFERENCE['PER_SHARE']

# Yahoo's normalized financial tables are supplemental. Do not equate GAAP
# profit with adjusted earnings, or adjusted operating cash with GAAP cash flow.
TABLE_FIELDS = {
    'income': {
        'revenue': ('TotalRevenue', 'OperatingRevenue'), 'costOfRevenue': ('CostOfRevenue',),
        'grossProfit': ('GrossProfit',), 'operatingIncome': ('TotalOperatingIncomeAsReported', 'OperatingIncome'),
        'incomeBeforeTax': ('PretaxIncome',), 'taxProvision': ('TaxProvision',),
        'netIncome': ('NetIncome',), 'dilutedEps': ('DilutedEPS',), 'basicEps': ('BasicEPS',),
        'dilutedShares': ('DilutedAverageShares',), 'researchAndDevelopment': ('ResearchAndDevelopment',),
        'sellingGeneralAndAdministrative': ('SellingGeneralAndAdministration',),
        'operatingExpenses': ('OperatingExpense',),
    },
    'balance': {
        'totalAssets': ('TotalAssets',), 'totalLiabilities': ('TotalLiabilitiesNetMinorityInterest',),
        'equity': ('TotalEquityGrossMinorityInterest', 'StockholdersEquity'),
        'cashAndEquivalents': ('CashAndCashEquivalents',),
        'marketableSecurities': ('OtherShortTermInvestments',), 'currentAssets': ('CurrentAssets',),
        'currentLiabilities': ('CurrentLiabilities',), 'accountsReceivable': ('AccountsReceivable',),
        'accountsPayable': ('AccountsPayable',), 'inventories': ('Inventory',), 'goodwill': ('Goodwill',),
        'propertyAndEquipment': ('NetPPE',), 'shortTermDebt': ('CurrentDebt',),
        'longTermDebt': ('LongTermDebt',), 'totalDebt': ('TotalDebt',),
        'sharesOutstanding': ('OrdinarySharesNumber',),
    },
    'cash': {
        'operatingCashFlow': ('OperatingCashFlow',), 'capitalExpenditures': ('CapitalExpenditure',),
        'investingCashFlow': ('InvestingCashFlow',), 'financingCashFlow': ('FinancingCashFlow',),
        'stockBasedCompensation': ('StockBasedCompensation',),
        'depreciationAndAmortization': ('DepreciationAndAmortization', 'DepreciationAmortizationDepletion'),
        'repurchases': ('RepurchaseOfCapitalStock',), 'dividendsPaid': ('CashDividendsPaid',),
    },
}
CASH_OUT = {'capitalExpenditures', 'repurchases', 'dividendsPaid'}
SEC_FORM = {'10-K','10-Q','10-K/A','10-Q/A','20-F','40-F','6-K','8-K'}
TICKER = re.compile(r'[A-Z0-9][A-Z0-9.-]{0,20}')
PERIOD_IN_FILENAME = re.compile(r'(?<!\d)(20\d\d[01]\d[0-3]\d)(?!\d)')


def day(value):
    try:
        if not isinstance(value, str) or not re.fullmatch(r'20\d\d-\d\d-\d\d', value):
            return None
        return date.fromisoformat(value)
    except ValueError:
        return None


def number(value):
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)


def listing_identity(value):
    return value.upper().replace('.', '-') if isinstance(value, str) else ''


def iso_epoch(value):
    if number(value) and 946684800 <= value <= 4102444799:
        return datetime.fromtimestamp(value, timezone.utc).date().isoformat()
    return None


def filings_for(symbol, archive):
    """Use only the exact issuer/accession directory identified by the listing feed."""
    filings = []
    for item in archive or ():
        if not isinstance(item, dict):
            continue
        form = item.get('type')
        filed = day(str(item.get('date')))
        uri = urlsplit(item.get('edgarUrl') or '')
        fields = re.fullmatch(r'/sec-filing/([^/]+)/([0-9]{10}-[0-9]{2}-[0-9]{6})_([0-9]+)', uri.path)
        if (form not in SEC_FORM or not filed or uri.scheme != 'https' or uri.netloc != 'finance.yahoo.com'
                or not fields or listing_identity(unquote(fields[1])) != listing_identity(symbol)):
            continue
        accession, cik = fields[2], int(fields[3])
        digits = accession.replace('-', '')
        prefix = f'/prod/sec-filings/{cik:010d}/{digits}/'
        attachments = {}
        for label, href in (item.get('exhibits') or {}).items():
            exhibit = urlsplit(href)
            if (exhibit.scheme != 'https' or exhibit.netloc != 'cdn.yahoofinance.com'
                    or not exhibit.path.startswith(prefix)):
                continue
            name = exhibit.path[len(prefix):]
            if not re.fullmatch(r'[A-Za-z0-9_.-]+\.(?:htm|html|pdf)', name) or '..' in name:
                continue
            attachments[label] = {'mirrorUrl':href,'sourceUrl':f'https://www.sec.gov/Archives/edgar/data/{cik}/{digits}/{name}'}
        primary = attachments.get(form)
        if not primary:
            continue
        filename = urlsplit(primary['sourceUrl']).path.rsplit('/',1)[-1]
        dates = [day(f'{value[:4]}-{value[4:6]}-{value[6:]}') for value in PERIOD_IN_FILENAME.findall(filename)]
        dates = [value for value in dates if value and timedelta(0) <= filed-value <= timedelta(days=155)]
        filings.append({'cik':cik,'accession':accession,'form':form,'filedAt':filed.isoformat(),
                        'dateInFilename':dates[0].isoformat() if len(dates)==1 and form.startswith('10-') else None,
                        'indexUrl':f'https://www.sec.gov/Archives/edgar/data/{cik}/{digits}/{accession}-index.html',
                        **primary,'attachments':attachments})
    counts = defaultdict(int)
    for row in filings:
        if row['form'] in ('10-K','10-Q','20-F','40-F'):
            counts[row['cik']] += 1
    if len(counts) != 1:
        return []
    [cik] = counts
    return sorted((row for row in filings if row['cik']==cik),key=lambda row: row['filedAt'],reverse=True)


def date_from_filing(value):
    value = ' '.join(value.replace('\u00a0',' ').split())
    if day(value):
        return value
    for fmt in ('%B %d, %Y', '%b %d, %Y', '%B %d %Y', '%m/%d/%Y'):
        try:
            return datetime.strptime(value,fmt).date().isoformat()
        except ValueError:
            pass
    return None


def extract_filing(payload, filing, ticker, quote_currency):
    """Read consolidated inline XBRL contexts from an original 10-K or 10-Q."""
    tree = html.fromstring(payload)
    tags, contexts, units = defaultdict(list), {}, {}
    for node in tree.iter():
        if not isinstance(node.tag,str):
            continue
        tag = node.tag.rsplit(':',1)[-1]
        key = node.get('id')
        if tag in ('nonnumeric','nonfraction'):
            tags[(node.get('name') or '').lower()].append(node)
        elif tag in ('context','unit') and key:
            details = defaultdict(list)
            for child in node.iterdescendants():
                if isinstance(child.tag,str):
                    details[child.tag.rsplit(':',1)[-1]].append(child.text_content().strip())
            if tag=='unit':
                units[key] = [str(x).lower().split(':')[-1] for x in details.get('measure',())]
            elif not any(details.get(dim) for dim in ('segment','scenario','explicitmember','typedmember')):
                contexts[key] = details

    def dei(name):
        values = {' '.join(node.text_content().split()) for node in tags['dei:'+name.lower()]}
        return next(iter(values)) if len(values)==1 else None

    period = date_from_filing(dei('DocumentPeriodEndDate') or '')
    document_cik = dei('EntityCentralIndexKey') or ''
    symbols = {listing_identity(node.text_content().strip()) for node in tags['dei:tradingsymbol']}
    if (not period or not document_cik.isdigit() or int(document_cik)!=filing['cik']
            or listing_identity(ticker) not in symbols or filing['form'] != dei('DocumentType')
            or not timedelta(0) <= day(filing['filedAt'])-day(period) <= timedelta(days=155)):
        raise ValueError(f'{ticker}: issuer, form or period could not be reconciled')

    fy = dei('DocumentFiscalYearFocus')
    fp = dei('DocumentFiscalPeriodFocus')
    fiscal_year = int(fy) if fy and fy.isdigit() else None
    periods = ('annual', 'quarter') if filing['form'].startswith('10-K') else ('quarter',)
    results = {}
    share_units = {
        'USD/shares':[quote_currency.lower(),'shares'], 'shares':['shares'], 'USD':[quote_currency.lower()],
    }

    def candidates(keys,unit,kind):
        wanted = share_units[unit]
        options = []
        for rank, concept in enumerate(keys):
            values = tags['us-gaap:'+concept.lower()]
            for node in values:
                ctx = contexts.get(node.get('contextref'))
                if not ctx or ctx.get('identifier') not in ([str(filing['cik'])],[str(filing['cik']).zfill(10)]):
                    continue
                if units.get(node.get('unitref'))!=wanted or node.get('xsi:nil') in ('true','1'):
                    continue
                end = (ctx.get('enddate') or ctx.get('instant') or [''])[0]
                start = (ctx.get('startdate') or [''])[0]
                if end!=period:
                    continue
                if kind=='balance':
                    if start:
                        continue
                    distance=0
                else:
                    if not day(start):
                        continue
                    duration=(day(end)-day(start)).days
                    target=365 if kind=='annual' else 91
                    distance=abs(duration-target)
                    if distance>22:
                        continue
                if node.get('format','').lower().split(':')[-1] in ('fixed-zero','numdash','zerodash'):
                    value=0.
                else:
                    text=''.join(node.text_content().split()).replace(',','')
                    if not re.fullmatch(r'\d+(?:\.\d+)?',text):
                        continue
                    value=float(text)*10**int(node.get('scale','0'))*(-1 if node.get('sign')=='-' else 1)
                if number(value):
                    options.append((rank,distance,value))
        if not options:
            return None
        best=min((rank,distance) for rank,distance,_ in options)
        unique={value for rank,distance,value in options if (rank,distance)==best}
        return next(iter(unique)) if len(unique)==1 else None

    for kind in periods:
        values = {key:candidates(concepts,'USD',kind) for key,concepts in FLOWS.items()}
        for key,concepts in BALANCE.items():
            values[key]=candidates(concepts,'shares' if key=='sharesOutstanding' else 'USD','balance')
        for key,(unit,concepts) in PER_SHARE.items():
            values[key]=candidates(concepts,unit,kind)
        values={key:value for key,value in values.items() if value is not None}
        if 'revenue' in values and values['revenue']>0:
            row={'periodEnd':period,'sourceUrl':filing['sourceUrl'],'filingDate':filing['filedAt'],
                 'fiscalYear':fiscal_year,'year':fiscal_year,
                 'period':f'Q{4 if fp=="FY" else fp[1]} {fiscal_year}' if fiscal_year and fp in ('FY','Q1','Q2','Q3') else None,
                 'periodType':'quarter' if kind=='quarter' else 'year','sourceBasis':'Issuer iXBRL',
                 **values}
            REFERENCE['ratios'](row)
            results[kind]=row
    return {'periodEnd':period,'fiscalYear':fiscal_year,'fiscalPeriod':fp,
            'name':dei('EntityRegistrantName'),'results':results}


def map_provider_tables(raw, kind, current_day, reports):
    merged={}
    frames=raw.get('yearly' if kind=='annual' else 'quarterly',{})
    for table,mapping in TABLE_FIELDS.items():
        for period,values in frames.get(table,{}).items():
            if not day(period) or period>current_day:
                continue
            record=merged.setdefault(period,{})
            for name, alternatives in mapping.items():
                value=next((values[key] for key in alternatives if number(values.get(key))),None)
                if value is not None:
                    record[name]=(-value if value < 0 and name in CASH_OUT else value)
    result=[]
    for period,metrics in sorted(merged.items()):
        if not 'revenue' in metrics or metrics['revenue']<=0:
            continue
        eligible = [r for r in reports if r['form'].startswith('10-K' if kind=='annual' else '10-')
                 and day(r.get('periodEnd') or r.get('dateInFilename')) and (
                     abs(day(r.get('periodEnd') or r['dateInFilename'])-day(period)).days<=8)]
        official=eligible[0] if len({r.get('periodEnd') or r.get('dateInFilename') for r in eligible})==1 else None
        actual=official.get('periodEnd') if official else None
        label_day=actual or period
        row={'periodEnd':label_day,'providerPeriodEnd':period,'periodType':'quarter' if kind=='quarter' else 'year',
             'year':int(label_day[:4]),'sourceBasis':'Yahoo Finance · standardisierte Abschlüsse',**metrics}
        if kind=='quarter':
            row['period']='Quartal bis '+label_day
        if official:
            row.update(sourceUrl=official['sourceUrl'],filingDate=official['filedAt'])
            exact=official.get('results',{}).get(kind)
            if exact:
                # The issue filing is authoritative for the fields it actually contains.
                row.update({name:value for name,value in exact.items() if value is not None})
                row['sourceBasis']='Issuer iXBRL + Yahoo Finance für nicht ausgewiesene Felder'
        REFERENCE['ratios'](row)
        result.append(row)
    for filing in reports:
        exact=filing.get('results',{}).get(kind)
        if exact and not any(abs(day(r['periodEnd'])-day(exact['periodEnd'])).days<=8 for r in result):
            result.append(exact)
    return sorted(result,key=lambda row:row['periodEnd'])


def display_name(value):
    if not isinstance(value,str):
        return ''
    # Provider casing is meaningful for abbreviations and mixed-case brands.
    return ' '.join(value.split())[:150]


def valid_public_https(value):
    if not isinstance(value,str):
        return False
    try:
        u=urlsplit(value)
        return bool(u.scheme=='https' and u.hostname and not u.username and not u.password and not u.port
                    and re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,20}',u.hostname))
    except ValueError:
        return False


def calendar(info, now, ticker):
    source=f'https://finance.yahoo.com/quote/{ticker}/'
    start=iso_epoch(info.get('earningsTimestampStart'))
    end=iso_epoch(info.get('earningsTimestampEnd'))
    recent=iso_epoch(info.get('mostRecentQuarter'))
    if start and end and now<=end and day(start)<=day(end)<=day(start)+timedelta(days=14):
        return {'windowStart':start,'windowEnd':end,'status':'estimated' if info.get('isEarningsDateEstimate') is not False
                else 'provider-listed','sourceUrl':source,'latestProviderPeriod':recent}
    return {'status':'unavailable','latestProviderPeriod':recent,'sourceUrl':source}


def attach_event(report,event):
    """Attach the verified event to one exact economic period."""
    if not day(event.get('periodEnd')) or not day(event.get('releaseDate')):
        return
    matches=[r for r in report['quarters'] if abs(day(r['periodEnd'])-day(event['periodEnd'])).days<=8]
    if len(matches)!=1:
        return
    row=matches[0]
    row.update(periodEnd=event['periodEnd'],reportedAt=event['releaseDate'],
               releaseTiming=event.get('timing'), releaseSource=event['sourceUrl'])
    if event.get('label'):
        row['period']=event['label']
    if event.get('webcastUrl'):
        row['webcastUrl']=event['webcastUrl']
