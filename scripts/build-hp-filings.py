"""Normalize consolidated HP Bazooka figures from local SEC Company Facts files."""

import argparse
import json
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TICKERS = ('AAPL', 'AMD', 'ANET', 'CRWD', 'GOOGL', 'MSFT', 'NET', 'NOW', 'NVDA', 'PANW')
FORMS = {'10-K', '10-K/A', '10-Q', '10-Q/A'}
# These confirmations appear in the issuers' equity footnotes and use custom XBRL tags.
VERIFIED_ISSUANCE = {
    'AAPL': (2024, 2025, 2026),  # FY2026 Form 10-K, note 10: common stock issued net of withholding.
    'GOOGL': (2023, 2024, 2025),  # FY2025 Form 10-K, statement of stockholders’ equity.
}
# The audited comparative balance sheets show no noncurrent financial debt on these dates.
VERIFIED_ZERO_LONG_TERM_DEBT = {
    'ANET': ('2024-12-31','2025-12-31'),  # FY2025 Form 10-K, consolidated balance sheets.
    'PANW': ('2025-07-31',),  # FY2026 Form 10-K, consolidated balance sheets and note 11.
}
RELEASED_Q4_EPS = {
    ('AAPL','2026-09-26'): (2.10,'2026-11-03','https://www.apple.com/newsroom/2026/11/apple-reports-fourth-quarter-results/'),
}


# The order gives priority to the consolidated line and only then to equivalent legacy tags.
FLOWS = {
    'revenue': ('RevenueFromContractWithCustomerExcludingAssessedTax',
                'RevenueFromContractWithCustomerIncludingAssessedTax', 'Revenues', 'SalesRevenueNet'),
    'costOfRevenue': ('CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'),
    'grossProfit': ('GrossProfit',),
    'researchAndDevelopment': ('ResearchAndDevelopmentExpense',),
    'marketingAndSales': ('SellingAndMarketingExpense',),
    'generalAndAdministrative': ('GeneralAndAdministrativeExpense',),
    'sellingGeneralAndAdministrative': ('SellingGeneralAndAdministrativeExpense',),
    'totalCosts': ('CostsAndExpenses',),
    'operatingIncome': ('OperatingIncomeLoss',),
    'incomeBeforeTax': ('IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
                        'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'),
    'taxProvision': ('IncomeTaxExpenseBenefit',),
    'netIncome': ('NetIncomeLoss', 'ProfitLoss'),
    'depreciationAndAmortization': ('DepreciationDepletionAndAmortization', 'DepreciationDepletionAndAmortizationPropertyPlantAndEquipment',
                                    'DepreciationAmortizationAndAccretionNet'),
    'stockBasedCompensation': ('ShareBasedCompensation',),
    'operatingCashFlow': ('NetCashProvidedByUsedInOperatingActivities',),
    'capitalExpenditures': ('PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'),
    'investingCashFlow': ('NetCashProvidedByUsedInInvestingActivities',),
    'financingCashFlow': ('NetCashProvidedByUsedInFinancingActivities',),
    'financeLeasePrincipal': ('FinanceLeasePrincipalPayments', 'RepaymentsOfCapitalLeaseObligations'),
    'repurchases': ('PaymentsForRepurchaseOfCommonStock', 'PaymentsForRepurchaseOfEquity'),
    'dividendsPaid': ('PaymentsOfDividendsCommonStock', 'PaymentsOfDividends'),
}
BALANCE = {
    'cashAndEquivalents': ('CashAndCashEquivalentsAtCarryingValue',),
    'shortTermInvestments': ('ShortTermInvestments', 'MarketableSecuritiesCurrent',
                             'AvailableForSaleSecuritiesCurrent', 'AvailableForSaleDebtSecuritiesCurrent',
                             'AvailableForSaleSecuritiesDebtSecuritiesCurrent'),
    'longTermInvestments': ('MarketableSecuritiesNoncurrent', 'LongTermInvestments',
                            'AvailableForSaleSecuritiesNoncurrent', 'AvailableForSaleDebtSecuritiesNoncurrent'),
    'accountsReceivable': ('AccountsReceivableNetCurrent',),
    'inventories': ('InventoryNet',),
    'currentAssets': ('AssetsCurrent',),
    'propertyAndEquipment': ('PropertyPlantAndEquipmentNet',),
    'goodwill': ('Goodwill',),
    'totalAssets': ('Assets',),
    'accountsPayable': ('AccountsPayableCurrent',),
    'currentLiabilities': ('LiabilitiesCurrent',),
    'shortTermDebt': ('DebtCurrent', 'LongTermDebtCurrent', 'ConvertibleDebtCurrent'),
    'longTermDebt': ('LongTermDebtNoncurrent','ConvertibleDebtNoncurrent','ConvertibleLongTermNotesPayable'),
    'totalLiabilities': ('Liabilities',),
    'equity': ('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity'),
    'sharesOutstanding': ('CommonStockSharesOutstanding',),
}
PER_SHARE = {
    'basicEps': ('USD/shares', ('EarningsPerShareBasic',)),
    'dilutedEps': ('USD/shares', ('EarningsPerShareDiluted',)),
    'dividendsPerShare': ('USD/shares', ('CommonStockDividendsPerShareDeclared',)),
    'basicShares': ('shares', ('WeightedAverageNumberOfSharesOutstandingBasic',)),
    'dilutedShares': ('shares', ('WeightedAverageNumberOfDilutedSharesOutstanding',)),
}
ISSUANCE = {
    'shares': ('StockIssuedDuringPeriodSharesNewIssues', 'StockIssuedDuringPeriodSharesStockOptionsExercised',
               'StockIssuedDuringPeriodSharesEmployeeStockPurchasePlans',
               'StockIssuedDuringPeriodSharesShareBasedCompensation', 'StockIssuedDuringPeriodSharesOther'),
    'USD': ('ProceedsFromStockOptionsExercised', 'ProceedsFromStockPlans', 'ProceedsFromIssuanceOfCommonStock',
            'ProceedsFromIssuanceOfSharesUnderIncentiveAndShareBasedCompensationPlansIncludingStockOptions',
            'StockIssuedDuringPeriodValueAcquisitions','StockIssuedDuringPeriodValueShareBasedCompensation',
            'StockIssuedDuringPeriodValueTreasuryStockReissued'),
}


