const assert = require('node:assert/strict');
const {buildDividendCalendar} = require('../client/dividend-calendar.js');
const {aggregateComposition} = require('../client/portfolio-composition.js');

const taxRate = .25 * 1.055;
const net = 1 - taxRate;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);
const security = (ticker, currency, dates, amount) => ({
  ticker, currency, name: ticker, price: 100, dividend_annual: amount * dates.length,
  dividend_growth: {currency, end:'2026-02-20', date_basis:'ex_dividend_date',
    cash_events: dates.map(date => ({date, amount}))}
});
const quarterly = security('QUARTERLY','USD',['2025-03-01','2025-06-02','2025-09-01','2026-01-08'],2);
quarterly.dividend_growth.cash_events.unshift({date:'2025-02-20',amount:3});
const annual = security('ANNUAL','EUR',['2025-05-01'],4);
const noDividend = {ticker:'ZERO',name:'ZERO',currency:'EUR',dividend_annual:0,dividend_growth:{status:'no_dividend'}};
const missing = {ticker:'UNKNOWN',name:'UNKNOWN',currency:'EUR'};
const stockRow = (stock, weight, included=true) => ({stock,weight,included});
const depots = [
  {id:'shares',dividends:true,currentValue:350,rows:[stockRow(quarterly,250),stockRow(annual,100)]},
  {id:'weights',dividends:true,currentValue:300,rows:[stockRow(quarterly,50),stockRow(annual,50),stockRow(missing,30,false)]},
  {id:'excluded',dividends:true,currentValue:500,includeInOverview:false,rows:[stockRow(quarterly,1)]}
];
const holdings = aggregateComposition(depots,{combine:true}).combined.positions;
const quote = stock => ({value:stock.price / (stock.currency === 'USD' ? 2 : 1), fx:{rate:stock.currency === 'USD' ? 2 : 1}});
const calendar = buildDividendCalendar(holdings,quote,taxRate);
const paymentRows = calendar.quarters.flatMap(quarter=>quarter.months.flatMap(month=>month.payments));
assert.deepEqual(paymentRows.filter(row=>row.ticker==='QUARTERLY').map(({number,count})=>[number,count]),[[1,4],[2,4],[3,4],[4,4]]);
assert.deepEqual(paymentRows.filter(row=>row.ticker==='ANNUAL').map(({number,count})=>[number,count]),[[1,1]]);
close(calendar.quarters[0].total, 16 * net);
close(calendar.quarters[1].months[1].total, 10 * net);
close(calendar.total, 42 * net);
assert.equal(calendar.quarters.length,4);
assert.ok(calendar.quarters.every(quarter=>quarter.months.length===3));
assert.deepEqual(calendar.unavailable,[]);

const partial = buildDividendCalendar([noDividend,missing].map(stock=>({stock,value:100,name:stock.name,ticker:stock.ticker})),quote,taxRate);
assert.deepEqual(partial.unavailable,['UNKNOWN']);
assert.equal(partial.total,0);
const mismatched = buildDividendCalendar(holdings,()=>null,taxRate);
assert.equal(mismatched.unavailable.length,2);
assert.equal(mismatched.total,0);
console.log('PASS dividend calendar totals, currencies, frequencies, included positions and incomplete schedules');
