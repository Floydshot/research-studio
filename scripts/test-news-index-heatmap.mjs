import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readIndexHeatmap } from '../server/news-index-heatmap.mjs';

const sqlite = new DatabaseSync(':memory:');
const db = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {
      async run() { return statement.run(); },
      bind(...args) {
        return {
          async first() { return statement.get(...args); },
          async run() { return statement.run(...args); }
        };
      }
    };
  }
};
const now = Date.parse('2026-12-29T12:00:00Z');
const requested = [];
const tickers = Array.from({ length: 41 }, (_, index) => 'QA' + index);
function snapshot(asOfDate, multiplier, changedVenue) {
  const count = tickers.length;
  const fields = {
    asOfDate,
    ticker: tickers,
    issueName: tickers.map(ticker => ticker + ' company'),
    isin: tickers.map((_, index) => 'DE' + String(index).padStart(10, '0')),
    exchange: tickers.map((_, index) => changedVenue && index === 1 ? 'Other venue' : 'Xetra'),
    assetClass: tickers.map((_, index) => index < 40 ? 'Equity' : 'Cash'),
    unitPrice: tickers.map(() => 100 * multiplier),
    holdingPercent: Array(count).fill(2.5)
  };
  return {
    productId: 251464, currencyCode: 'EUR',
    componentsByNameMap: { holdings: { containersByNameMap: { all: {
      dataPointsByNameMap: Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, { value }]))
    } } } }
  };
}
async function provider(input) {
  const url = new URL(input);
  const day = url.searchParams.get('asOfDate');
  requested.push(day);
  assert.equal(url.origin, 'https://www.ishares.com');
  assert.equal(url.searchParams.get('portfolioId'), '251464');
  if (day === null) return Response.json(snapshot(20261228, 1.12, true));
  if (day === '20261225') return Response.json(snapshot(20261228, 1.12, true));
  if (day === '20261224') return Response.json(snapshot(20261224, 1.1, false));
  if (day === '20261221') return Response.json(snapshot(20261221, 1, false));
  throw new Error('Unexpected request');
}
const result = await readIndexHeatmap(db, 'dax', { now, fetcher: provider });
assert.equal(result.asOf, '2026-12-28');
assert.equal(result.currency, 'EUR');
assert.equal(result.holdings.length, 40);
assert.equal(result.complete, true);
assert.equal(result.holdings[0].weight, 0.025);
assert.equal(result.holdings[0].returns['1d'].start, '2026-12-24');
assert(Math.abs(result.holdings[0].returns['1d'].change - (1.12 / 1.1 - 1)) < 1e-12);
assert.equal(result.holdings[0].returns['1w'].start, '2026-12-21');
assert(Math.abs(result.holdings[0].returns['1w'].change - .12) < 1e-12);
assert.deepEqual(result.holdings[1].returns, {});
assert.deepEqual(new Set(requested), new Set([null, '20261225', '20261224', '20261221']));
let unavailableRequests = 0;
const unavailable = async () => {
  unavailableRequests++;
  return new Response(null, { status: 503 });
};
assert.deepEqual(await readIndexHeatmap(db, 'dax', { now: now + 60_000, fetcher: unavailable }), result);
assert.equal(unavailableRequests, 0);
const stale = await readIndexHeatmap(db, 'dax', { now: now + 2 * 60 * 60_000, fetcher: unavailable });
assert.equal(stale.stale, true);
assert.deepEqual(stale.holdings, result.holdings);
await assert.rejects(readIndexHeatmap(db, 'dax', { now: now + 11 * 86_400_000, fetcher: unavailable }), { status: 503 });
await assert.rejects(readIndexHeatmap(db, 'constructor', { now, fetcher: unavailable }), { status: 400 });
console.log('PASS index heatmap trading dates, no venue mixing, public ETF holdings, cache and bounded stale fallback');
