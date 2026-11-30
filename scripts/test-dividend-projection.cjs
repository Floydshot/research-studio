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

// Gross total return and the starting yield alone determine the default path.
// Historical DPS can be extreme, different, or missing without changing it.
for (const totalReturnPct of [0, 7, -20]) {
  for (const dividendYieldPct of [0, 1, main.dividendYieldPct]) {
    const stress = project({...main, totalReturnPct, dividendYieldPct});
    for (const row of stress.series) {
      near(row.portfolio, closedForm(baseline.initial, baseline.monthly, row.month, totalReturnPct));
      near(row.cash, 0);
    }
    if (dividendYieldPct === 0) {
      assert.equal(stress.final.dividendsCumulative, 0);
    }
  }
}
const twoPositions = project([{...main, weight: 40}, {id: 'Growth', weight: 60, totalReturnPct: 12, dividendYieldPct: 0}]);
near(twoPositions.final.portfolio, closedForm(4000, 40, 360, 7) + closedForm(6000, 60, 360, 12));

const gross = project(main);
const net = project(main, {dividendTaxRate: model.DIVIDEND_TAX_RATE});
const paidOut = project(main, {reinvest: false, dividendTaxRate: model.DIVIDEND_TAX_RATE});
assert.deepEqual(net.series, project({...main, dividendGrowthPct: 40}, {dividendTaxRate: model.DIVIDEND_TAX_RATE}).series);
assert.deepEqual(net.series, project({...main, dividendGrowthPct: null}, {dividendTaxRate: model.DIVIDEND_TAX_RATE}).series);
assert.equal(net.final.positions[0].dividendGrowthPct, main.dividendGrowthPct);
assert.equal(net.dividendYieldWarnings.length, 0);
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
    near(row.dividendsAnnualRunRate, row.portfolio * main.dividendYieldPct / 100);
    near(row.wealth, result.reinvest ? row.portfolio : row.portfolio + row.dividendsNetCumulative);
    if (result.reinvest) near(row.cash, 0);
    else near(row.annualDividendReinvestedNet, 0);
  }
  near(result.final.dividendsAnnualRunRate, result.final.positions[0].annualDividendRunRate);
  near(result.final.dividendsAnnualRunRateNet, result.final.positions[0].annualDividendRunRateNet);
}
const monthFactor = Math.pow(1 + main.totalReturnPct / 100, 1 / 12);
const monthYield = main.dividendYieldPct / 1200;
near(net.final.portfolio, closedForm(10000, 100, 360, (Math.pow(monthFactor - monthYield * model.DIVIDEND_TAX_RATE, 12) - 1) * 100));
near(paidOut.final.portfolio, closedForm(10000, 100, 360, (Math.pow(monthFactor - monthYield, 12) - 1) * 100));

const flatPayout = project({...main, totalReturnPct: 0, dividendGrowthPct: 40.9463}, {monthly: 0, reinvest: false});
near(flatPayout.final.wealth, 10000);
assert.ok(flatPayout.final.cash > 0 && flatPayout.final.portfolio > 0);

const priceMode = {id: 'Comparison', weight: 100, priceReturnPct: 3, dividendYieldPct: 4, dividendGrowthPct: 3};
const compare = (position, overrides = {}) => {
  const result = model.projectPriceAndDividends({positions: [position], initial: 1000, monthly: 0, years: 5, reinvest: true, ...overrides});
  assert.equal(result.error, undefined);
  return result;
};
// Public Finanzfluss numeric reference: 3% price, 4% initial yield, 0% yield
// growth (therefore DPS grows 3%), annual reinvestment, no tax or markdown.
const financeBenchmark = compare(priceMode);
near(financeBenchmark.weightedReturnPct, 7);
near(financeBenchmark.weightedPriceReturnPct, 3);
for (let year = 1; year <= 5; year++) {
  const row = financeBenchmark.series[year * 12];
  near(row.portfolio, 1000 * Math.pow(1.07, year));
  near(row.last12MonthsDividends, 40 * Math.pow(1.07, year - 1));
  near(row.dividendsAnnualRunRate, 40 * Math.pow(1.07, year));
}
near(financeBenchmark.series[11].dividendsCumulative, 0);
const annualTaxed = compare(priceMode, {dividendTaxRate: model.DIVIDEND_TAX_RATE});
near(annualTaxed.final.portfolio, 1000 * Math.pow(1.03 + .04 * (1 - model.DIVIDEND_TAX_RATE), 5));
const annualPaid = compare(priceMode, {reinvest: false});
near(annualPaid.final.portfolio, 1000 * Math.pow(1.03, 5));
near(annualPaid.final.cash, 40 * (Math.pow(1.03, 5) - 1) / .03);
near(annualPaid.final.last12MonthsDividends, 40 * Math.pow(1.03, 4));

const deposits = compare({...priceMode, priceReturnPct: 0, dividendGrowthPct: 0}, {initial: 0, monthly: 100, reinvest: false});
near(deposits.series[12].last12MonthsDividends, 1100 * .04);
near(deposits.series[24].last12MonthsDividends, 2300 * .04);
near(deposits.series[12].annualDividendContributions, 1100 * .04);
const shrinking = compare({...priceMode, dividendGrowthPct: -50}, {reinvest: false});
near(shrinking.series[24].last12MonthsDividends, 20);

