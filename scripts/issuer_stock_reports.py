"""Public exchange directories and issuer-authored annual reports for the SEC fallback."""

from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import datetime
from io import BytesIO, StringIO
from html.parser import HTMLParser
import ipaddress
import re
import socket
from urllib.parse import urljoin, urlsplit
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

from pypdf import PdfReader
from pypdf.errors import PdfReadError

NASDAQ_DIRECTORY = 'https://www.nasdaqtrader.com/dynamic/SymDir/'
ANNUAL_REPORTS = 'https://www.annualreports.com/HostedData/'
AGENT = 'Research Studio 140447217+Floydshot@users.noreply.github.com'
DIRECT_REPORTS = {
    'MU': ('https://s25.q4cdn.com/621799436/files/doc_financials/2026/ar/2026-Q4-10-K-As-Filed.pdf',),
    'AMD': ('https://ir.amd.com/financial-information/sec-filings/content/0000002488-26-000018/0000002488-26-000018.pdf',),
}
NUMBER = re.compile(r'\(?-?\d[\d,]*(?:\.\d+)?\)?|[—–]')
DATE = re.compile(
    r'\b(January|February|March|April|May|June|July|August|September|October|November|December)'
    r'\s+(\d{1,2}),?\s+(20\d\d)\b', re.I)
COMMON_NAME = re.compile(r'^(.+?)\s+-\s+(?:(?:Class [A-Z]|Voting|Non-Voting)\s+)?Common (?:Stock|Shares)\b', re.I)
STATEMENT = re.compile(r'consolidated statements? of (?:operations|income|earnings)', re.I)
SALES = re.compile(r'^(?:total |net )?(?:revenues?|sales)\s*\$?\s*(?=[(\d])', re.I)
EPS = re.compile(r'^diluted(?:\s+(?:earnings|income|loss).*?per share)?\s*\$?\s*(?=[(\d])', re.I)


def public_bytes(url, limit):
    with urlopen(Request(url, headers={'User-Agent': AGENT}), timeout=12) as response:
        payload = response.read(limit + 1)
    if len(payload) > limit:
        raise ValueError('Öffentliches Quelldokument überschreitet das Größenlimit.')
    return payload


def exchange_directory(load=public_bytes):
    listings = []
    errors = []
    for filename in ('nasdaqlisted.txt', 'otherlisted.txt'):
        source = NASDAQ_DIRECTORY + filename
        try:
            text = load(source, 5_000_000).decode('utf-8-sig')
        except OSError as error:
            errors.append(error)
            continue
        for row in csv.DictReader(StringIO(text), delimiter='|'):
            ticker = (row.get('Symbol') or row.get('ACT Symbol') or '').replace('.', '-')
            name = COMMON_NAME.match(row.get('Security Name') or '')
            exchange = 'Nasdaq' if filename == 'nasdaqlisted.txt' else 'NYSE' if row.get('Exchange') == 'N' else None
            if (exchange and name and row.get('ETF') == row.get('Test Issue') == 'N'
                    and re.fullmatch(r'[A-Z][A-Z0-9-]{0,9}', ticker)
                    and row.get('Financial Status', 'N') == 'N'):
                listings.append(dict(name=name.group(1).strip(), ticker=ticker, exchange=exchange, source_url=source))
    if not listings and errors:
        raise errors[-1]
    return listings


def dates_in(text):
    return [datetime.strptime(f'{month} {day} {year}', '%B %d %Y').date()
            for month, day, year in DATE.findall(text)]


def numbers_after(line, label):
    values = []
    for token in NUMBER.findall(line[label.end():]):
        if token in {'—', '–'}:
            values.append(0.0)
        else:
            magnitude = float(token.strip('()').replace(',', ''))
            values.append(-magnitude if token.startswith('(') else magnitude)
    return values


def report_financials(reader, listing, name_key, source):
    cover_text = '\n'.join(page.extract_text() or '' for page in reader.pages[:10])
    identity = re.search(r'for the fiscal year ended\s+(.{12,35})', cover_text, re.I)
    cover_dates = dates_in(identity.group(1)) if identity else []
    # The 10-K cover must identify the issuer, exact ticker and US common share class.
    ticker = re.escape(listing['ticker']).replace(r'\-', r'[.\-]')
    cover = re.sub(r'\s+', ' ', cover_text)
    exchange = 'nasdaq' if listing['exchange'] == 'Nasdaq' else r'(?:new york stock exchange|nyse)'
    if (not cover_dates or not re.search(r'\bform\s+10-k\b', cover, re.I)
            or name_key(listing['name']) not in name_key(cover_text)
            or not re.search(rf'\bCommon (?:Stock|Shares)\b.{{0,150}}\b{ticker}\s+(?:The\s+)?{exchange}\b', cover, re.I)):
        return []
    fiscal_end = cover_dates[0]
    for page in reader.pages[:220]:
        text = (page.extract_text() or '').replace('\u00a0', ' ')
        marker = STATEMENT.search(text)
        if not marker:
            continue
        statement = text[marker.end():]
        scale = re.search(r'\bin (millions|thousands),?\s+(?:except|excluding)\s+per share', statement, re.I)
        if not scale:
            continue
        lines = [line.strip() for line in statement.splitlines() if line.strip()]
        revenue_row = next(((i, match) for i, line in enumerate(lines) if (match := SALES.match(line))), None)
        if not revenue_row:
            continue
        index, label = revenue_row
        periods = dates_in(' '.join(lines[:index]))
        if len(periods) not in (2, 3) or periods[0] != fiscal_end or periods != sorted(set(periods), reverse=True):
            continue
        revenue = numbers_after(lines[index], label)
        eps = [numbers_after(line, match) for line in lines[index+1:] if (match := EPS.match(line))]
        size = len(periods)
        if len(revenue) != size or len(eps) != 2 or any(len(row) != size for row in eps):
            continue
        divisor = 1_000_000 if scale.group(1).lower() == 'millions' else 1_000
        diluted_eps, diluted_shares = eps
        if not all(abs(e) < 10_000 and s >= 1 and sales > 0
                   for e, s, sales in zip(diluted_eps, diluted_shares, revenue)):
            continue
        return [dict(fiscal_end=end.isoformat(), eps=e, revenue=sales * divisor,
                     shares=shares * divisor, sources=[source])
                for end, e, sales, shares in zip(periods, diluted_eps, revenue, diluted_shares)]
    return []


class PdfLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links=[]

    def handle_starttag(self, tag, attrs):
        if tag=='a':
            href=dict(attrs).get('href')
            if href and urlsplit(href).path.lower().endswith('.pdf'):
                self.links.append(href)


def issuer_report_links(website):
    host=urlsplit(website or '').hostname or ''
    host=re.sub(r'^www\.', '', host.lower())
    if not re.fullmatch(r'[a-z0-9][a-z0-9.-]{1,120}\.[a-z]{2,12}',host):
        return []
    allowed={host,'www.'+host,'ir.'+host,'investors.'+host}

    def safe(url):
        parsed=urlsplit(url)
        hostname=parsed.hostname or ''
        if parsed.scheme!='https' or parsed.username or parsed.password or parsed.port not in (None,443):
            return False
        if hostname not in allowed and not re.fullmatch(r's\d+\.q4cdn\.com',hostname):
            return False
        return all(ipaddress.ip_address(row[4][0]).is_global
                   for row in socket.getaddrinfo(hostname,443,type=socket.SOCK_STREAM))

    class PublicRedirects(HTTPRedirectHandler):
        def redirect_request(self,req,fp,code,msg,headers,newurl):
            return super().redirect_request(req,fp,code,msg,headers,newurl) if safe(newurl) else None

    opener=build_opener(PublicRedirects())
    def read(url,limit):
        if not safe(url):
            raise ValueError('Unzulässige IR-Quelle.')
        with opener.open(Request(url,headers={'User-Agent':AGENT}),timeout=10) as response:
            payload=response.read(limit+1)
        if len(payload)>limit:
            raise ValueError('IR-Dokument überschreitet das Größenlimit.')
        return payload

    pages=[
        f'https://ir.{host}/financial-information/sec-filings?form_type=10-K',
        f'https://investors.{host}/financials/annual-reports/default.aspx',
        f'https://ir.{host}/financials/annual-reports/default.aspx',
    ]

    def links(page):
        parser=PdfLinks()
        try:
            parser.feed(read(page,2_000_000).decode('utf-8','replace'))
            urls=list(dict.fromkeys(urljoin(page,href) for href in parser.links))
            return [url for url in urls if any(key in url.lower() for key in ('annual','10-k','10k','sec-filings/content'))][:5]
        except (OSError,ValueError):
            return []

    with ThreadPoolExecutor(max_workers=3) as pool:
        return [(url,read) for urls in pool.map(links,pages) for url in urls][:6]


def issuer_years(listing, today, name_key, load=public_bytes, *, website=None):
    ticker = listing['ticker']
    symbol = ticker.replace('-', '_')
    exchanges = (listing['exchange'].upper(), 'NYSE' if listing['exchange'] == 'Nasdaq' else 'NASDAQ')
    years = range(today.year, today.year - 5, -1)

    def reports_for(year):
        candidates = [
            f'{ANNUAL_REPORTS}{directory}/{exchange}_{symbol}_{year}.pdf'
            for exchange in exchanges for directory in (
                'AnnualReports/PDF', f'AnnualReportArchive/{symbol[0].lower()}')
        ]
        for url in candidates:
            found = read_report(url)
            if found:
                return found
        return []

    def read_report(url, reader=load):
        try:
            blob = reader(url, 16_000_000)
            if not blob.startswith(b'%PDF-'):
                return []
            return report_financials(PdfReader(BytesIO(blob)), listing, name_key, url)
        except (URLError, OSError, ValueError, PdfReadError):
            return []

    records = {}
    for url in DIRECT_REPORTS.get(ticker, ()):
        for row in read_report(url):
            records.setdefault(row['fiscal_end'], row)
    if website and len(records)<5:
        for url,reader in issuer_report_links(website):
            for row in read_report(url,reader):
                records.setdefault(row['fiscal_end'],row)
            if len(records)>=5:
                break
    # A recent annual report contains up to three fiscal years. Fetch older
    # copies only if more comparison periods are needed.
    for candidates in (range(today.year, today.year - 2, -1), years[2:]):
        if len(records) >= 5:
            break
        with ThreadPoolExecutor(max_workers=3) as pool:
            for rows in pool.map(reports_for, candidates):
                for row in rows:
                    records.setdefault(row['fiscal_end'], row)
    return [records[year] for year in sorted(records)][-5:]
