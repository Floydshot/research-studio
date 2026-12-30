"""Extract audited Quality Score inputs from local SEC Company Facts downloads."""

import argparse
import importlib.util
import json
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from xml.etree import ElementTree


source = Path(__file__).with_name('build-hp-filings.py')
importer_spec = importlib.util.spec_from_file_location('sec_filing_parser', source)
importer = importlib.util.module_from_spec(importer_spec)
importer_spec.loader.exec_module(importer)
importer.FORMS = importer.FORMS | {'20-F', '20-F/A'}

# CIKs already verified by source links in the issuer Research reports.
ISSUERS = {
    'AAPL': 320193, 'AMD': 2488, 'AMZN': 1018724, 'ANET': 1596532, 'AVGO': 1730168,
    'CRWD': 1535527, 'GOOGL': 1652044, 'JNJ': 200406, 'KO': 21344, 'META': 1326801,
    'MSFT': 789019, 'MU': 723125, 'NET': 1477333, 'NOW': 1373715, 'NVDA': 1045810,
    'O': 726728, 'PANW': 1327567, 'RDDT': 1713445,
}
FOREIGN_ISSUERS = {
    'RIO': (863064, 'USD'), 'SAN.PA': (1121404, 'EUR'), 'SAP.DE': (1000184, 'EUR'),
    'TSM': (1046179, 'TWD'), 'TTE.PA': (879764, 'USD'),
}
FLOW_FIELDS = ('revenue', 'costOfRevenue', 'grossProfit', 'operatingIncome', 'incomeBeforeTax',
               'taxProvision', 'netIncome', 'operatingCashFlow', 'capitalExpenditures')
FLOW_TAGS = {field: importer.FLOWS[field] for field in FLOW_FIELDS}
FLOW_TAGS['interestExpense'] = ('InterestExpense', 'InterestAndDebtExpense', 'InterestExpenseNonoperating',
                                'InterestExpenseOperating', 'InterestExpenseDebt')
BALANCE_FIELDS = ('cashAndEquivalents', 'totalAssets', 'equity', 'longTermDebt')
BALANCE_TAGS = {field: importer.BALANCE[field] for field in BALANCE_FIELDS}
IFRS_FLOWS = {
    'revenue': ('Revenue',),
    'costOfRevenue': ('CostOfSales',),
    'grossProfit': ('GrossProfit',),
    'operatingIncome': ('ProfitLossFromOperatingActivities',),
    'incomeBeforeTax': ('ProfitLossBeforeTax',),
    'taxProvision': ('IncomeTaxExpenseContinuingOperations',),
    'netIncome': ('ProfitLoss',),
    'operatingCashFlow': ('CashFlowsFromUsedInOperatingActivities',),
    'capitalExpenditures': ('PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
                            'PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets'),
    'interestExpense': ('InterestExpense',),
}
IFRS_BALANCES = {
    'cashAndEquivalents': ('CashAndCashEquivalents',),
    'totalAssets': ('Assets',),
    'equity': ('Equity',),
    'totalDebt': ('Borrowings',),
    'longTermDebt': ('LongtermBorrowings', 'NoncurrentBorrowings'),
    'shortTermDebt': ('CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings',),
}


def tsm_2025_inline_report(path):
    # Company Facts has not indexed this 20-F's IFRS data. Use its original consolidated TWD contexts.
    cik = FOREIGN_ISSUERS['TSM'][0]
    period_end = '2025-12-31'
    doc = ElementTree.parse(path)
    contexts = {}
    for context in doc.findall('.//{*}context'):
        identity = context.findtext('.//{*}identifier')
        if not identity or int(identity) != cik or context.find('.//{*}segment') is not None or context.find('.//{*}scenario') is not None:
            continue
        if context.findtext('.//{*}instant') == period_end:
            contexts[context.get('id')] = 'balance'
        if context.findtext('.//{*}startDate') == '2025-01-01' and context.findtext('.//{*}endDate') == period_end:
            contexts[context.get('id')] = 'flow'
    unit_ids = {unit.get('id') for unit in doc.findall('.//{*}unit') if unit.findtext('{*}measure') == 'iso4217:TWD'}
    if not contexts or not unit_ids:
        raise ValueError('TSM 2025: missing consolidated TWD filing contexts')
    amounts = {'balance': {}, 'flow': {}}
    for fact in doc.findall('.//{*}nonFraction'):
        context = contexts.get(fact.get('contextRef'))
        tag = fact.get('name', '')
        if not context or not tag.startswith('ifrs-full:') or fact.get('unitRef') not in unit_ids:
            continue
        try:
            text = ''.join(fact.itertext()).strip().replace(',', '')
            amount = Decimal(text) * (Decimal(10) ** int(fact.get('scale', '0')))
        except (InvalidOperation, ValueError):
            continue
        if amount.is_finite():
            value = int(-amount if fact.get('sign') == '-' else amount)
            amounts[context].setdefault(tag.removeprefix('ifrs-full:'), set()).add(value)
    row = {'year': 2025, 'periodEnd': period_end, 'reportedAt': '2026-04-16',
           'sourceUrl': 'https://www.sec.gov/Archives/edgar/data/1046179/000162828026025362/tsm-20251231.htm'}
    flows = {**IFRS_FLOWS, 'revenue': ('RevenueFromContractsWithCustomers',)}
    for fields, scope in ((flows, 'flow'), (IFRS_BALANCES, 'balance')):
        for field, tags in fields.items():
            values = next((amounts[scope][tag] for tag in tags if len(amounts[scope].get(tag, ())) == 1), None)
            if values is not None:
                row[field] = next(iter(values))
    if not {'revenue', 'operatingIncome', 'totalAssets', 'netIncome'} <= row.keys():
        raise ValueError('TSM 2025: unable to verify consolidated iXBRL inputs')
    return row


