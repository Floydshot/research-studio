#!/usr/bin/env python3
"""Refresh the stock catalogue's earnings calendar and published financial reports."""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from functools import lru_cache
import json
from pathlib import Path
import sys
from urllib.parse import urljoin, urlsplit

import yfinance as yf

from issuer_quarterly import (
    REFERENCE, TICKER, attach_event, calendar, day, display_name, extract_filing, filings_for,
    listing_identity, map_provider_tables, number, valid_public_https,
)
from quarterly_ir import discover, links, pdf_document, read_public, recent_release, release_from_filings

ROOT = Path(__file__).resolve().parents[1]
PROFILE_FIELDS = (
    'symbol', 'longName', 'shortName', 'quoteType', 'website', 'city', 'state', 'country',
    'industry', 'sector', 'fullTimeEmployees', 'financialCurrency', 'currency', 'exchange',
    'earningsTimestampStart', 'earningsTimestampEnd', 'isEarningsDateEstimate', 'mostRecentQuarter',
)


def load_json(path, default=None):
    return json.loads(path.read_text(encoding='utf-8')) if path.is_file() else default


def save_json(path, value):
    body = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')) + '\n'
    if path.is_file() and path.read_text(encoding='utf-8') == body:
        return
    temp = path.with_suffix(path.suffix + '.tmp')
    temp.write_text(body, encoding='utf-8')
    temp.replace(path)


def market_stocks(market):
    by_ticker = {}
    for group in [*market['portfolios'], market['security_universe']]:
        for stock in group['stocks']:
            if stock.get('asset_type') != 'etf' and TICKER.fullmatch(stock.get('ticker', '')):
                by_ticker.setdefault(stock['ticker'], stock)
    return by_ticker


def stock_profile(ticker, quote):
    info = quote.info or {}
    if listing_identity(info.get('symbol')) != listing_identity(ticker) or info.get('quoteType') != 'EQUITY':
        raise ValueError(f'{ticker}: quote source did not establish the listing identity')
    clean = {field: info[field] for field in PROFILE_FIELDS if field in info}
    officers = info.get('companyOfficers', [])
    leads = {o.get('name') for o in officers if o.get('name') and isinstance(o.get('title'), str)
             and ('Chief Executive Officer' in o['title'] or 'CEO' in o['title'])}
    if len(leads) == 1:
        clean['ceo'], = leads
    return clean


def table_rows(table):
    return {period.date().isoformat(): {str(key): float(value) for key, value in table[period].items() if number(value)}
            for period in table.columns if hasattr(period, 'date')}


def financial_inputs(quote):
    raw, errors = {}, {}
    for period in ('yearly', 'quarterly'):
        raw[period] = {}
        for name, func in (('income', quote.get_income_stmt), ('balance', quote.get_balance_sheet), ('cash', quote.get_cash_flow)):
            try:
                raw[period][name] = table_rows(func(freq=period))
            except Exception as error:
                errors[f'{period}:{name}'] = type(error).__name__
    try:
        raw['filings'] = quote.get_sec_filings()
    except Exception as error:
        errors['filings'] = type(error).__name__
    try:
        dividends = quote.get_dividends()
        raw['dividends'] = [[value.date().isoformat(), float(amount)]
                            for value, amount in dividends.items() if number(amount) and amount > 0]
    except Exception as error:
        errors['dividends'] = type(error).__name__
    raw['errors'] = errors
    return raw


def statement_reports(ticker, filings, currency, previous):
    reusable = {f.get('accession'): f for f in previous.get('verifiedFilings', [])}
    forms = ['10-K', '10-Q']
    verified = []
    for form in forms:
        filing = next((item for item in filings if item['form'] == form), None)
        if not filing:
            continue
        old = reusable.get(filing['accession'])
        if old:
            verified.append(old)
            continue
        if currency != 'USD':
            continue
        try:
            data = extract_filing(read_public(filing['mirrorUrl'], 17_000_000, timeout=16), filing, ticker, currency)
            verified.append({**filing, **data})
        except (ValueError, OSError, ArithmeticError, TypeError):
            # Keep source references but do not infer fiscal period from the filename.
            continue
    for old in reusable.values():
        if not any(item['accession'] == old['accession'] for item in verified):
            verified.append(old)
    return sorted(verified, key=lambda row: row['filedAt'], reverse=True)[:12]


