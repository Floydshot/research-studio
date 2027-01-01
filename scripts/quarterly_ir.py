"""Read-only issuer document discovery with bounded public HTTPS requests."""

from datetime import timedelta
from html import unescape
import ipaddress
import re
import socket
from subprocess import TimeoutExpired, run
from threading import Lock
from time import monotonic, sleep
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit

from lxml import etree, html

from issuer_quarterly import day, date_from_filing, valid_public_https

AGENT = 'Research Studio 140447217+Floydshot@users.noreply.github.com'
CDN = re.compile(r's\d+\.q4cdn\.com|s\d+\.q4inc\.com|cdn\.yahoofinance\.com|www\.sec\.gov|data\.sec\.gov|d1io3yog0oux5\.cloudfront\.net')
EARNINGS = re.compile(r'earnings|quarterly results|financial results|quartalsergebnisse', re.I)
PRESENTATION = re.compile(r'presentation|slides|earnings deck|business update|präsentation', re.I)
PDF_ATTACHMENT = re.compile(r'\.pdf$|/static-files/|/download(?:s)?/|/releaseasset/', re.I)
REPORTS = re.compile(r'press release|financial results|quarterly report|results release|annual report|form 10-[qk]|earnings release', re.I)
_lock = Lock()
_next_slot = 0.


def public_address(url):
    if not valid_public_https(url):
        return False
    host = urlsplit(url).hostname
    return all(ipaddress.ip_address(record[4][0]).is_global
               for record in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM))


def read_public(url, limit, timeout=5):
    """Use a hard wall-time limit for public reads, including redirects and slow bodies."""
    global _next_slot
    origin = urlsplit(url).hostname
    deadline = monotonic() + timeout
    for _ in range(3):
        target = urlsplit(url).hostname
        if (not target or (target.removeprefix('www.') != origin.removeprefix('www.') and not CDN.fullmatch(target))
                or not public_address(url)):
            raise ValueError('Non-public or unverified IR address')
        with _lock:
            delay = max(0., _next_slot - monotonic())
            _next_slot = max(monotonic(), _next_slot) + .24
        if delay:
            sleep(delay)
        seconds = deadline - monotonic()
        if seconds <= 0:
            raise TimeoutError('IR request exceeded its time budget')
        try:
            result = run(['curl', '--disable', '--silent', '--show-error', '--compressed', '--proto', '=https',
                          '--max-time', str(seconds), '--max-filesize', str(limit), '--user-agent', AGENT,
                          '--write-out', '\n%{http_code}\t%{redirect_url}', '--', url],
                         capture_output=True, timeout=seconds+.25, check=False)
        except TimeoutExpired as error:
            raise TimeoutError('IR request exceeded its time budget') from error
        if result.returncode or b'\n' not in result.stdout:
            raise OSError('IR response could not be read')
        body, status = result.stdout.rsplit(b'\n', 1)
        code, address = status.decode('utf-8').split('\t', 1)
        if code=='200' and len(body)<=limit:
            return body
        if code in ('301','302','303','307','308') and address:
            url = address
        else:
            raise OSError(f'IR source returned HTTP {code}')
    raise OSError('IR redirect limit reached')


def links(blob, page):
    tree=html.fromstring(blob,base_url=page)
    rows=[]
    for node in tree.xpath('//a[@href]'):
        address=urlsplit(urljoin(page,node.get('href')))
        url=urlunsplit(address._replace(fragment=''))
        if not valid_public_https(url):
            continue
        label=' '.join((node.get('aria-label') or node.text_content()).split())
        contexts=[]
        for ancestor in list(node.iterancestors())[:5]:
            local=' '.join(ancestor.text_content().split())
            if 15<len(local)<=1050:
                contexts.append(local)
        rows.append((url,label,contexts))
    title=' '.join(tree.xpath('//title/text() | //h1/text()')[:5])[:470]
    return tree,title,rows


def issuer_links(website, page, entries):
    """IR section links exposed by the company's own public pages."""
    company=urlsplit(website).hostname or ''
    company=company.removeprefix('www.')
    origin=urlsplit(page).hostname
    result=[]
    for url,label,_ in entries:
        target=urlsplit(url).hostname or ''
        if (target == origin or target.removeprefix('www.')==company or target.endswith('.'+company)
                or re.fullmatch(r'[a-z0-9-]+\.gcs-web\.com',target)):
            path=urlsplit(url).path.lower()
            if re.search(r'quarterly.results|financial.results|earnings|events.and.presentations', label+' '+path,re.I):
                priority=0 if re.search(r'quarterly.results|financial.results',label+' '+path,re.I) else 1
            elif re.search(r'^investors?$|investor relations|investors?($|/)',label+' '+path,re.I):
                priority=2
            else:
                continue
            if url != page and not re.search(r'privacy|career|subscribe|login|search|\.pdf$',path):
                result.append((priority,url))
    return list(dict.fromkeys(url for _,url in sorted(result)))[:5]