def point(index, tags, start, anchor, currency='USD'):
    for tag in tags:
        observations = index.get((tag, currency, start, anchor['end']), ())
        direct = next((fact for fact in observations if fact['accn'] == anchor['accn']), None)
        if direct is not None:
            return direct['val']
    return None


def short_term_debt(index, anchor):
    aggregate = point(index, ('DebtCurrent',), None, anchor)
    if aggregate is not None:
        return aggregate
    current_maturities = point(index, ('LongTermDebtCurrent', 'ConvertibleDebtCurrent'), None, anchor)
    borrowings = point(index, ('ShortTermBorrowings', 'CommercialPaper'), None, anchor)
    if current_maturities is None or borrowings is None:
        return None
    return current_maturities + borrowings


def ifrs_periods(index, currency):
    annual = {}
    for (tag, unit, start, end), observations in index.items():
        if tag != 'ProfitLoss' or unit != currency or not start or not 345 <= importer.days(start, end) <= 390:
            continue
        year = date.fromisoformat(end).year
        for anchor in observations:
            if not anchor['form'].startswith('20-F') or anchor.get('fp') != 'FY' or importer.days(end, anchor['filed']) > 140:
                continue
            previous = annual.get(year)
            if previous is None or anchor['filed'] < previous['filed']:
                annual[year] = anchor
    return annual


def audited_rows(document, ticker, as_of, cik, currency, foreign=False):
    if int(document['cik']) != cik:
        raise ValueError(f'{ticker}: issuer CIK mismatch')
    index = importer.fact_index(document['facts']['ifrs-full' if foreign else 'us-gaap'], as_of)
    annual_anchors = ifrs_periods(index, currency) if foreign else importer.find_periods(index)[0]
    annual = []
    for year, anchor in sorted(annual_anchors.items())[-6:]:
        row = {
            'year': year, 'periodEnd': anchor['end'], 'reportedAt': anchor['filed'],
            'sourceUrl': importer.filing_url(cik, anchor['accn']),
        }
        for field, tags in (IFRS_FLOWS if foreign else FLOW_TAGS).items():
            value = point(index, tags, anchor['start'], anchor, currency)
            if value is not None:
                row[field] = value
        for field, tags in (IFRS_BALANCES if foreign else BALANCE_TAGS).items():
            value = point(index, tags, None, anchor, currency)
            if value is not None:
                row[field] = value
        if not foreign:
            current = short_term_debt(index, anchor)
            if current is not None:
                row['shortTermDebt'] = current
        annual.append(row)
    if not annual:
        raise ValueError(f'{ticker}: no annual reports filed by {as_of}')
    return {'ticker': ticker, 'currency': currency, 'annual': annual,
            'companyFactsUrl': f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('companyfacts', type=Path, help='Directory with one file per unpadded CIK')
    parser.add_argument('--as-of', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--include-ifrs', action='store_true', help='Include the international 20-F issuers')
    args = parser.parse_args()
    as_of = date.fromisoformat(args.as_of).isoformat()
    issuers = {}
    for ticker, cik in ISSUERS.items():
        document = json.loads((args.companyfacts / f'{cik}.json').read_text())
        issuers[ticker] = audited_rows(document, ticker, as_of, cik, 'USD')
    if args.include_ifrs:
        for ticker, (cik, currency) in FOREIGN_ISSUERS.items():
            document = json.loads((args.companyfacts / f'{cik}.json').read_text())
            issuers[ticker] = audited_rows(document, ticker, as_of, cik, currency, foreign=True)
        tsm_2025 = args.companyfacts / 'tsm-20251231.htm'
        if tsm_2025.exists() and as_of >= '2026-04-16' and issuers['TSM']['annual'][-1]['year'] < 2025:
            issuers['TSM']['annual'] = [*issuers['TSM']['annual'], tsm_2025_inline_report(tsm_2025)][-6:]
    args.output.write_text(json.dumps({'asOf': as_of, 'issuers': issuers}, separators=(',', ':'), allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
