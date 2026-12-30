import assert from 'node:assert/strict';
import { comparePredictions } from './lib/eulerpool-replay-compare.mjs';

const first = 'US0378331005', second = 'US30303M1027', third = 'US5949181045';
const fourth = 'US0231351067', fifth = 'US67066G1040', sixth = 'US02079K3059';
const observedAt = '2026-03-30T12:00:00Z';
const sample = (isin, fairValue, currency, upsidePct, extra = {}) => ({
  isin, fairValue, currency, upsidePct, observedAt, ...extra
});

const predictions = [sample(first, 200, 'USD', 10, {ticker: 'TICKER.US'}), sample(second, 105, 'EUR', -5),
  sample(third, null, 'USD', null), sample(fourth, 20, 'USD', -12), sample(sixth, 10, 'USD', 1)];
const observations = [sample(first, 100, 'EUR', 11, {ticker: 'TICKER.DE'}), sample(second, 100, 'EUR', 5),
  sample(third, 1400, 'USD', 2), sample(fourth, 20, 'USD', -12), sample(fifth, 20, 'USD', -12)];
const verified = rate => ({rate, asOf: '2026-03-27', source: 'https://data.ecb.europa.eu/sample', verified: true});
const result = comparePredictions(predictions, observations, {excludeIsins: [first], fx: {USD: verified(2)}});
assert.deepEqual(result.counts, {predictionRows: 5, observationRows: 5, predictionIsins: 5, observationIsins: 5,
  invalidPredictions: 0, invalidObservations: 0, duplicatePredictionIsins: 0, duplicateObservationIsins: 0,
  predictionValues: 4, observationValues: 5, pairedIsins: 4, comparable: 3});
assert.equal(result.stats.exactCent, 2);
assert.equal(result.stats.within5Pct, 3);
assert.equal(result.stats.sameUpsideDirection, 2);
assert.equal(result.stats.medianAbsoluteUpsideErrorPp, 1);
assert.equal(result.holdoutStats.total, 4);
assert.equal(result.holdoutStats.compared, 2);
assert.equal(result.holdoutStats.exactCent, 1);
assert.equal(result.holdoutStats.sameUpsideDirection, 1);
assert.ok(Math.abs(result.holdoutStats.medianAbsoluteErrorPct - 2.5) < 1e-10);
assert.equal(result.rows[0].comparisonCurrency, 'EUR');
assert.equal(result.rows[0].modelEur, 100);
assert.equal(result.rows[0].fxDate, '2026-03-27');
assert.equal(result.rows[2].reason, 'no-model-value');
assert.equal(result.rows[4].reason, 'no-observation');
assert.equal(result.rows[5].reason, 'no-prediction');

const noFx = comparePredictions(predictions, observations);
assert.equal(noFx.rows[0].reason, 'unverified-fx');
assert.equal(noFx.rows[3].comparisonCurrency, 'USD');
assert.equal(noFx.rows[3].exactCent, true);
assert.equal(noFx.rows[3].modelEur, null);
const old = {...verified(2), asOf: '2026-03-10'};
const future = {...verified(2), asOf: '2026-03-31'};
const unverified = {...verified(2), verified: false};
const misleadingHost = {...verified(2), source: 'https://data.ecb.europa.eu.example.net/'};
for (const USD of [old, future, unverified, misleadingHost, 2]) {
  assert.equal(comparePredictions(predictions, observations, {fx: {USD}}).rows[0].reason, 'unverified-fx');
}
const fx = {base: 'EUR', rates: {EUR: 1, USD: 2}, status: 'previous', as_of: '2026-03-27',
  source_url: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'};
assert.equal(comparePredictions(predictions, observations, {fx}).rows[0].comparisonCurrency, 'EUR');
const basisConflict = comparePredictions(
  [sample(first, 20, 'USD', 1, {shareBasis: 'ordinary'})],
  [sample(first, 20, 'USD', 1, {shareBasis: 'ADR'})]
);
assert.equal(basisConflict.rows[0].reason, 'share-basis-mismatch');
const conflicting = comparePredictions([...predictions, predictions[0], {}], observations);
assert.equal(conflicting.counts.duplicatePredictionIsins, 1);
assert.equal(conflicting.counts.invalidPredictions, 1);
assert.equal(conflicting.rows[0].reason, 'duplicate-identity');
assert.equal(comparePredictions([], []).stats.medianAbsoluteErrorPct, null);

console.log('PASS Valuation comparison ISIN matches, qualified ECB FX, coverage, errors and holdout exclusions');
