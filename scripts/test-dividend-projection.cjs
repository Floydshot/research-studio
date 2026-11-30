const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('const FutureModel =');
const end = html.indexOf('\nconst PortfolioInput =', start);
assert.ok(start >= 0 && end > start, 'Locate the model used in Outlook');
const model = vm.runInNewContext(html.slice(start, end) + '\nFutureModel');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < Math.max(1e-7, Math.abs(expected) * 1e-12), `${actual} ≈ ${expected}`);

const main = {id: 'Income', weight: 100, totalReturnPct: 7, dividendYieldPct: 4.87658, dividendGrowthPct: 19.50297};
const baseline = {initial: 10000, monthly: 100, years: 30, reinvest: true, dividendTaxRate: 0};
const project = (position, options = {}) => {
  const result = model.project({...baseline, ...options, positions: Array.isArray(position) ? position : [position]});
  assert.equal(result.error, undefined);
  return result;
};
const closedForm = (initial, monthly, month, annualRatePct) => {
  const grossFactor = (1 + annualRatePct / 100) ** (1 / 12);
  return initial * grossFactor ** month + monthly * Array.from({length: month}, (_, i) => grossFactor ** i).reduce((sum, part) => sum + part, 0);
};

// Gross total return remains exactly the chosen assumption even when historical
// DPS growth reaches the distribution constraint for many years.
for (const totalReturnPct of [0, 7, -20]) {
  for (const dividendYieldPct of [0, 1, main.dividendYieldPct]) {
    const stress = project({...main, totalReturnPct, dividendYieldPct});
    for (const row of stress.series) {
      near(row.portfolio, closedForm(baseline.initial, baseline.monthly, row.month, totalReturnPct));
      near(row.cash, 0);
    }
    if (dividendYieldPct === 0) {
      assert.equal(stress.final.dividendsCumulative, 0);
      assert.equal(stress.dividendConstraints.length, 0);
    }
  }
}
const twoPositions = project([{...main, weight: 40}, {id: 'Growth', weight: 60, totalReturnPct: 12, dividendYieldPct: 0}]);
near(twoPositions.final.portfolio, closedForm(4000, 40, 360, 7) + closedForm(6000, 60, 360, 12));

const gross = project(main);
const net = project(main, {dividendTaxRate: model.DIVIDEND_TAX_RATE});
const paidOut = project(main, {reinvest: false, dividendTaxRate: model.DIVIDEND_TAX_RATE});
assert.equal(net.dividendConstraints.length, 1);
assert.equal(net.dividendConstraints[0].id, main.id);
assert.ok(net.dividendConstraints[0].firstYear > 1 && net.dividendConstraints[0].firstYear < 10);
assert.ok(net.dividendConstraints[0].months > 240);
assert.ok(paidOut.final.wealth < net.final.wealth && net.final.wealth < gross.final.wealth);
for (const result of [net, paidOut]) {
  const factor = 1 - model.DIVIDEND_TAX_RATE;
  for (let month = 1; month <= 360; month++) {
    const row = result.series[month], earlier = result.series[Math.max(0, month - 12)];
    near(row.dividendsNetCumulative, row.dividendsCumulative * factor);
    near(row.dividendTaxesCumulative, row.dividendsCumulative - row.dividendsNetCumulative);
    near(row.last12MonthsDividends, row.dividendsCumulative - earlier.dividendsCumulative);
    near(row.last12MonthsDividendsNet, row.annualDividendInitialNet + row.annualDividendContributionsNet + row.annualDividendReinvestedNet);
    near(row.dividendsAnnualRunRateNet, row.dividendsAnnualRunRate * factor);
    near(row.wealth, result.reinvest ? row.portfolio : row.portfolio + row.dividendsNetCumulative);
    if (result.reinvest) near(row.cash, 0);
    else near(row.annualDividendReinvestedNet, 0);
  }
  near(result.final.dividendsAnnualRunRate, result.final.positions[0].annualDividendRunRate);
  near(result.final.dividendsAnnualRunRateNet, result.final.positions[0].annualDividendRunRateNet);
}

// A real lower-growth path remains independent from the return input until
// the actual available monthly distribution budget would be exceeded.
const low = {id: 'Low yield', weight: 100, totalReturnPct: 7, dividendYieldPct: 1, dividendGrowthPct: 5};
const noContributions = {initial: 10000, monthly: 0, years: 5, reinvest: false};
const lowGrowth = project(low, noContributions);
assert.equal(lowGrowth.dividendConstraints.length, 0);
near(lowGrowth.initialDividendGrossAnnual, 100);
near(lowGrowth.series[12].last12MonthsDividends, 100);
near(lowGrowth.series[24].last12MonthsDividends, 105);
near(lowGrowth.series[12].dividendsAnnualRunRate, 105);
const shrinking = project({...low, dividendGrowthPct: -50}, noContributions);
near(shrinking.series[24].last12MonthsDividends, 50);

// Without gross gains and with no tax, payout removes exactly that money out
// of invested capital. Even extreme DPS history cannot create extra wealth.
const flatPayout = project({...main, totalReturnPct: 0, dividendGrowthPct: 40.9463}, {monthly: 0, reinvest: false});
near(flatPayout.final.wealth, 10000);
assert.ok(flatPayout.final.cash > 0 && flatPayout.final.portfolio > 0);
assert.ok(flatPayout.dividendConstraints.length > 0);

console.log('PASS gross total return identity, dividend growth, taxes, payouts, savings timing and historical DPS stress cases');