def merge_rows(old, current):
    checked = {r['periodEnd']: r for r in old if day(r.get('periodEnd'))}
    for row in current:
        key = row['periodEnd']
        economic = [known for known, record in checked.items()
                    if (record.get('providerPeriodEnd') and record['providerPeriodEnd'] == row.get('providerPeriodEnd'))
                    or (bool(record.get('providerPeriodEnd')) != bool(row.get('providerPeriodEnd'))
                        and abs((day(known)-day(key)).days) <= 8)]
        if len(economic) == 1 and economic[0] != key:
            prior = checked.pop(economic[0])
            if prior.get('releaseSource') and not row.get('releaseSource'):
                row = {**row, **{field: prior[field] for field in ('periodEnd', 'reportedAt', 'releaseTiming', 'releaseSource') if field in prior}}
                key = row['periodEnd']
            checked[key] = prior
        checked[key] = {**checked.get(key, {}), **{field: value for field, value in row.items() if value is not None}}
    return [checked[key] for key in sorted(checked)]


def image_extension(body):
    if body.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'png'
    if body.startswith(b'\x00\x00\x01\x00'):
        return 'ico'
    if body.startswith(b'\xff\xd8\xff'):
        return 'jpg'
    if body.startswith(b'RIFF') and body[8:12] == b'WEBP':
        return 'webp'
    if body[:6] in (b'GIF87a', b'GIF89a'):
        return 'gif'
    return None


def logo(ticker, website, output, previous):
    if previous.get('filename') and (output / 'logo' / previous['filename']).is_file():
        return previous
    if not valid_public_https(website):
        return None
    direct = urljoin(website, '/favicon.ico')
    try:
        options = [direct]
        markup, _, _ = links(read_public(website, 2_500_000, timeout=5), website)
        host = urlsplit(website).hostname.removeprefix('www.')
        options = list(dict.fromkeys([*(urljoin(website, href) for href in markup.xpath('//link[contains(@rel,"icon")]/@href')[:9]), direct]))
        options = [url for url in options if valid_public_https(url) and (
            urlsplit(url).hostname.removeprefix('www.') == host or urlsplit(url).hostname.endswith('.' + host))]
    except (ValueError, OSError):
        options = [direct]
    for source in options[:5]:
        try:
            image = read_public(source, 180_000, timeout=5)
        except (ValueError, OSError):
            continue
        extension = image_extension(image)
        if extension:
            name = ticker + '.' + extension
            temp = output / 'logo' / (name + '.tmp')
            temp.write_bytes(image)
            temp.replace(output / 'logo' / name)
            return {'filename': name, 'sourceUrl': source}
    return None