def days(start, end):
    return (date.fromisoformat(end) - date.fromisoformat(start)).days


def filing_url(cik, accession):
    return f'https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace("-", "")}/{accession}-index.html'


def fact_index(facts, as_of):
    index = {}
    for tag, concept in facts.items():
        for unit, rows in concept.get('units', {}).items():
            for row in rows:
                filed = row.get('filed', '')
                if (row.get('form') in FORMS and row.get('accn') and row.get('end') and
                        row['end'] <= filed <= as_of):
                    key = (tag, unit, row.get('start'), row['end'])
                    index.setdefault(key, []).append(row)
    return index


def choose_fact(index, tags, unit, start, end, anchor, allow_comparative=False):
    candidates = [(row, order) for order, tag in enumerate(tags)
                  for row in index.get((tag, unit, start, end), ())]
    if not candidates:
        return None
    # Prefer the same filing. A nearby comparative fact is safer than an unrelated later restatement.
    nearby = [(row, order) for row, order in candidates if row['accn'] == anchor['accn']
              or abs(days(row['filed'], anchor['filed'])) <= 45]
    if nearby:
        return min(nearby, key=lambda pair: (pair[0]['accn'] != anchor['accn'], pair[1],
                                             abs(days(pair[0]['filed'], anchor['filed']))))[0]
    if allow_comparative:
        return min(candidates, key=lambda pair: (pair[1],pair[0]['filed']))[0]
    return None


