const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const normalizeScenario = require('../client/scenario-validation.js');
const { aggregateOverview } = require('../client/overview-model.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const modelStart = html.indexOf('const FutureModel = (() => {');
const modelEnd = html.indexOf('\nconst PortfolioInput = ', modelStart);
const declarations = ['etfExpenseRatioPct', 'outlookEtfCostsNote', 'outlookProjection'].map(name => {
  const start = html.indexOf(`    function ${name}(`);
  assert.ok(start >= 0, `the running app defines ${name}`);
  return html.slice(start, html.indexOf('\n    }', start) + '\n    }'.length);
});
declarations.unshift(html.match(/^    function futureValidInput[^\n]+/m)[0]);
const { etfExpenseRatioPct, outlookEtfCostsNote, outlookProjection } = vm.runInNewContext(`
  ${html.slice(modelStart, modelEnd)}
  const futureNumber = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
  ${declarations.join('\n')}
  ({ etfExpenseRatioPct, outlookEtfCostsNote, outlookProjection });
`);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`);
const etf = { asset_type: 'etf', name: 'Income ETF', etf_profile: { annual_expense_ratio_pct: 0.35 } };
const issuerEtf = { asset_type: 'etf', name: 'Info Tech', fundamentals_reference: { ter_percent: 0.15 } };
const unverified = { asset_type: 'etf', name: 'Unverified fund', etf_profile: { annual_expense_ratio_pct: null } };
const stock = { asset_type: 'stock', name: 'Stock', etf_profile: { annual_expense_ratio_pct: 0.1 } };
assert.equal(etfExpenseRatioPct(etf), 0.35);
assert.equal(etfExpenseRatioPct(issuerEtf), 0.15);
assert.equal(etfExpenseRatioPct(unverified), null);
assert.equal(etfExpenseRatioPct(stock), null);
assert.equal(etfExpenseRatioPct({ ...etf, etf_profile: { annual_expense_ratio_pct: 0 } }), 0);
assert.equal(etfExpenseRatioPct({ ...etf, etf_profile: { annual_expense_ratio_pct: '0.35' } }), null);

const base = { source: 'manual', includeEtfCosts: false, years: 5, monthly: 0, reinvest: false };
const held = [etf, stock].map(({ name: id, ...instrument }) => ({ id,
  stock: { name: id, ...instrument }, weight: 1, totalReturnPct: 8, priceReturnPct: 5, dividendYieldPct: 0 }));
function project(settings, rows = held, dividends = false, retirement = false) {
  return outlookProjection({ ...base, ...settings }, rows, 10000, dividends, 0, retirement)(5, true);
}
const gross = project();
const net = project({ includeEtfCosts: true });
near(gross.final.portfolio, 10000 * 1.08 ** 5);
near(net.final.positions[0].value, 5000 * (1.08 * (1 - 0.0035)) ** 5);
near(net.final.positions[1].value, gross.final.positions[1].value);
near(net.annualHoldings[0].portfolio, gross.annualHoldings[0].portfolio);
near(net.annualHoldings.at(-1).portfolio, net.final.portfolio);

const historical = { source: '5y', includeEtfCosts: true };
near(project(historical).final.portfolio, gross.final.portfolio);
near(project(historical, [{ ...held[0], customReturn: true }, held[1]]).final.portfolio, net.final.portfolio);
for (const source of ['5y', '10y', 'all']) {
  assert.equal(outlookEtfCostsNote({ ...historical, source }, held.slice(0, 1)), '');
}
const unknown = [{ ...held[0], stock: unverified }];
near(project({ includeEtfCosts: true }, unknown).final.portfolio, project({}, unknown).final.portfolio);
assert.match(outlookEtfCostsNote({ ...base, includeEtfCosts: true }, unknown), /No verified expense ratio for Unverified fund/);
assert.equal(outlookEtfCostsNote(base, unknown), '');

const income = [{ ...held[0], dividendYieldPct: 3 }];
const netIncome = project({ includeEtfCosts: true }, income, true);
const grossIncome = project({}, income, true);
near(netIncome.final.cash, grossIncome.final.cash);
assert.ok(netIncome.final.portfolio < grossIncome.final.portfolio);
const retirement = project({}, held, false, true);
const netRetirement = project({ includeEtfCosts: true }, held, false, true);
assert.ok(netRetirement.final.portfolio < retirement.final.portfolio);
near(netRetirement.final.contributions, retirement.final.contributions);
near(netRetirement.final.stateAllowance, retirement.final.stateAllowance);
const overview = aggregateOverview([{ id: 'growth', result: net }, { id: 'income', result: netIncome, dividends: true }], 5);
near(overview.final.portfolio, net.final.portfolio + netIncome.final.portfolio);

const reject = () => { throw new Error('Invalid settings'); };
assert.equal(normalizeScenario({ includeEtfCosts: true }, reject).includeEtfCosts, true);
assert.equal(normalizeScenario({ includeEtfCosts: false }, reject).includeEtfCosts, false);
assert.equal(normalizeScenario({}, reject).includeEtfCosts, undefined);
assert.throws(() => normalizeScenario({ includeEtfCosts: 'true' }, reject), /Invalid settings/);
console.log('PASS ETF expense ratios, annual cost compounding, historical net returns, dividends, retirement, Overview and saved settings');