def certified_pdfs(report, config, curated, website, verified, *, history=False):
    documents = {d['url']: d for d in report.get('quarterlyDocuments', [])}
    for item in curated:
        if valid_public_https(item.get('url')):
            documents.setdefault(item['url'], {'format': 'pdf', **item, 'curated': True})
    for fact in config.get('events', []):
        for item in fact.get('documents', []):
            if item['url'] not in documents:
                verified_doc = pdf_document(item['url'], item.get('sourcePage',fact['sourceUrl']), item['kind'], fact['periodEnd'], item['title'])
                if verified_doc:
                    documents[item['url']] = verified_doc
    configured_events = {event['periodEnd']:event for event in config.get('events', [])}
    quarters = report.get('quarters', [])
    read_index = lru_cache(maxsize=8)(read_public)

    def read_issuer(url, limit, timeout=5):
        read = read_index if limit <= 2_500_000 else read_public
        return read(url, limit, timeout)

    for row in reversed(quarters[-4:] if history else quarters[-1:]):
        period = row['periodEnd']
        if any(d.get('kind') == 'presentation' and d['periodEnd'] == period for d in documents.values()):
            continue
        matching = next((item for item in verified if item['periodEnd'] == period), {})
        fiscal_year = matching.get('fiscalYear')
        fiscal_period = matching.get('fiscalPeriod')
        # A calendar quarter is a fiscal quarter only after the year-end was verified.
        is_calendar_fye = any(f['fiscalPeriod'] == 'FY' and day(f['periodEnd']).month == 12 for f in verified)
        if not fiscal_year and is_calendar_fye:
            fiscal_year, fiscal_period = day(period).year, f'Q{(day(period).month - 1) // 3 + 1}'
        release_day = configured_events.get(period, {}).get('releaseDate') or row.get('reportedAt')
        places = [*config.get('irPages', [])]
        if valid_public_https(row.get('releaseSource')):
            places.append(row['releaseSource'])
        for item in discover(website, places, period, fiscal_year, fiscal_period, release_day, read=read_issuer):
            documents.setdefault(item['url'], item)
    for item in verified:
        documents.setdefault(item['sourceUrl'], {
            'title': 'Geschäftsbericht (Form 10-K)' if item['form'] == '10-K' else 'Quartalsbericht (Form 10-Q)',
            'kind': 'annual' if item['form'] == '10-K' else 'report', 'format': 'html',
            'periodEnd': item['periodEnd'], 'url': item['sourceUrl'], 'retrievedFrom': item['mirrorUrl'],
        })
    for item in report.get('quarters', []):
        address = item.get('releaseSource')
        if valid_public_https(address):
            documents.setdefault(address, {'title': 'Offizielle Earnings-Mitteilung', 'kind': 'report',
                                           'format': 'html', 'periodEnd': item['periodEnd'], 'url': address})
    return sorted(documents.values(), key=lambda d: (d.get('periodEnd', ''), d['url']), reverse=True)


def update_presentation_sources(report, config, curated, verified, website, *, history=False):
    documents = certified_pdfs(report, config, curated, website, verified, history=history)
    if not documents:
        return
    for item in documents:
        if item['format'] == 'pdf' and not item.get('curated') and not item.get('directOnly'):
            token = sha256(item['url'].encode()).hexdigest()[:24]
            item['readerUrl'] = f'/research/quarterly-pdf/{report["ticker"]}/{token}.pdf'
    report['quarterlyDocuments'] = documents



def apply_release(report, release):
    if not release or not day(release.get('periodEnd')) or not day(release.get('releaseDate')) or not valid_public_https(release.get('sourceUrl')):
        return False
    exact = [row for row in report['quarters'] if abs((day(row['periodEnd'])-day(release['periodEnd'])).days)<=8]
    if len(exact)>1:
        return False
    fields = release.get('metrics', {})
    value = fields.get('revenue')
    if not number(value) or value<=0:
        return False
    older = [row['revenue'] for row in report['quarters'] if row['periodEnd']<release['periodEnd'] and row.get('revenue',0)>0]
    if older and not .1<=value/older[-1]<=10:
        return False
    if exact:
        row = exact[0]
        if row.get('sourceBasis','').startswith('Issuer iXBRL') and row['periodEnd']!=release['periodEnd']:
            return False
        for key,amount in fields.items():
            if number(amount) and (not row.get('sourceBasis','').startswith('Issuer iXBRL') or key not in row):
                row[key] = amount
    else:
        row = {key:amount for key,amount in fields.items() if number(amount)}
        report['quarters'].append(row)
    if not row.get('sourceBasis','').startswith('Issuer iXBRL'):
        row.update(sourceUrl=release['sourceUrl'],sourceBasis='Offizielle Ergebnisveröffentlichung')
        if release.get('retrievedFrom'):
            row['retrievedFrom'] = release['retrievedFrom']
    row.update(periodEnd=release['periodEnd'], periodType='quarter')
    if release.get('fiscalYear'):
        row.setdefault('fiscalYear',release['fiscalYear'])
    row.setdefault('year',row.get('fiscalYear') or int(row['periodEnd'][:4]))
    row.setdefault('period','Quartal bis '+row['periodEnd'])
    REFERENCE['ratios'](row)
    attach_event(report, release)
    report['quarters'].sort(key=lambda row: row['periodEnd'])
    return True