def find_periods(index, revenue_tags=FLOWS['revenue']):
    annual, reported_quarters = {}, {}
    for (tag, unit, start, end), observations in index.items():
        if tag not in revenue_tags or unit != 'USD' or not start:
            continue
        length = days(start, end)
        for anchor in observations:
            age = days(end, anchor['filed'])
            if age > 140:
                continue
            if anchor['form'].startswith('10-K') and anchor.get('fp') == 'FY' and 345 <= length <= 390:
                at = date.fromisoformat(end)
                prior_fiscal_year = at.month == 1 and at.day <= 7 and anchor.get('fy') == at.year-1
                selected, key = annual, at.year - int(prior_fiscal_year)
            elif (anchor['form'].startswith('10-Q') and anchor.get('fp') in ('Q1', 'Q2', 'Q3')
                  and 75 <= length <= 110 and age <= 100):
                selected, key = reported_quarters, end
            else:
                continue
            previous = selected.get(key)
            if previous is None or anchor['filed'] < previous['filed']:
                selected[key] = anchor
    if not annual:
        return annual, {}
    latest_year_end = date.fromisoformat(annual[max(annual)]['end'])
    quarterly = {}
    for end, anchor in sorted(reported_quarters.items()):
        at = date.fromisoformat(end)
        fiscal_year = at.year + (at.month > latest_year_end.month)
        quarter = int(anchor['fp'][1])
        quarterly[fiscal_year,quarter] = anchor
    return annual, quarterly


def fields_between(index, anchor, fiscal_start=None, previous_end=None, subtract_from=None, flows=FLOWS):
    out = {}
    start, end = anchor['start'], anchor['end']
    if subtract_from is not None:
        start = (date.fromisoformat(previous_end) + timedelta(days=1)).isoformat()
    for key, tags in flows.items():
        comparative = key == 'capitalExpenditures'
        direct = choose_fact(index, tags, 'USD', start, end, anchor, comparative)
        if direct is not None:
            out[key] = direct['val']
            continue
        if not (fiscal_start and previous_end and subtract_from):
            continue
        ytd = choose_fact(index, tags, 'USD', fiscal_start, end, anchor, comparative)
        earlier = choose_fact(index, tags, 'USD', fiscal_start, previous_end, subtract_from, comparative)
        if ytd is not None and earlier is not None:
            out[key] = ytd['val'] - earlier['val']
    return out


def balance_at(index, anchor, balances=BALANCE):
    end = anchor['end']
    result = {}
    for key, tags in balances.items():
        unit = 'shares' if key == 'sharesOutstanding' else 'USD'
        fact = choose_fact(index, tags, unit, None, end, anchor)
        if fact is not None:
            result[key] = fact['val']
    cash_investments = [result.pop(key) for key in ('shortTermInvestments', 'longTermInvestments') if key in result]
    if cash_investments:
        result['marketableSecurities'] = sum(cash_investments)
    if 'totalLiabilities' not in result and all(key in result for key in ('totalAssets','equity')):
        result['totalLiabilities'] = result['totalAssets']-result['equity']
    if all(key in result for key in ('shortTermDebt', 'longTermDebt')):
        short_term_debt = result['shortTermDebt']
        aggregate = choose_fact(index, ('DebtCurrent',), 'USD', None, end, anchor)
        paper = choose_fact(index, ('CommercialPaper',), 'USD', None, end, anchor)
        if aggregate is not None:
            short_term_debt = aggregate['val']
        elif paper is not None:
            short_term_debt += paper['val']
        result['totalDebt'] = short_term_debt+result['longTermDebt']
    return result


def split_factor(filed, splits):
    factor = 1
    for split in splits:
        if filed < split['date']:
            factor *= split['factor']
    return factor


def per_share_at(index, start, end, anchor, splits):
    result = {}
    for key, (unit, tags) in PER_SHARE.items():
        fact = choose_fact(index, tags, unit, start, end, anchor)
        if fact is None:
            continue
        factor = split_factor(fact['filed'], splits)
        result[key] = round(fact['val']/factor, 8) if unit != 'shares' else fact['val']*factor
    raw_shares = choose_fact(index, BALANCE['sharesOutstanding'], 'shares', None, end, anchor)
    if raw_shares is not None:
        result['sharesOutstanding'] = raw_shares['val']*split_factor(raw_shares['filed'], splits)
    return result


