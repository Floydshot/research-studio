'use strict';

const assert = require('node:assert/strict');
const valuation = require('../client/deep-research-chart-valuation.js');
const eurMarket = require('../client/eur-market.js');
const archive = require('../purchase-timing/growth-market.json').find(stock => stock.ticker === 'AMZN');
const earnings = require('../purchase-timing/growth-earnings.json').AMZN;
const filing = require('../client/deep-research-amazon.json');
const fxRate = eurMarket.rates(require('../client/fx-history.json'));

const stock = {ticker:filing.ticker, isin:filing.isin, currency:filing.currency};
const quotes = {
  ticker:'AMZN', currency:'EUR', basis:'Schlusskurse in EUR zum historischen EZB-Referenzkurs',
  sources:archive.sources, rows:archive.rows.map(([date,close]) => ({date,close}))
};
const sourceQuarters = new Map(earnings.quarters.map(([periodEnd,,dilutedEps]) => [periodEnd,{periodEnd,dilutedEps}]));
for (const quarter of filing.quarters) sourceQuarters.set(quarter.periodEnd,quarter);
const financials = {...filing,quarters:[...sourceQuarters.values()]};
const periods = ['2016-12-31','2023-12-31','2024-12-31','2026-03-31','2026-09-30','2026-12-31']
  .map(date => ({date}));
const input = {stock,filing:financials,periods,quotes,fxRate};
const result = valuation.periodMetrics(input);

const first = result.get('2016-12-31');
assert.equal(first.quoteDate,'2016-12-30');
assert.equal(Number(first.quoteUsd.toFixed(4)),37.4935);
assert(first.priceEarnings > 0);
assert.equal(first.priceSales,undefined);
assert.equal(first.priceFreeCashFlow,undefined);
const fiscalYear = result.get('2023-12-31');
const fullYear = financials.annual.find(row => row.year === 2023);
assert.equal(fiscalYear.quoteDate,'2023-12-29');
assert.equal(fiscalYear.priceSales,fiscalYear.quoteUsd * fullYear.sharesOutstanding / fullYear.revenue);
assert.equal(fiscalYear.priceFreeCashFlow,fiscalYear.quoteUsd * fullYear.sharesOutstanding / fullYear.freeCashFlow);
assert(result.get('2024-12-31').priceEarnings > 0);
const last = result.get('2026-09-30');
assert(last.priceSales > 0);
assert(last.priceEarnings > 0);
assert.equal(last.priceFreeCashFlow,undefined);
assert(!result.has('2026-12-31'));

const shortHistory = {...financials,quarters:financials.quarters.filter(row => row.periodEnd !== '2025-12-31')};
assert(!valuation.periodMetrics({...input,filing:shortHistory}).has('2026-09-30'));
const futureRate = () => ({rate:2,as_of:'2026-12-31'});
const noRate = () => null;
assert.equal(valuation.periodMetrics({...input,fxRate:futureRate}).size,0);
assert.equal(valuation.periodMetrics({...input,fxRate:noRate}).size,0);
assert.equal(valuation.periodMetrics({...input,stock:{...stock,isin:'US0000000000'}}).size,0);
assert.equal(valuation.periodMetrics({...input,quotes:{...quotes,basis:'Schlusskurse Xetra in EUR'}}).size,0);
assert.equal(valuation.periodMetrics({...input,quotes:{...quotes,sources:[]}}).size,0);
assert.equal(valuation.periodMetrics({...input,periods:[{date:'2023-12-31',estimate:true}]}).size,0);
assert.equal(valuation.periodMetrics({...input,periods:[{date:'2023-12-30'}]}).size,0);
assert.deepEqual(Object.keys(valuation.definitions),['priceEarnings','priceSales','priceFreeCashFlow']);

console.log('PASS Amazon fiscal-period valuation, native quotation basis, complete denominators, and data gaps');