def context_due(previous, incoming, now):
    if not previous or not previous.get('quarters'):
        return True
    last = day(previous.get('financialsCheckedAt', '')[:10])
    current = day(now)
    old = previous.get('calendar', {})
    expected = day(old.get('windowStart'))
    if day(incoming.get('latestProviderPeriod')) and (not day(old.get('latestProviderPeriod')) or
            incoming['latestProviderPeriod'] > old['latestProviderPeriod']):
        return True
    # Follow the scheduled window beginning the next day and give lagging statements time to arrive.
    if expected and 1 <= (current - expected).days <= 14:
        return not last or last < current
    latest = previous['quarters'][-1]['periodEnd']
    age = (current - day(latest)).days
    return not last or (current - last).days >= (3 if age >= 112 else 14)


def presentation_due(report, curated, now):
    quarters = report.get('quarters', [])
    if not quarters:
        return False
    latest = quarters[-1]
    age = day(now) - (day(latest.get('reportedAt')) or day(latest['periodEnd']))
    if not timedelta(0) <= age <= timedelta(days=14):
        return False
    sources = [*report.get('quarterlyDocuments', []), *curated]
    return not any(doc['kind'] == 'presentation' and doc['periodEnd'] == latest['periodEnd'] for doc in sources)


def refresh(ticker, stock, previous, config, curated, directory, stamp, cached=None, force=False):
    now = stamp[:10]
    quote = None if cached else yf.Ticker(ticker)
    info = cached.get('info', {}) if cached is not None else stock_profile(ticker, quote)
    code = listing_identity(info.get('symbol'))
    if code != listing_identity(ticker) or info.get('quoteType') != 'EQUITY':
        raise ValueError(f'{ticker}: quote data did not match the listed equity')
    valuation_currency = info.get('financialCurrency')
    old = previous if previous.get('isin') == stock.get('isin') and previous.get('currency') == valuation_currency else {}
    upcoming = calendar(info, now, ticker)
    # The next event can roll over before financial statements are available.
    # Retain earlier due windows until a newer financial period has been read.
    old_calendar = old.get('calendar', {})
    windows = list(dict.fromkeys([*old_calendar.get('previousWindows', []), *[old_calendar.get('windowStart')]]))
    upcoming['previousWindows'] = [value for value in windows if day(value) and 0 <= (day(now)-day(value)).days <= 14]
    website = info.get('website')
    company = {**old.get('profile', {}), **{key: info[key] for key in ('ceo', 'sector', 'industry', 'country') if info.get(key)}}
    if name := display_name(info.get('longName') or info.get('shortName')):
        company['legalName'] = name
    if valid_public_https(website):
        company['website'] = website
    if office := ', '.join(info[key] for key in ('city', 'state', 'country') if info.get(key)):
        company['headquarters'] = office
    if number(info.get('fullTimeEmployees')) and info['fullTimeEmployees'] > 0:
        company['employees'] = int(info['fullTimeEmployees'])
    if config.get('description'):
        company['description'] = config['description']
    report = {**old, 'version': 1, 'ticker': ticker, 'isin': stock.get('isin'), 'currency': valuation_currency,
              'profile': company, 'calendar': upcoming, 'calendarCheckedAt': stamp}
    due = force or context_due(old, upcoming, now) or (
        upcoming['previousWindows'] and old.get('financialsCheckedAt', '')[:10] != now)
    if not due or not valuation_currency or (cached is not None and not cached.get('quarterly')):
        if cached is None and presentation_due(report, curated, now):
            update_presentation_sources(report, config, curated, old.get('verifiedFilings', []), website)
        return report
    raw = cached if cached is not None else financial_inputs(quote)
    added_errors = raw.get('errors', {})
    filings = filings_for(ticker, raw.get('filings'))
    verified = statement_reports(ticker, filings, valuation_currency, old)
    annual, quarters = (map_provider_tables(raw, kind, now, verified) for kind in ('annual', 'quarter'))
    if not annual or not quarters:
        if old and annual:
            report['annual'] = merge_rows(old.get('annual', []), annual)
        report['status'] = 'awaiting-statements'
        if presentation_due(report, curated, now):
            update_presentation_sources(report, config, curated, verified, website)
        return report
    report['financialsCheckedAt'] = raw.get('fetchedAt') or stamp
    report['verifiedFilings'] = [{k: v for k, v in item.items() if k != 'attachments'} for item in verified]
    report['annual'] = merge_rows(old.get('annual', []), annual)
    report['quarters'] = merge_rows(old.get('quarters', []), quarters)
    for event in config.get('events', []):
        if event.get('metrics'):
            apply_release(report,event)
        else:
            attach_event(report,event)
    target = upcoming.get('latestProviderPeriod')
    latest = report['quarters'][-1]
    end = day(latest['periodEnd'])
    due_release = max((value for value in upcoming['previousWindows'] if value < now),default=None)
    if due_release and (day(due_release)-end).days>=84 and latest.get('reportedAt','')<due_release:
        # Search around the expected fiscal close if the provider has not rolled forward yet.
        # A source-confirmed date and consolidated table are still required to publish a row.
        projected_period = (end+timedelta(days=91)).isoformat()
        if projected_period<now and (not day(target) or day(target)-end<=timedelta(days=8)):
            target = projected_period
    has_newer_period = day(target) and day(target)-end>timedelta(days=8)
    if valuation_currency=='USD' and has_newer_period:
        apply_release(report,recent_release(filings,target))
        latest = report['quarters'][-1]
    event = next((item for item in config.get('events', []) if item['periodEnd'] == latest['periodEnd']), None)
    if not event and latest.get('releaseSource'):
        event = {'releaseDate': latest['reportedAt']}
    if not event:
        official = next((item for item in verified if item['periodEnd'] == latest['periodEnd']), None)
        if official:
            event = release_from_filings(filings, official['periodEnd'], official['filedAt'])
            if event:
                attach_event(report, event)
    latest = report['quarters'][-1]
    update_presentation_sources(report, config, curated, verified, website)
    report['releaseCheckedThrough'] = latest['periodEnd'] if latest.get('releaseSource') else None
    report['status'] = 'awaiting-statements' if day(target) and (
        day(target)-day(latest['periodEnd'])).days > 8 else 'available'
    if added_errors:
        report['sourceErrors'] = added_errors
    else:
        report.pop('sourceErrors', None)
    native_dividends = [item for item in raw.get('dividends', []) if day(item[0]) and item[0] <= now and number(item[1]) and item[1] > 0]
    if native_dividends or ('dividends' in raw and 'dividends' not in added_errors and not old.get('dividendHistory')):
        report['dividendHistory'] = {'currency': info['currency'], 'payments': sorted(native_dividends),
                                     'sourceUrl': f'https://finance.yahoo.com/quote/{ticker}/history/?filter=div'}
    if (badge := logo(ticker, website, directory, old.get('logo') or {})):
        report['logo'] = badge
    report['sources'] = [
        {'label': 'Yahoo Finance · standardisierte Abschlüsse', 'url': f'https://finance.yahoo.com/quote/{ticker}/financials/'},
        *[{'label': f'Issuer {item["form"]} · {item["periodEnd"]}', 'url': item['sourceUrl']} for item in verified[:3]],
    ]
    if valid_public_https(company.get('website')):
        report['sources'].append({'label': 'Unternehmenswebsite', 'url': company['website']})
    return report


