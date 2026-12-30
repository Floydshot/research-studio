import assert from 'node:assert/strict';
import { computeQualityScores, qualityScoreInputs } from '../server/eulerpool-quality-score.mjs';

const options = { asOf: '2026-12-30' };
const entry = (ticker, strength = 1, sector = 'Technology', market = 'us') => ({
  ticker, market, sector, currency: 'USD', annual: [2021, 2022, 2023, 2024, 2025].map(year => ({
    year, periodEnd: `${year}-12-31`, reportedAt: `${year + 1}-02-01`, revenue: 200,
    grossProfit: 30 + (year - 2021) * strength, operatingIncome: 40 + strength,
    incomeBeforeTax: 40 + strength, taxProvision: (40 + strength) / 4,
    netIncome: year < 2022 ? -1 : strength, equity: 120, totalDebt: 50 - strength,
    totalAssets: 200, cashAndEquivalents: 20, operatingCashFlow: 80 + strength,
    capitalExpenditures: -20, interestExpense: 0.1
  }))
});

const { values, fiscalYear, usesUndatedFilings } = qualityScoreInputs(entry('AAA', 2), options);
assert.equal(fiscalYear, 2025);
assert.equal(usesUndatedFilings, false);
assert.deepEqual(values, {
  gross_profitability: 38 / 200, return_on_capital: 42 * 0.75 / 148, cash_return: 62 / 200,
  margin_stability: 0, profitable_years: 0.8, low_debt: 48 / 200, interest_cover: 50,
  profit_growth: 6 / 200
});

const absent = entry('MISSING');
absent.annual = absent.annual.slice(-3);
delete absent.annual.at(-1).interestExpense;
const testRows = [entry('HIGH', 3), entry('LOW'), entry('ABROAD', 3, 'Technology', 'international'),
  { ...entry('BANK'), sector: 'Financials' }, { ...entry('INSURER'), financial: true },
  { ...entry('ETF'), fund: {} }, absent];
const [high, low, abroad, bank, insurer, fund, missing] = computeQualityScores(testRows, options);
assert.equal(high.score, 100);
assert.equal(low.score, 0);
assert.equal(high.status, 'proxy');
assert.equal(high.universeSize, 2);
assert.equal(high.inputRanks.low_debt.percentile, 100);
assert.equal(high.inputRanks.interest_cover.percentile, 50);
assert.equal(abroad.status, 'insufficient-peers');
assert.equal(bank.status, 'excluded-financial');
assert.equal(insurer.status, 'excluded-financial');
assert.equal(fund.status, 'excluded-fund');
assert.equal(missing.status, 'insufficient-weight');
assert.equal(missing.measuredWeight, 50);
assert.equal(missing.inputValues.interest_cover, null);
absent.annual.at(-1).interestExpense = 1;
assert.equal(computeQualityScores(testRows, options).at(-1).measuredWeight, 60);
assert.equal(computeQualityScores(testRows, options).at(-1).status, 'proxy');

const peers = Array.from({ length: 30 }, (_, index) => entry(`T${index}`, index + 1));
const outOfSector = entry('OUT', 35, 'Industrials');
const thresholdRanks = computeQualityScores([...peers, outOfSector], options);
assert.equal(thresholdRanks[0].inputRanks.gross_profitability.peerCount, 30);
assert.equal(thresholdRanks[0].inputRanks.gross_profitability.peerScope, 'sector');
assert.equal(thresholdRanks.at(-1).inputRanks.gross_profitability.peerCount, 31);
assert.equal(thresholdRanks.at(-1).inputRanks.gross_profitability.peerScope, 'market');
assert.equal(computeQualityScores([...peers.slice(1), outOfSector], options)[0].inputRanks.gross_profitability.peerScope, 'market');
assert.equal(computeQualityScores([entry('ONE'), entry('TWO')], options)[0].score, 50);

const future = entry('FUTURE');
future.annual.at(-1).reportedAt = '2027-01-05';
assert.equal(qualityScoreInputs(future, options).fiscalYear, 2024);
delete future.annual.at(-1).reportedAt;
assert.equal(qualityScoreInputs(future, options).usesUndatedFilings, true);
assert.equal(qualityScoreInputs(future, { ...options, allowUndatedFilings: false }).fiscalYear, 2024);
future.annual.at(-2).currency = 'EUR';
assert.equal(qualityScoreInputs(future, options).values.gross_profitability, null);
assert.throws(() => qualityScoreInputs(future, { asOf: '2026-02-31' }), RangeError);

console.log('PASS Quality Score inputs, peer thresholds, ties, currency and filing-date limits');