def _period_matches(text, period, fiscal_year, fiscal_period, release_date=None):
    text=unescape(text).lower().replace('_',' ').replace('‑','-')
    actual=day(period)
    if actual:
        variants=(period,actual.strftime('%B %d, %Y').lower().replace(' 0',' '),actual.strftime('%b %d %Y').lower().replace(' 0',' '))
        if any(variant in text for variant in variants):
            return True
    when=day(release_date)
    if when and EARNINGS.search(text):
        if any(value in text for value in (release_date,when.strftime('%B %d, %Y').lower().replace(' 0',' '),
                                           when.strftime('%m / %d / %y'),when.strftime('%m/%d/%Y'))):
            return True
    if not fiscal_year or fiscal_period not in ('Q1','Q2','Q3','Q4','FY'):
        return False
    if fiscal_period=='FY':
        fiscal_period='Q4'
    ordinal={'Q1':'first','Q2':'second','Q3':'third','Q4':'fourth'}[fiscal_period]
    years=rf'(?:{fiscal_year}|{str(fiscal_year)[-2:]})'
    q=rf'(?:{fiscal_period}|{ordinal}\s+quarter)'
    return bool(re.search(rf"\b{q}\s*[-, '’]*\s*(?:fiscal\s*(?:year\s*)?|fy\s*)?{years}\b|\b(?:fy\s*)?{years}\s*[-, ]+{q}\b",text,re.I))


def _event_page_contexts(title, label, contexts, period, fiscal_year, fiscal_period, release_date):
    # A results page can list many events. Use the smallest matching result
    # block or an explicitly period-specific *earnings* page title.
    if EARNINGS.search(title) and _period_matches(title,period,fiscal_year,fiscal_period):
        return True
    if _period_matches(label,period,fiscal_year,fiscal_period):
        return True
    for context in contexts:
        if len(re.findall(r'\bQ[1-4]\b|\b(?:first|second|third|fourth) quarter\b',context,re.I))>2:
            continue
        if EARNINGS.search(context) and _period_matches(context,period,fiscal_year,fiscal_period,release_date):
            return True
    return False


def pdf_document(url, page, kind, period, label, read=read_public):
    if not valid_public_https(url) or not valid_public_https(page):
        return None
    target=urlsplit(url).hostname
    origin=urlsplit(page).hostname
    # An external link must point to a recognized issuer document CDN.
    if target!=origin and not CDN.fullmatch(target):
        return None
    try:
        # Keep the byte check bounded. The reader streams the verified original.
        send = read(url,18_000_000,timeout=12)
        if not send.startswith(b'%PDF-'):
            return None
    except (OSError,ValueError):
        return None
    return {'kind':kind,'format':'pdf','title':label[:100],'periodEnd':period,'url':url,'sourcePage':page}


def discover(website, configured, period, fiscal_year, fiscal_period, release_date, read=read_public):
    """Find an official deck only where the issuer confirms its period."""
    queue=list(dict.fromkeys([*configured,*([website] if valid_public_https(website) else [])]))
    seen=set()
    documented=[]
    while queue and len(seen)<6:
        page=queue.pop(0)
        if page in seen:
            continue
        seen.add(page)
        try:
            tree,title,entries=links(read(page,2_500_000),page)
        except (ValueError, OSError, etree.ParserError):
            continue
        links_to_period=[]
        for url,label,context in entries:
            if not _event_page_contexts(title,label,context,period,fiscal_year,fiscal_period,release_date):
                continue
            href=unquote(urlsplit(url).path)
            excluded = re.search(r'capital markets day|investor day|prepared remarks|transcript|'
                                 r'conference (?!call\b)',title+' '+label,re.I)
            if PRESENTATION.search(label) and not excluded:
                if PDF_ATTACHMENT.search(href):
                    item=pdf_document(url,page,'presentation',period,'Earnings-Präsentation',read)
                    if item:
                        return [item,*documented]
            if REPORTS.search(label) and EARNINGS.search(title+' '+label+' '+href) and valid_public_https(url):
                if href.endswith('.pdf'):
                    item=pdf_document(url,page,'report',period,'Ergebnisbericht',read)
                    if item and not documented:
                        documented.append(item)
                elif _period_matches(label+' '+href,period,fiscal_year,fiscal_period,release_date):
                    links_to_period.append(url)
            if EARNINGS.search(label) and url not in seen and urlsplit(url).hostname==urlsplit(page).hostname:
                links_to_period.append(url)
        routes=issuer_links(website,page,entries) if valid_public_https(website) else []
        queue=list(dict.fromkeys(links_to_period+routes+queue))
    return documented