def index_entry(report):
    quarters = report.get('quarters', [])
    latest = quarters[-1] if quarters else {}
    period = latest.get('periodEnd')
    documents = [item for item in report.get('quarterlyDocuments', [])
                 if period and item.get('periodEnd') == period and item.get('kind') in ('presentation', 'report', 'annual')
                 and valid_public_https(item.get('url'))]
    if period and not any(item['kind'] in ('report', 'annual') for item in documents) and valid_public_https(latest.get('sourceUrl')):
        documents.append({'kind': 'report', 'url': latest['sourceUrl'], 'periodEnd': period})
    return {'ticker': report['ticker'], 'isin': report.get('isin'), 'name': report.get('profile', {}).get('legalName'),
            'logo': '/research/quarterly/logo/' + report['logo']['filename'] if report.get('logo') else None,
            'calendar': report.get('calendar', {}), 'calendarCheckedAt': report.get('calendarCheckedAt'),
            'financialsCheckedAt': report.get('financialsCheckedAt'), 'latestPeriodEnd': period,
            'lastEarningsDate': latest.get('reportedAt'), 'reportStatus': report.get('status') or 'calendar-only',
            'hasPresentation': any(item['kind'] == 'presentation' for item in documents),
            'documents': [{key: item[key] for key in ('kind', 'periodEnd', 'url', 'title', 'readerUrl', 'directOnly') if key in item}
                          for item in documents]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--market', type=Path, default=ROOT / 'data.json')
    parser.add_argument('--output', type=Path, default=ROOT / 'public/research/quarterly')
    parser.add_argument('--input-cache', type=Path, help='Use previously collected source responses for an audited initial import')
    parser.add_argument('--force', action='store_true')
    parser.add_argument('--documents-only', action='store_true',
                        help='Backfill issuer documents for up to four known reporting periods without refreshing prices or statements')
    parser.add_argument('--workers', type=int, default=5, choices=range(1, 9))
    parser.add_argument('--tickers', help='Limit source requests to these comma-delimited catalogue tickers')
    args = parser.parse_args()
    (args.output / 'logo').mkdir(parents=True, exist_ok=True)
    aliases = {item['ticker']: item for item in load_json(ROOT / 'stock_research_catalog.json', [])}
    listing = market_stocks(load_json(args.market))
    configured = load_json(ROOT / 'scripts/data/quarterly-issuers.json')
    curated = load_json(ROOT / 'client/deep-research-earnings-documents.json')
    previous = {ticker: load_json(args.output / (ticker + '.json'), {}) for ticker in listing}
    active = set(args.tickers.split(',')) if args.tickers else set(listing)
    if active - set(listing):
        parser.error('Requested ticker does not exist in the market catalogue')
    stamp = datetime.now(timezone.utc).isoformat(timespec='seconds')
    failed = {}
    reports = dict(previous)
    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures = {}
        priority = ['CSCO','PLTR','AMZN','AAPL']
        for ticker in sorted(active, key=lambda value: (priority.index(value) if value in priority else len(priority), value)):
            stock = listing[ticker]
            security = aliases.get(ticker, {})
            if not stock.get('isin') and security.get('isin'):
                stock = {**stock, 'isin': security.get('isin')}
            cache = load_json(args.input_cache / (ticker + '.raw.json'), {}) if args.input_cache else None
            config = configured.get(ticker, {})
            sources = curated.get(ticker, [])
            if args.documents_only:
                report = previous[ticker]
                if not report.get('quarters'):
                    print(f'{ticker}: issuer documents require a verified reporting period', flush=True)
                    continue
                website = report.get('profile', {}).get('website')
                futures[executor.submit(backfill_documents, report, config, sources, website)] = ticker
            else:
                futures[executor.submit(refresh, ticker, stock, previous[ticker], config,
                                        sources, args.output, stamp, cache, args.force)] = ticker
        for task in as_completed(futures):
            ticker = futures[task]
            try:
                report = task.result()
                reports[ticker] = report
                save_json(args.output / (ticker + '.json'), report)
                print(f'{ticker}: {len(report.get("quarters", []))} quarters, {len(report.get("quarterlyDocuments", []))} documents', flush=True)
            except Exception as error:
                failed[ticker] = type(error).__name__
                print(f'{ticker}: source read failed ({type(error).__name__}): {str(error)[:150]}', file=sys.stderr, flush=True)
    if active and len(failed) == len(active):
        raise SystemExit('All earnings checks failed. The published catalogue remains available.')
    index = [index_entry(report) for _, report in sorted(reports.items()) if report]
    if args.documents_only:
        existing_index = load_json(args.output / 'index.json', {})
        save_json(args.output / 'index.json', {**existing_index, 'version': 1, 'stocks': index})
    else:
        save_json(args.output / 'index.json', {'version': 1, 'checkedAt': stamp, 'catalogueSize': len(listing),
                                               'refreshedCount': len(active) - len(failed), 'failed': failed, 'stocks': index})
    print(f'{len(index)} calendar records, {sum(bool(entry["latestPeriodEnd"]) for entry in index)} with statements', flush=True)


def backfill_documents(report, config, curated, website):
    report = dict(report)
    update_presentation_sources(report, config, curated, report.get('verifiedFilings', []), website, history=True)
    return report


if __name__ == '__main__':
    main()
