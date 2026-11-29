const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { aggregateOverview } = require('../client/overview-model.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('const FutureModel =');
const end = html.indexOf('\nconst PortfolioInput =', start);
assert.ok(start >= 0 && end > start, 'Locate the model used in Outlook');
const model = vm.runInNewContext(html.slice(start, end) + '\nFutureModel');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} ≈ ${expected}`);

const flat = model.projectRetirement({positions: [], years: 5, manualReturnPct: 0});
assert.equal(flat.error, undefined);
assert.equal(flat.retirementPlan.startYear, 2027);
assert.equal(flat.initial, 0);
assert.equal(flat.monthly, 150);
assert.equal(flat.positionCount, 0);
assert.equal(flat.final.positions.length, 0);
assert.equal(flat.series[11].portfolio, 1650);
assert.equal(flat.series[11].stateAllowance, 0);
assert.equal(flat.series[12].portfolio, 2340);
assert.equal(flat.series[12].contributions, 1800);
assert.equal(flat.series[12].annualStateAllowance, 540);
assert.equal(flat.series[13].stateAllowance, 540);
assert.equal(flat.series[13].annualStateAllowance, 0);
assert.equal(flat.final.contributions, 9000);
assert.equal(flat.final.stateAllowance, 2700);
assert.equal(flat.final.portfolio, 11700);
assert.equal(flat.final.gain, 0);

const position = { id: 'Example', weight: 100, totalReturnPct: 7, dividendYieldPct: 4, dividendGrowthPct: 9 };
const invested = model.projectRetirement({positions: [position], years: 5, manualReturnPct: 3});
assert.equal(invested.error, undefined);
let expected = 0;
for (let month = 1; month <= 60; month++) {
  expected += 150 * 1.07 ** ((60 - month) / 12);
  if (month % 12 === 0) expected += 540 * 1.07 ** ((60 - month) / 12);
}
near(invested.final.portfolio, expected);
near(invested.final.gain, expected - 11700);
assert.equal(invested.final.positions[0].id, position.id);
assert.equal(invested.final.dividendsCumulative, 0);
assert.equal(position.dividendYieldPct, 4);
assert.equal(model.projectRetirement({positions: [], years: 5, manualReturnPct: null}).code, 'return');

const normal = model.project({positions: [{...position, totalReturnPct: 0, dividendYieldPct: 0}], years: 5, initial: 1000, monthly: 100, reinvest: false});
assert.equal(normal.final.portfolio, 7000);
assert.equal(normal.final.stateAllowance, undefined);
const mixed = aggregateOverview([
  {id: 'growth', result: normal, dividends: false},
  {id: 'state', result: flat, dividends: false}
], 5);
assert.equal(mixed.error, undefined);
assert.equal(mixed.final.portfolio, 18700);
assert.equal(mixed.final.stateAllowance, 2700);
assert.equal(mixed.final.gain, 0);
for (const year of mixed.annual) {
  assert.equal(year.paidIn, 3000);
  assert.equal(year.annualStateAllowance, 540);
  assert.equal(year.annualPortfolioGain, 0);
}
console.log('PASS retirement funding, year-end compounding, baseline projection and Overview aggregation');
