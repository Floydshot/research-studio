'use strict';

const assert = require('node:assert/strict');
const formula = require('../client/deep-research-formula.js');
const keys = ['revenue', 'netIncome', 'segments:0'];
const read = (row, key) => row[key];
const rows = [
  { date:'2020-12-31', revenue:10, netIncome:5, 'segments:0':1 },
  { date:'2021-12-31', revenue:20, netIncome:null, 'segments:0':2 },
  { date:'2022-12-31', revenue:40, netIncome:10, 'segments:0':4 }
];
const series = (text, data = rows, interval) => formula.evaluate(formula.parse(text, keys), data, read, interval);

assert.deepEqual(series('revenue + 2 * segments:0'), [12, 24, 48]);
assert.deepEqual(series('(revenue − 2) ÷ 2'), [4, 9, 19]);
assert.deepEqual(series('−2^2 + 2^-2 + 2^3^2'), [508.25, 508.25, 508.25]);
assert.deepEqual(series('revenue * 1.5e-1'), [1.5, 3, 6]);
assert.deepEqual(series('(revenue / 2)[1]'), [null, 5, 10]);
assert.deepEqual(series('netIncome / (revenue − revenue)'), [null, null, null]);
assert.deepEqual(series('revenue^2000'), [null, null, null]);
assert.deepEqual(series('avg(revenue,2)'), [null, 15, 30]);
assert.deepEqual(series('median(revenue,2)'), [null, 15, 30]);
assert.deepEqual(series('median(revenue,3)'), [null, null, 20]);
assert.deepEqual(series('min(revenue,2) + max(revenue,2)'), [null, 30, 60]);
assert.deepEqual(series('sum(netIncome,2)'), [null, null, null]);
assert.deepEqual(series('growth(revenue,1)'), [null, 100, 100]);
assert.deepEqual(series('growth(revenue,2)'), [null, null, 300]);
assert.deepEqual(series('cagr(revenue,2)'), [null, null, 100]);
assert.deepEqual(series('pct(netIncome,revenue)'), [50, null, 25]);
assert.deepEqual(series('ttm(revenue)'), [10, 20, 40]);
assert.deepEqual(formula.parse('pct(revenue,netIncome)[1]', keys).keys, ['revenue', 'netIncome']);
assert.equal(formula.parse('-growth(revenue,1)', keys).unit, 'percent');
assert.equal(formula.parse('ttm(netIncome)', keys).unit, null);

const quarters = [
  { date:'2024-12-31', revenue:1 },
  { date:'2025-03-31', revenue:2 },
  { date:'2025-06-30', revenue:4 },
  { date:'2025-09-30', revenue:8 },
  { date:'2025-12-31', revenue:16 }
];
assert.deepEqual(series('ttm(revenue)', quarters, 'quarter'), [null, null, null, 15, 30]);
assert.deepEqual(series('ttm(revenue)', quarters, 'ttm'), [1, 2, 4, 8, 16]);
assert.deepEqual(series('cagr(revenue,4)', quarters, 'quarter'), [null, null, null, null, 1500]);

const interrupted = quarters.filter((_, index) => index !== 2);
assert.deepEqual(series('ttm(revenue)', interrupted, 'quarter'), [null, null, null, null]);
assert.deepEqual(series('avg(revenue,2)', interrupted, 'quarter'), [null, 1.5, null, 12]);
assert.deepEqual(series('revenue[1]', interrupted, 'quarter'), [null, 1, null, 8]);
assert.deepEqual(series('growth(netIncome,1)', [{netIncome:-5}, {netIncome:-3}]), [null, null]);
assert.deepEqual(series('cagr(netIncome,1)', [{netIncome:5}, {netIncome:-3}]), [null, null]);

for (const text of [
  '', 'missingMetric', 'false', 'netIncome = 3', 'avg(revenue,0)', 'avg(revenue,121)',
  'growth(revenue,2.5)', 'revenue[-1]', 'pct(netIncome)', 'mean(revenue,2)', 'revenue +',
  'revenue()', 'ttm(revenue,4)', 'revenue[1', '1e1000', '('.repeat(28) + '1' + ')'.repeat(28),
  '2+'.repeat(51) + '1', '0'.repeat(241), ' '.repeat(240) + '1'
]) assert.throws(() => formula.parse(text, keys), Error, text || 'empty formula');

console.log('PASS Research Charting arithmetic, functions, periods, gaps, and invalid inputs');
