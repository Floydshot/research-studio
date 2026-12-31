import assert from 'node:assert/strict';
import { estimateFairValue, estimateListedSalesFairValue } from '../server/eulerpool-valuation-model.mjs';
import { estimateCatalogFairValue } from './lib/catalog-fair-value.mjs';

const row = (year, meanPrice, eps, salesPerShare, operatingProfitPerShare) => ({
  year, meanPrice, eps, salesPerShare, operatingProfitPerShare, currency: 'USD', shareBasis: 'ordinary'
});
const history = [row(2024, 60, 3, 10, 4), row(2023, 45, 3, 9, 3), row(2025, 65, 5, 13, 5)];
const input = {history, quote: 70, currency: 'USD'};
const actual = estimateFairValue(input);
assert.equal(actual.reason, null);
assert.equal(actual.method, 'earnings');
assert.equal(actual.fairValue, 80);
assert.equal(actual.upsidePct, 100 * (80 / 70 - 1));
assert.deepEqual(actual.fiscalYears, [2025, 2024, 2023]);
assert.equal(actual.components.sales.value, (5 + 6 + 5) / 3 * 13);
assert.equal(actual.components.operatingProfit.value, (13 + 15 + 15) / 3 * 5);

const estimates = {year: 2026, eps: 7, salesPerShare: 17, operatingProfitPerShare: 6};
const estimate = estimateFairValue({...input, estimates});
assert.equal(estimate.fairValue, 96);
assert.equal(estimate.components.earnings.weight, 0.5);
assert.equal(estimateFairValue({...input, estimates: {...estimates, year: 2025}}).fairValue, 80);
assert.equal(estimateFairValue({...input, estimates: {...estimates, currency: 'EUR'}}).fairValue, 80);
assert.equal(estimateFairValue({...input, estimates: {...estimates, shareBasis: 'ADS'}}).fairValue, 80);
assert.equal(estimateFairValue({...input, quote: null}).upsidePct, null);
assert.equal(estimateFairValue({...input, estimates}, {analystWeight: 0}).fairValue, 80);
assert.equal(estimateFairValue({...input, estimates}, {analystWeight: 1}).fairValue, 112);
assert.equal(estimateFairValue(input, {headline: 'mean-of-components'}).fairValue,
  (actual.fairValue + actual.components.sales.value + actual.components.operatingProfit.value) / 3);

const volatile = [history[0], {...history[1], eps: 1}, history[2]];
const salesFallback = estimateFairValue({...input, history: volatile});
assert.equal(salesFallback.components.earnings.originalDispersion, 45 / 13);
assert.equal(salesFallback.fairValue, actual.components.sales.value);
assert.equal(salesFallback.method, 'earnings-sales-fallback');
const boundary = [row(2025, 50, 2, 10, 4), row(2024, 20, 2, 8, 3), row(2023, 20, 2, 8, 3)];
assert.equal(estimateFairValue({...input, history: boundary}).components.earnings.basis, 'own-multiple');
const recovery = estimateFairValue({...input, history: [history[0], {...history[1], eps: -1}, history[2]]}, {headline: 'mean-of-components'});
assert.equal(recovery.method, 'loss-recovery-sales');
assert.equal(recovery.fairValue, actual.components.sales.value);
assert.equal(estimateFairValue({...input, financial: true}).fairValue, 80);
assert.equal(estimateFairValue({...input, financial: true}).components.sales, null);
assert.equal(estimateFairValue({...input, financial: true, history: volatile}).reason, 'no-comparable-financial-earnings-multiple');
const insurance = estimateFairValue({...input, financial: true, insuranceSales: true, history: volatile});
assert.equal(insurance.method, 'financial-insurance-sales-fallback');
assert.equal(insurance.fairValue, actual.components.sales.value);
assert.equal(estimateFairValue({...input, financial: true, insuranceSales: true}).method, 'financial-earnings');
const volatileInsuranceSales = [volatile[0], {...volatile[1], salesPerShare: 1}, volatile[2]];
assert.equal(estimateFairValue({...input, financial: true, insuranceSales: true, history: volatileInsuranceSales}).fairValue, null);
assert.equal(estimateFairValue({...input, history: history.slice(1)}).reason, 'three-consecutive-fiscal-year-price-means-required');
assert.equal(estimateFairValue({...input, history: [history[0], {...history[1], year: 2022}, history[2]]}).fairValue, null);
assert.equal(estimateFairValue({...input, latest: {...history[2], currency: 'EUR'}}).reason, 'currency-or-share-basis-mismatch');
assert.equal(estimateFairValue({...input, latest: {...history[2], shareBasis: 'ADS'}}).reason, 'currency-or-share-basis-mismatch');
assert.equal(estimateFairValue({...input, currency: undefined}).reason, 'missing-currency');
assert.throws(() => estimateFairValue(input, {analystWeight: 1.01}), RangeError);

