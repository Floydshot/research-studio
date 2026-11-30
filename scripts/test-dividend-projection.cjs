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

// Benchmark: €250,000, 4.87% initial yield, 7% annual share-price growth
// and 5% dividend growth per share, with no deposits over 30 years.
const incomeScenario = {
  initial: 250000, monthly: 0, years: 30,
  dividendTaxRate: model.DIVIDEND_TAX_RATE
};
const incomePosition = {id: 'Benchmark', weight: 100, priceReturnPct: 7, dividendYieldPct: 4.87, dividendGrowthPct: 5};
const paidIncome = compare(incomePosition, {...incomeScenario, reinvest: false});
const reinvestedIncome = compare(incomePosition, incomeScenario);
near(paidIncome.final.portfolio, 1903063.7606655105);
near(paidIncome.final.cash, 595547.4479470887);
near(paidIncome.final.last12MonthsDividends, 50113.95087377084);
near(paidIncome.final.last12MonthsDividendsNet, 36896.39633081378);
near(reinvestedIncome.final.portfolio, 4088909.9323555017);
near(reinvestedIncome.final.last12MonthsDividendsNet, 77767.59789684456);
near(reinvestedIncome.final.cash, 0);
for (let year = 1; year <= 30; year++) {
  const month = year * 12;
  const row = paidIncome.series[month];
  near(row.portfolio, incomeScenario.initial * 1.07 ** year);
  near(row.last12MonthsDividends, 12175 * 1.05 ** (year - 1));
  near(row.cash, 12175 * (1 - incomeScenario.dividendTaxRate) * (1.05 ** year - 1) / .05);
  // Net cash is reinvested at the same year-end price as the payout scenario.
  const reinvested = reinvestedIncome.series[month];
  near(reinvested.portfolio, reinvestedIncome.series[month - 12].portfolio * 1.07 + reinvested.last12MonthsDividendsNet);
}

const overriddenPrice = model.projectPriceAndDividends({
  ...incomeScenario, reinvest: false,
  positions: [
    {...incomePosition, weight: 70},
    {...incomePosition, id: 'Price override', weight: 30, priceReturnPct: 11, dividendYieldPct: 0}
  ]
});
assert.equal(overriddenPrice.error, undefined);
near(overriddenPrice.weightedPriceReturnPct, .7 * 7 + .3 * 11);
near(overriddenPrice.final.portfolio, incomeScenario.initial * (.7 * 1.07 ** 30 + .3 * 1.11 ** 30));
near(overriddenPrice.final.last12MonthsDividendsNet, paidIncome.final.last12MonthsDividendsNet * .7);

const flat = compare({...incomePosition, dividendGrowthPct: 0}, {...incomeScenario, reinvest: false});
near(flat.final.last12MonthsDividends, 12175);
const cancelled = compare({...incomePosition, dividendGrowthPct: -100}, {...incomeScenario, reinvest: false});
near(cancelled.series[12].last12MonthsDividends, 12175);
near(cancelled.series[24].last12MonthsDividends, 0);

const finanzflussInput = {
  ...incomeScenario, reinvest: false,
  positions: [
    {...incomePosition, id:'First', weight:25, priceReturnPct:4, dividendYieldPct:3.14},
    {...incomePosition, id:'Second', weight:75, priceReturnPct:8, dividendYieldPct:5.438}
  ]
};
const finanzfluss = model.projectFinanzfluss(finanzflussInput);
assert.equal(finanzfluss.error, undefined);
assert.equal(finanzfluss.finanzfluss, true);
assert.equal(finanzfluss.positionCount, 2);
near(finanzfluss.weightedPriceReturnPct, 7);
near(finanzfluss.weightedYieldPct, 4.8635);
near(finanzfluss.comparisonYieldPct, 4.86);
for (const [year, tableCapital, netPayout] of [[1,267500,8945.44],[2,286225,10050.20],[30,1903063.76,261951.45]]) {
  const row = finanzfluss.series[year * 12];
  near(Number(row.tablePortfolio.toFixed(2)), tableCapital);
  near(Number(row.last12MonthsDividendsNet.toFixed(2)), netPayout);
  near(row.portfolio, row.tablePortfolio);
}
const referenceGrowth = 1.07 * 1.05;
near(finanzfluss.final.cash, 250000 * .0486 * (1 - model.DIVIDEND_TAX_RATE) * (referenceGrowth ** 30 - 1) / (referenceGrowth - 1));

const financeReinvest = model.projectFinanzfluss({
  initial:1000, monthly:100, years:2, reinvest:true,
  positions:[{...priceMode, dividendGrowthPct:0}]
});
assert.equal(financeReinvest.error, undefined);
near(financeReinvest.series[0].contributions, 1000);
near(financeReinvest.series[1].contributions, 2200);
near(financeReinvest.series[12].annualDividendContributions, 48);
near(financeReinvest.series[12].last12MonthsDividends, 88);
near(financeReinvest.series[12].tablePortfolio, 2266);
near(financeReinvest.series[12].portfolio, 2354);
near(financeReinvest.series[24].contributions, 3400);
near(financeReinvest.final.last12MonthsDividends, 142.16);
near(financeReinvest.final.tablePortfolio, 3554 * 1.03);
near(financeReinvest.final.portfolio, 3554 * 1.07);
near(financeReinvest.final.cash, 0);
const mismatchedGrowth = finanzflussInput.positions.map((position,index) => ({...position,dividendGrowthPct:index}));
assert.equal(model.projectFinanzfluss({...finanzflussInput, positions:mismatchedGrowth}).code, 'dividend_growth');
assert.equal(model.projectFinanzfluss({...finanzflussInput, positions:[{...incomePosition, dividendGrowthPct:1001}]}).code, 'dividend_growth');
console.log('PASS fixed-total-return baseline, independent share-price and dividend growth, and Finanzfluss reference projection');