def release_from_filings(filings, target_period, official_filed_at, read=read_public):
    """Confirm an earnings release through Item 2.02 and the exhibit period."""
    target=day(target_period)
    filed=day(official_filed_at)
    if not target:
        return None
    recent=[row for row in filings if row['form']=='8-K' and 'EX-99.1' in row['attachments']
            and timedelta(days=7)<=day(row['filedAt'])-target<=timedelta(days=120)
            and (not filed or timedelta(-12)<=day(row['filedAt'])-filed<=timedelta(days=1))]
    for row in recent[:3]:
        try:
            context=' '.join(html.fromstring(read(row['mirrorUrl'],2_500_000)).text_content().split())
            if not re.search(r'Item\s*2\.02\b.{0,50}Results of Operations',context,re.I):
                continue
            exhibit=row['attachments']['EX-99.1']
            text=' '.join(html.fromstring(read(exhibit['mirrorUrl'],4_000_000)).text_content().split())
            if not EARNINGS.search(text[:4500]) or not _period_matches(text[:8000],target_period,None,None):
                continue
            release_day=row['filedAt']
            # The 8-K filing date is not a release date without positive evidence.
            match=re.search(r'\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+20\d\d\b',text[:1200])
            confirmed=date_from_filing(match[0]) if match else None
            timing='after-close' if re.search(r'after (?:the )?close of (?:the )?(?:u\.s\. )?(?:stock )?(?:market|trading)',text[:5000],re.I) else None
            if confirmed and abs((day(confirmed)-day(release_day)).days)<=2:
                return {'periodEnd':target_period,'releaseDate':confirmed,'timing':timing,
                        'sourceUrl':exhibit['sourceUrl']}
        except (ValueError,OSError):
            continue
    return None

# The issuer can publish its consolidated statements in an 8-K exhibit before
# filing its 10-Q/K or appearing in a standardized quarterly data feed.
MONTH_DATE = re.compile(r'\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?:,\s*|\s+)20\d{2}\b', re.I)
STATEMENT_LABEL = re.compile(r'consolidated (?:statements?|results) of (?:operations|income|earnings)|consolidated (?:income|earnings) statements?', re.I)
PRESS_FIELDS = {
    'revenue': r'(?:total )?(?:net )?(?:revenue|revenues|sales)',
    'costOfRevenue': r'(?:total )?cost of (?:net )?(?:revenue|revenues|sales)',
    'grossProfit': r'gross (?:profit|margin)',
    'operatingIncome': r'(?:income|profit|earnings|loss) from operations|operating (?:income|profit|loss)(?: \(loss\))?',
    'incomeBeforeTax': r'(?:income|loss|earnings) before (?:provision for )?income tax(?:es)?',
    'taxProvision': r'(?:provision|benefit) for income tax(?:es)?|income tax (?:expense|provision)',
    'netIncome': r'net (?:income|earnings|loss)(?: \(loss\))?(?: attributable to [a-z .&,]+)?',
    'dilutedEps': r'diluted (?:net )?(?:income|earnings|loss) per (?:potential )?(?:common )?share|(?:net )?(?:income|earnings|loss) per (?:common )?share[ —–:-]+diluted|diluted earnings (?:per|a) share',
    'basicEps': r'basic (?:net )?(?:income|earnings|loss) per (?:common )?share|(?:net )?(?:income|earnings|loss) per (?:common )?share[ —–:-]+basic',
    'researchAndDevelopment': r'research and development',
    'sellingGeneralAndAdministrative': r'selling,? general and administrative',
    'dilutedShares': r'weighted average (?:common )?shares.*diluted.*',
}


def named_dates(text):
    return [parsed for token in MONTH_DATE.findall(text)
            if (parsed := date_from_filing(re.sub(r',\s*', ', ', token.replace('.', '').title())))]


def first_money(cells, column):
    cells = cells[1:]
    result = []
    for index, cell in enumerate(cells):
        item = cell.strip().lstrip('$').strip()
        if re.fullmatch(r'\(?-?\d[\d,]*(?:\.\d+)?\)?', item) and cells[index+1:index+2] != ['%']:
            value = float(item.strip('()').replace(',', ''))
            if item.startswith('(') or (index and cells[index - 1].strip() == '('):
                value = -value
            result.append(value)
        elif re.fullmatch(r'-|—|–', item):
            result.append(0.)
    return result[column] if len(result) > column else None