const listedOn = '2024-03-21';
const listedHistory = [
  {...row(2024, 60, -3, 10, -1), start: listedOn, priceDays: 197},
  {...row(2025, 65, 5, 13, 5), start: '2025-01-01', priceDays: 250}
];
const listedInput = {history: listedHistory, listedOn, currency: 'USD', estimates: {...estimates, currency: 'USD'}};
const listedEstimate = estimateListedSalesFairValue(listedInput, {analystWeight: 0.5});
assert.equal(listedEstimate.method, 'limited-history-sales');
assert.equal(listedEstimate.fairValue, ((6 + 5) / 2) * 15);
assert.deepEqual(listedEstimate.fiscalYears, [2025, 2024]);
assert.equal(estimateListedSalesFairValue({...listedInput, estimates: {...estimates, currency: 'EUR'}}, {analystWeight: 0.5}).fairValue, 5.5 * 13);
assert.equal(estimateListedSalesFairValue({...listedInput, listedOn: '2024-03-20'}, {analystWeight: 0.5}), null);
assert.equal(estimateListedSalesFairValue({...listedInput, history: [listedHistory[0]]}, {analystWeight: 0.5}), null);
assert.equal(estimateListedSalesFairValue({...listedInput, history: [{...listedHistory[0], priceDays: 120}, listedHistory[1]]}, {analystWeight: 0.5}), null);
assert.equal(estimateListedSalesFairValue({...listedInput, history: [listedHistory[0], {...listedHistory[1], year: 2026}]}, {analystWeight: 0.5}), null);
assert.equal(estimateListedSalesFairValue({...listedInput, history: [listedHistory[0], {...listedHistory[1], currency: 'EUR'}]}, {analystWeight: 0.5}), null);
assert.equal(estimateListedSalesFairValue({...listedInput, history: [{...listedHistory[0], salesPerShare: 4}, listedHistory[1]]}, {analystWeight: 0.5}), null);
assert.equal(estimateFairValue({...input, history: listedHistory}).fairValue, null);

const catalogInput = { ticker: 'TEST', isin: 'US0378331005', currency: 'USD', fairInput: input,
  latestAnnual: { year: 2025, periodEnd: '2025-12-31', reportedAt: '2026-02-02' },
  provenance: { shareBasis: 'ordinary share' } };
const date = '2026-12-31';
const releaseDate = '2026-12-30';
const source = 'https://example.com/estimates';
const recipe = { isin: catalogInput.isin, currency: 'USD', referenceTradingCurrency: 'USD', metric: 'earnings',
  aggregation: 'median', anchorFiscalYear: 2025, history: [{year:2025,multiple:12},{year:2024,multiple:18},{year:2023,multiple:60}],
  current: { basis:'forecast', value:6, fiscalYear:2027, observedAt:`${date}T14:00:00Z`, source } };
const audited = estimateCatalogFairValue(catalogInput, { recipe, date, asOf: `${date}T15:00:00Z` });
assert.equal(audited.fairValue, 108);
assert.equal(audited.forecastFiscalYear, 2027);
assert.equal(audited.inputBasis, 'forecast');
assert.equal(audited.signalEligible, true);
assert.equal(estimateCatalogFairValue(catalogInput, { recipe, date, asOf: `${date}T13:00:00Z` }).fairValue, 80);
assert.equal(estimateCatalogFairValue(catalogInput, { recipe:{...recipe,isin:'US5949181045'}, date }).fairValue, 80);
assert.equal(estimateCatalogFairValue(catalogInput, { recipe, date:'2027-04-15' }).fairValue, 80);
assert.equal(estimateCatalogFairValue(catalogInput, { recipe, date:'2027-04-15' }).signalEligible, false);

const consensus = { valuationUnit:'ordinary share', currency:'USD', source, sourceSnapshotDate:releaseDate,
  years: {2026:{eps:7}} };
assert.equal(estimateCatalogFairValue(catalogInput, { forecast:consensus, date }).fairValue, 112);
assert.equal(estimateCatalogFairValue(catalogInput, { forecast:{...consensus,valuationUnit:'ADS'}, date }).fairValue, 80);
assert.equal(estimateCatalogFairValue(catalogInput, { forecast:{...consensus,sourceSnapshotDate:null}, date }).fairValue, 80);

const distributionRecipe = { ...recipe, metric:'distributions', aggregation:'inverse-mean',
  history:[{year:2025,multiple:0.03},{year:2024,multiple:0.04},{year:2023,multiple:0.05}],
  current: { basis:'reported', value:4, period:'2026-09-30', publishedAt:releaseDate, source } };
const distribution = estimateCatalogFairValue(catalogInput, { recipe:distributionRecipe, date });
assert.equal(distribution.fairValue, 100);
assert.equal(distribution.inputBasis, 'distribution');

console.log('PASS Fair Value multiples, audited methods, dated consensus, unit validation and limited listing history');