const extreme = compare({...priceMode, priceReturnPct: 0, dividendGrowthPct: 100}, {years: 10, reinvest: false});
assert.equal(extreme.dividendYieldWarnings.length, 1);
assert.equal(extreme.dividendYieldWarnings[0].id, priceMode.id);
assert.equal(extreme.dividendYieldWarnings[0].firstYear, 6);
near(extreme.dividendYieldWarnings[0].peakYieldPct, 4 * Math.pow(2, 9));
near(extreme.final.last12MonthsDividends, 40 * Math.pow(2, 9));
assert.equal(model.projectPriceAndDividends({positions: [{...priceMode, dividendGrowthPct: null}], initial: 1000, monthly: 0, years: 5, reinvest: false}).code, 'dividend_growth');

// The chosen rate compounds dividends per share. The ex-dividend price adjusts
// so that a fully reinvested, untaxed position earns the selected gross return.
const growingDividendInput = {
  positions: [{id: 'Benchmark', weight: 1, totalReturnPct: 7, dividendYieldPct: 4.87}],
  initial: 250000, monthly: 0, years: 20, reinvest: true,
  dividendTaxRate: model.DIVIDEND_TAX_RATE, dividendGrowthPct: 5
};
const growingDividend = model.projectGrowingDividend(growingDividendInput);
assert.equal(growingDividend.error, undefined);
assert.equal(growingDividend.dividendGrowthPct, 5);
near(growingDividend.series[11].dividendsCumulative, 0);
near(growingDividend.series[12].last12MonthsDividends, 12175);
near(growingDividend.series[24].annualDividendInitial, 12783.75);
near(growingDividend.final.portfolio, 667333.1451557174);
near(growingDividend.final.last12MonthsDividendsNet, 60561.20834949696);
near(growingDividend.final.cash, 0);

const growingDividendPayout = model.projectGrowingDividend({...growingDividendInput, reinvest:false});
assert.equal(growingDividendPayout.error, undefined);
near(growingDividendPayout.series[12].last12MonthsDividends, 12175);
near(growingDividendPayout.series[24].last12MonthsDividends, 12783.75);
near(growingDividendPayout.final.portfolio, 226945.6770897494);
near(growingDividendPayout.final.cash, 296398.0460229631);
near(growingDividendPayout.final.last12MonthsDividends, 12175 * 1.05 ** 19);
near(growingDividendPayout.final.dividendsAnnualRunRate, 12175 * 1.05 ** 20);

const growingDividendGross = model.projectGrowingDividend({...growingDividendInput, dividendTaxRate:0});
assert.equal(growingDividendGross.error, undefined);
for (let year = 1; year <= growingDividendInput.years; year++) {
  const row = growingDividendGross.series[year * 12];
  near(row.portfolio, growingDividendInput.initial * 1.07 ** year);
  near(row.annualDividendInitial, 12175 * 1.05 ** (year - 1));
}

const growthWithMonthlyBuys = model.projectGrowingDividend({
  ...growingDividendInput, positions:[{id:'Monthly',weight:1,totalReturnPct:4,dividendYieldPct:4}],
  initial:0, monthly:100, years:1, reinvest:false, dividendTaxRate:0
});
near(growthWithMonthlyBuys.final.portfolio, 1200);
near(growthWithMonthlyBuys.final.cash, 44);
near(growthWithMonthlyBuys.final.annualDividendContributions, 44);

const flat = model.projectGrowingDividend({...growingDividendInput, years:2, reinvest:false, dividendGrowthPct:0});
near(flat.final.last12MonthsDividends, 12175);
const decline = model.projectGrowingDividend({...growingDividendInput, years:2, dividendGrowthPct:-100});
assert.equal(decline.error, undefined);
near(decline.final.last12MonthsDividends, 0);
const noDividend = model.projectGrowingDividend({
  ...growingDividendInput, years:30, dividendGrowthPct:100,
  positions:[{...growingDividendInput.positions[0],dividendYieldPct:0}]
});
assert.equal(noDividend.error, undefined);
near(noDividend.final.portfolio, growingDividendInput.initial * 1.07 ** 30);
near(noDividend.final.dividendsCumulative, 0);
const excessiveGrowth = model.projectGrowingDividend({...growingDividendInput, dividendGrowthPct:100});
assert.equal(excessiveGrowth.code, 'dividend_growth');
assert.match(excessiveGrowth.error, /Benchmark.*Jahr 5/);
const infeasibleHorizon = model.projectGrowingDividend({...growingDividendInput, years:30});
assert.equal(infeasibleHorizon.code, 'dividend_growth');
assert.match(infeasibleHorizon.error, /Benchmark.*Jahr 29/);
assert.equal(model.projectGrowingDividend({...growingDividendInput, dividendGrowthPct:null}).code, 'dividend_growth');

console.log('PASS constant yield, independent dividends, growing dividends per share with fixed gross return, contributions and taxes');