def exhibit_features(payload, expected_period, filed_date):
    tree = html.fromstring(payload)
    lead = ' '.join(' '.join(str(node).split()) for node in tree.itertext() if str(node).strip())[:2100]
    filed = day(filed_date)
    expected = day(expected_period)
    press_day = next((value for value in named_dates(lead[:1200]) if abs(day(value)-filed).days <= 2), None)
    if not expected or not press_day or not re.search(r'results',lead,re.I):
        return None
    result = None
    for table in tree.xpath('//table[not(ancestor::table)]'):
        before = [' '.join(str(node).split()) for node in table.xpath('preceding::text()')[-115:] if str(node).strip()]
        preface = ' '.join(before)[-950:]
        rows = [[' '.join(c.text_content().split()) for c in node.xpath('./th|./td') if c.text_content().strip()]
                for node in table.xpath('./tr|./tbody/tr|./thead/tr')]
        rows = [row for row in rows if row]
        headers = ' '.join(' '.join(row) for row in rows[:8])
        date_header = re.search(r'(?:three months|quarter) ended',headers,re.I)
        if not date_header or re.search(r'\bas a percentage of\b',preface[-390:],re.I):
            continue
        dating = [value for row in rows[:6] for cell in row for value in named_dates(cell)]
        if not dating:
            # Some filers place the years on another header row under month/day.
            dates_text = [m[0] for row in rows[:6] for cell in row
                          if (m := re.search(r'\b[A-Z][a-z]+ \d{1,2},?$',cell))]
            years = [cell for row in rows[:6] for cell in row if re.fullmatch('20[0-9]{2}',cell)]
            dating = named_dates(f'{dates_text[0]} {years[0]}') if dates_text and years else []
        if not dating or abs(day(dating[0])-expected).days>8 or day(dating[0])>=day(press_day):
            continue
        scale = re.search(r'\bin (millions|thousands|billions)\b', headers,re.I) or next(iter(reversed(list(
            re.finditer(r'\bin (millions|thousands|billions)\b', preface,re.I)))),None)
        if not scale or re.search(r'\b(?:eur|cad|gbp|sgd)\b',headers[:400],re.I):
            continue
        factor = {'millions':10**6,'thousands':10**3,'billions':10**9}[scale[1].lower()]
        row_inputs = {}
        per_share = False
        for row in rows:
            label = re.sub(r'\s*\(\d+\)$', '', row[0]).rstrip(':')
            if re.fullmatch(r'(?:net )?(?:income|earnings|loss) per (?:common )?share',label,re.I):
                per_share = True
            if re.search(r'weighted.average|shares used',label,re.I):
                per_share = False
            if per_share and label.lower() in ('basic','diluted'):
                key = label.lower()+'Eps'
                value = first_money(row,0)
                if value is not None:
                    row_inputs.setdefault(key,value)
            for key, pattern in PRESS_FIELDS.items():
                if key in row_inputs or not re.fullmatch(pattern, label, re.I):
                    continue
                amount = first_money(row,0)
                if amount is not None:
                    row_inputs[key] = amount if key in ('basicEps','dilutedEps') else amount*factor
        operating_results = row_inputs.get('revenue', 0) > 0 and 'netIncome' in row_inputs and (
            'operatingIncome' in row_inputs or 'costOfRevenue' in row_inputs or bool(STATEMENT_LABEL.search(preface+' '+headers)))
        if operating_results:
            explicit_statement = bool(STATEMENT_LABEL.search(preface+' '+headers))
            score = (explicit_statement, len(row_inputs))
            if not result or score>result['score']:
                result = {'periodEnd':dating[0],'releaseDate':press_day,'metrics':row_inputs,'score':score}
    if result:
        result.pop('score')
    return result


def recent_release(filings, target, read=read_public):
    expected = day(target)
    if not expected:
        return None
    candidates = [item for item in filings if item['form']=='8-K' and item['attachments'].get('EX-99.1')
                  and 0 <= (day(item['filedAt'])-expected).days <= 85]
    for filing in candidates[:4]:
        try:
            primary = ' '.join(html.fromstring(read(filing['mirrorUrl'],2_500_000)).text_content().split())
            if not re.search(r'Item\s*2\.02\b.{0,50}Results of Operations',primary,re.I):
                continue
            exhibit = filing['attachments']['EX-99.1']
            source = read(exhibit['mirrorUrl'],6_000_000,timeout=8)
            result = exhibit_features(source,target,filing['filedAt'])
            if result:
                return {**result,'sourceUrl':exhibit['sourceUrl'],'retrievedFrom':exhibit['mirrorUrl']}
        except (ValueError, OSError, etree.ParserError):
            continue
    return None
