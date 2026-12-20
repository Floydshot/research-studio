import assert from 'node:assert/strict';
import {fairValueRows} from '../purchase-timing/fair-value.mjs';
import purchases from '../client/purchase-trades.js';

const start = Date.UTC(2024, 1, 1);
const rows = Array.from({length: 254}, (_, index) => [
  new Date(start + index * 864e5).toISOString().slice(0, 10),
  80
]);
const fx = new Map(rows.map(([day]) => [day, 1.25]));
const quarters = [
  ['2023-03-31', '2023-04-25', 1],
  ['2023-06-30', '2023-07-25', 1],
  ['2023-09-30', '2023-10-25', 1],
  ['2023-12-31', '2024-01-25', 1],
  ['2024-03-31', '2024-04-25', 1],
  ['2024-06-30', '2024-07-25', 1],
  ['2024-09-30', rows[252][0], 5]
];
const observations = fairValueRows({rows}, {quarters}, fx, new Map());
assert.equal(observations[251][7], null);
assert.equal(observations[252][7], 80, 'Quarterly data is excluded on the reporting date');
assert.equal(observations[253][7], 160, 'The same past median is applied to the newly disclosed EPS');
assert.ok(fairValueRows({rows}, {quarters:quarters.map(([end, filed, eps])=>[end, filed, -eps])}, fx, new Map())
  .every(row=>row[7]===null), 'Loss periods have no P/E-based fair value');
const lossQuarter = [...quarters.slice(0,-1),[quarters.at(-1)[0],quarters.at(-1)[1],-5]];
const loss = fairValueRows({rows}, {quarters:lossQuarter}, fx, new Map()).at(-1);
assert.equal(loss[5], -2, 'The latest previously disclosed TTM EPS may be negative');
assert.equal(loss[6], 25, 'Previously observed P/E remains available during a loss quarter');
assert.equal(loss[7], null, 'A historical median alone does not establish a positive fair value');

const date = '2024-04-15';
const last = '2024-04-12';
const market = {through: date, rows: [{date:last, fair:100, eps:4, fx:1.2}]};
const [friday, weekend] = purchases.reviewTrades(
  '99;1;99;2024-04-12\n101;1;101;2024-04-14', market
);
assert.equal(friday.key, 'perfect');
assert.equal(weekend.key, 'not-cool');
assert.equal(weekend.day.date, last);
const [lastWeekend,nextWeekday]=purchases.reviewTrades(
  '101;1;101;2024-04-14\n101;1;101;2024-04-15',{...market,through:last}
);
assert.equal(lastWeekend.day.date,last,'a weekend can use its verified Friday before the next refresh');
assert.equal(nextWeekday.key,'missing','an unpublished weekday is not rated using a stale close');

const nextSession = '2024-04-16';
const baseMarket = {
  ticker:'AMD',currency:'USD',from:last,through:date,
  rows:[{date:last,close:90,eps:4,fx:1.2,fair:100}, {date,close:101,observedAt:123}]
};
const updates = {
  version:1,
  sentiment:{[date]:[23,'extreme fear'],[nextSession]:[31,'fear'],'2024-04-17':[33,'fear']},
  series:{AMD:{currency:'USD',rows:[
    [date,98,null,null,1.2,4,30,100],
    [nextSession,111,null,null,1.2,4,30,100]
  ]}}
};
const extended=purchases.mergeMarketRatings(baseMarket,updates);
assert.equal(extended.through,nextSession);
assert.equal(extended.rows[1].close,101,'the late quote remains the displayed price');
assert.equal(extended.rows[1].observedAt,123);
assert.equal(extended.rows[1].fear,23);
assert.equal(extended.rows[2].fair,100);
assert.equal(baseMarket.rows[1].fair,undefined,'history updates do not mutate the cached input');
const wrongListing=purchases.mergeMarketRatings({...baseMarket,currency:'EUR'},updates);
assert.equal(wrongListing.through,date);
assert.equal(wrongListing.rows[1].fair,undefined);
assert.equal(wrongListing.rows[1].fear,23,'fear is independent of venue and valuation');
const text='90;1;90;2024-04-15';
const [rated]=purchases.reviewTrades(text,extended);
const [manuallyRated]=purchases.reviewTrades(text,extended,{[rated.storageId]:{key:'good',comment:'Manual rating'}});
assert.equal(rated.key,'perfect');
assert.equal(manuallyRated.key,'good');
assert.equal(manuallyRated.pe,27);
assert.deepEqual(manuallyRated.day,rated.day);
const [sentimentOnly]=purchases.reviewTrades('80;1;80;2024-04-17',{rows:[]},{},updates.sentiment);
assert.equal(sentimentOnly.key,'missing');
assert.equal(sentimentOnly.day.fear,33);
assert.equal(sentimentOnly.pe,null);
console.log('PASS historical reference coverage and prior-session purchase ratings');
