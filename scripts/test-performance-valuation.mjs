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

const date = '2024-04-15';
const last = '2024-04-12';
const market = {through: date, rows: [{date:last, fair:100, eps:4, fx:1.2}]};
const [friday, weekend] = purchases.reviewTrades(
  '99;1;99;2024-04-12\n101;1;101;2024-04-14', market
);
assert.equal(friday.key, 'perfect');
assert.equal(weekend.key, 'not-cool');
assert.equal(weekend.day.date, last);
console.log('PASS historical reference coverage and prior-session purchase ratings');
