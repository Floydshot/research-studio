/* Synthetic read-only card fixtures: no browser, network or private settings. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {scenarioCardDisplay} = require('../client/scenario-card-display.js');
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const near = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-10 * Math.max(1, Math.abs(expected)), message);
  checks++;
};
const base = {included:true,weight:25,shares:10,valueEUR:2500,totalReturnPct:15,
  stock:{ticker:'SYNTHETIC',price:275,currency:'USD'},fx:{rate:1.1}};
const weights = {allocationMode:'weights',initial:100000};
const shares = {allocationMode:'shares',initial:999999};
const clone = value => JSON.parse(JSON.stringify(value));
const show = (changes={}, settings=weights, total=100) => scenarioCardDisplay({...base,...changes},settings,total);

equal(show({}, shares), {valueEUR:2500,shares:10,allocationPct:25,totalReturnPct:15,derivedShares:false}, 'Shares mode retains precomputed current EUR holdings');
equal(show({included:false}, shares), {valueEUR:2500,shares:10,allocationPct:0,totalReturnPct:15,derivedShares:false}, 'Excluded shares remain visible holdings with zero scenario allocation');
const weighted = show();
near(weighted.valueEUR,25000,'Current position value uses initial capital and normalized weight');
near(weighted.shares,100,'USD conversion uses trading-currency units per EUR');
equal(weighted.allocationPct,25,'Allocation percentage is normalized once');
equal(weighted.derivedShares,true,'Weight-based shares are identified as derived');
near(show({},weights,50).valueEUR,50000,'A 25 of 50 selection is normalized to half the current capital');
near(show({},weights,50).shares,200,'Implied shares follow normalized capital');
near(show({weight:1},weights,3).valueEUR,100000/3,'Fractional weights retain precision');
near(show({stock:{price:100,currency:'EUR'},fx:{rate:1}}).shares,250,'EUR conversion uses rate one');
near(show({stock:{price:4000,currency:'JPY'},fx:{rate:160}}).shares,1000,'JPY conversion is not inverted');
near(show({stock:{price:100,currency:'GBP'},fx:{rate:.8}}).shares,200,'Currency rates below one work');
equal(show({included:false}), {valueEUR:0,shares:0,allocationPct:0,totalReturnPct:15,derivedShares:true}, 'Excluded weight positions contribute zero current scenario value');
equal(show({included:false,fx:null,stock:{price:null}}, {allocationMode:'weights',initial:null}).valueEUR,0,'An excluded position stays zero despite unavailable unrelated inputs');
equal(show({weight:0}).valueEUR,0,'A known zero weight has zero value');
equal(show({weight:0}).shares,0,'A known zero weight has zero implied shares when price and FX are present');
equal(show({weight:0},weights,0).allocationPct,null,'An empty denominator is not a known percentage');
equal(show({}, {allocationMode:'weights',initial:0}).valueEUR,0,'Zero initial capital is valid');
equal(show({}, {allocationMode:'weights',initial:0}).shares,0,'Zero initial capital implies no shares');
equal(show({shares:0,valueEUR:0},shares).shares,0,'Zero stored shares remain zero');

for (const rate of [null,undefined,0,-1,Infinity,NaN,'1.1']) {
  const result=show({fx:{rate}});
  equal(result.valueEUR,25000,'Missing or invalid FX does not hide a computable EUR amount');
  equal(result.shares,null,'Missing or invalid FX does not invent shares');
}
equal(show({fx:null}).shares,null,'Missing FX object is handled');
for (const price of [null,undefined,0,-1,Infinity,NaN,'275']) {
  const result=show({stock:{price}});
  equal(result.valueEUR,25000,'Missing or invalid price does not hide a computable EUR amount');
  equal(result.shares,null,'Missing or invalid price does not invent shares');
}
equal(show({stock:null}).shares,null,'Missing stock object is handled');
for (const initial of [null,undefined,-1,Infinity,NaN,'100000']) {
  const result=show({}, {allocationMode:'weights',initial});
  equal(result.valueEUR,null,'Invalid initial capital is not displayed as zero');
  equal(result.shares,null,'Invalid initial capital cannot produce shares');
}
for (const total of [null,undefined,0,-1,Infinity,NaN,'100']) {
  const result=scenarioCardDisplay(base,weights,total);
  equal(result.allocationPct,null,'Invalid total weight remains unknown');
  equal(result.valueEUR,null,'Invalid total weight cannot produce a position value');
}
for (const weight of [null,undefined,-1,Infinity,NaN,'25',101]) {
  equal(show({weight}).allocationPct,null,'Invalid or inconsistent row weight is not displayed as a valid allocation');
}
for (const valueEUR of [null,undefined,-1,Infinity,NaN,'2500']) {
  equal(show({valueEUR},shares).valueEUR,null,'Invalid stored EUR value remains unknown');
}
for (const quantity of [null,undefined,-1,Infinity,NaN,'10']) {
  equal(show({shares:quantity},shares).shares,null,'Invalid stored share count remains unknown');
}
equal(show({totalReturnPct:-20}).totalReturnPct,-20,'A negative annual growth assumption remains visible');
for (const totalReturnPct of [null,undefined,Infinity,NaN,'15']) equal(show({totalReturnPct}).totalReturnPct,null,'Non-numeric growth remains unknown');
equal(scenarioCardDisplay(null,weights,100),{valueEUR:null,shares:null,allocationPct:null,totalReturnPct:null,derivedShares:true},'Missing row yields an empty display');
equal(show({},{}),{valueEUR:null,shares:null,allocationPct:null,totalReturnPct:15,derivedShares:false},'Unknown allocation mode does not assume a source');
equal(show({included:undefined}).valueEUR,null,'Unknown inclusion state does not create a holding');

const projected={...base,final:{valueEUR:999999999,shares:999999},last12MonthsDividends:100000};
equal(scenarioCardDisplay(projected,weights,100),weighted,'Projected end values, dividends and returns never inflate current size');
const row=clone(base),settings=clone(weights),before=clone({row,settings});
Object.freeze(row.stock);Object.freeze(row.fx);Object.freeze(row);Object.freeze(settings);
scenarioCardDisplay(row,settings,100);
equal({row,settings},before,'The helper never changes row, market data or saved settings');
const overflow=show({stock:{price:1e-308},fx:{rate:1e308}});
equal(overflow.shares,null,'Overflow never becomes an infinite share count');
equal(show({valueEUR:-0,shares:-0},shares).valueEUR,0,'Negative zero does not leak into monetary display');

const context=vm.createContext({window:{}});
vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../client/scenario-card-display.js'),'utf8'),context);
equal(typeof context.window.scenarioCardDisplay,'function','Browser script exposes the same pure helper');
equal(JSON.parse(JSON.stringify(context.window.scenarioCardDisplay(base,weights,100))),weighted,'Browser and CommonJS calculations agree');
console.log('PASS '+checks+' scenario card display checks: current EUR values, normalized weights, implied shares, missing data, exclusions and source immutability.');