def ratios(row):
    revenue = row.get('revenue')
    if revenue is not None and revenue > 0:
        if 'grossProfit' not in row and 'costOfRevenue' in row:
            row['grossProfit'] = revenue-row['costOfRevenue']
        for label, amount in [('grossMarginPct', 'grossProfit'), ('operatingMarginPct', 'operatingIncome'), ('netMarginPct', 'netIncome')]:
            if amount in row:
                row[label] = round(100*row[amount]/revenue, 6)
        if 'totalCosts' not in row and 'operatingIncome' in row:
            row['totalCosts'] = revenue-row['operatingIncome']
    if 'currentAssets' in row and row.get('currentLiabilities',0) > 0:
        row['currentRatio'] = row['currentAssets']/row['currentLiabilities']
    if all(key in row for key in ('capitalExpenditures','operatingCashFlow')):
        row['freeCashFlow'] = row['operatingCashFlow']-row['capitalExpenditures']
        row['freeCashFlowBeforeFinanceLeases'] = row['freeCashFlow']
    if 'incomeBeforeTax' in row and 'operatingIncome' in row:
        row['otherIncome'] = row['incomeBeforeTax']-row['operatingIncome']


def apply_annual_ratios(row, previous):
    opening = previous.get('totalAssets')
    closing = row.get('totalAssets')
    if opening and closing:
        if 'netIncome' in row:
            row['returnOnAssetsPct'] = 100*row['netIncome']/opening
        if 'revenue' in row:
            row['assetTurnover'] = row['revenue']/opening
        if 'longTermDebt' in row:
            row['debtToAverageAssetsPct'] = 200*row['longTermDebt']/(opening+closing)
    keys = ('equity', 'longTermDebt', 'cashAndEquivalents', 'marketableSecurities')
    if not all(key in period for period in (row, previous) for key in keys):
        return
    invested = sum(period['equity'] + period['longTermDebt'] - period['cashAndEquivalents'] - period['marketableSecurities']
                   for period in (row, previous))/2
    before_tax = row.get('incomeBeforeTax',0)
    if not before_tax or invested <= 0 or not all(key in row for key in ('operatingIncome','taxProvision')):
        return
    tax_rate = row['taxProvision']/before_tax
    if before_tax > 0:
        row['roicPct'] = 100*row['operatingIncome']*(1-tax_rate)/invested


def change(row, previous, key, increases=True):
    if key not in row or key not in previous:
        return None
    return row[key] > previous[key] if increases else row[key] < previous[key]


def apply_score(row, previous, index, anchor, ticker):
    facts = [choose_fact(index, (tag,), unit, anchor['start'], anchor['end'], anchor)
             for unit, tags in ISSUANCE.items() for tag in tags]
    issued = row['year'] in VERIFIED_ISSUANCE.get(ticker,()) or any(item and item['val'] > 0 for item in facts)
    score = [
        ('Positive Gesamtkapitalrendite', row['returnOnAssetsPct'] > 0 if 'returnOnAssetsPct' in row else None),
        ('Positiver operativer Cashflow', row['operatingCashFlow'] > 0 if 'operatingCashFlow' in row else None),
        ('Höhere Gesamtkapitalrendite', change(row, previous, 'returnOnAssetsPct')),
        ('Operativer Cashflow über Nettogewinn', row['operatingCashFlow'] > row['netIncome']
         if {'operatingCashFlow','netIncome'} <= row.keys() else None),
        ('Geringere langfristige Verschuldung', change(row, previous, 'debtToAverageAssetsPct', False)),
        ('Höherer Liquiditätsgrad', change(row, previous, 'currentRatio')),
        ('Keine Ausgabe von Stammaktien', False if issued else None),
        ('Höhere Bruttomarge', change(row, previous, 'grossMarginPct')),
        ('Höherer Kapitalumschlag', change(row, previous, 'assetTurnover')),
    ]
    row['fScoreFactors'] = [{'label': label, 'passed': passed} for label, passed in score]


def report(document, ticker, as_of, splits, eps_archive, required_fields=None, *,
           flows=FLOWS, balances=BALANCE, corporate_ratios=True):
    cik = document['cik']
    index = fact_index(document['facts']['us-gaap'],as_of)
    annual_anchors, quarter_anchors = find_periods(index, flows['revenue'])
    if not annual_anchors or not quarter_anchors:
        raise ValueError(f'{ticker}: missing annual or quarterly revenue facts')
    annual, quarters = [], []
    eps_by_period = {line[0]: line for line in eps_archive.get('quarters', []) if line[-1] != 'fy-minus-9m'}

    def series_row(anchor, year, quarter=None):
        previous = quarter_anchors.get((year, quarter-1)) if quarter and quarter > 1 else None
        q1 = quarter_anchors.get((year, 1))
        fiscal_start = (annual_anchors.get(year) or q1 or anchor)['start']
        end = anchor['end']
        start = (date.fromisoformat(previous['end'])+timedelta(days=1)).isoformat() if previous else anchor['start']
        result = {
            'year':year, 'periodEnd':end, 'reportedAt':anchor['filed'],
            'sourceUrl': filing_url(cik,anchor['accn']),
            **fields_between(index, anchor, fiscal_start, previous['end'] if previous else None, previous, flows),
            **balance_at(index, anchor, balances),
            **per_share_at(index, start, end, anchor, splits),
        }
        if end in VERIFIED_ZERO_LONG_TERM_DEBT.get(ticker,()):
            result.setdefault('longTermDebt',0)
        if quarter:
            result['period'] = f'Q{quarter} {year}'
            if 'dilutedEps' not in result and end in eps_by_period and eps_by_period[end][1] <= as_of:
                result['dilutedEps'] = eps_by_period[end][2]
            release = RELEASED_Q4_EPS.get((ticker,end))
            if release and release[1] <= as_of:
                result['dilutedEps'], _, result['epsSourceUrl'] = release
        if corporate_ratios:
            ratios(result)
        return result

    for year, anchor in sorted(annual_anchors.items())[-12:]:
        row = series_row(anchor, year)
        previous = annual[-1] if annual and annual[-1]['year'] == year-1 else {}
        if corporate_ratios:
            apply_annual_ratios(row, previous)
            apply_score(row, previous, index, anchor, ticker)
        annual.append(row)
        if (year,3) in quarter_anchors:
            quarter_anchors[year,4] = anchor
    for (year,quarter), anchor in sorted(quarter_anchors.items())[-28:]:
        quarters.append(series_row(anchor, year, quarter))
    required = required_fields or {'revenue', 'netIncome', 'operatingIncome', 'operatingCashFlow', 'totalAssets', 'equity'}
    for row in [*annual[-3:], *quarters[-7:]]:
        if not required <= row.keys():
            raise ValueError(f'{ticker} {row["periodEnd"]}: missing {required-row.keys()}')
    return {
        'ticker':ticker, 'currency':'USD', 'annual':annual[-10:], 'quarters':quarters,
        'freeCashFlowBasis':'cashCapex',
        'methods':{
            'freeCashFlow':'Berechneter freier Cashflow: operativer Cashflow abzüglich der ausgewiesenen Anlagenkäufe. Unternehmensdefinitionen können abweichen.',
            'quarters':'Konsolidierte US-GAAP-Zahlen. Kumulierte Cashflows wurden anhand der jeweiligen SEC-Berichte in Einzelquartale umgerechnet.',
            'fScore':'Neun Tests auf Basis der veröffentlichten Jahresabschlüsse. Ein unbestimmter Test wird im Score als möglicher zusätzlicher Punkt ausgewiesen.',
        },
        'sources':[{'label':'SEC EDGAR · Letzter Jahresabschluss', 'url':annual[-1]['sourceUrl']},
                   {'label':'SEC EDGAR · Company Facts', 'url':f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json'}],
    }


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('companyfacts',type=Path)
    args.add_argument('--as-of', default=date.today().isoformat())
    args.add_argument('--output',type=Path,default=ROOT/'client/deep-research-hp-filings.json')
    arguments = args.parse_args()
    date.fromisoformat(arguments.as_of)
    markets = json.loads((ROOT/'purchase-timing/growth-market.json').read_text())
    splits = {item['ticker']:item.get('splits',[]) for item in markets}
    earnings = json.loads((ROOT/'purchase-timing/growth-earnings.json').read_text())
    reports = {}
    for ticker in TICKERS:
        company = json.loads((arguments.companyfacts/f'{ticker}.json').read_text())
        result = report(company,ticker,arguments.as_of,splits.get(ticker,[]),earnings.get(ticker,{}))
        reports[ticker] = result
        print(ticker, result['annual'][-1]['year'], result['quarters'][-1]['period'],
              result['annual'][-1]['revenue'], result['quarters'][-1]['revenue'])
    arguments.output.write_text(json.dumps(reports,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
