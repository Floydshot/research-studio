import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFairValue, readShoppingFairValues, refreshFairValue, runFairValueSchedule } from '../server/fair-value.mjs';

const META = 'US30303M1027';
const APPLE = 'US0378331005';
const MSFT = 'US5949181045';
const token = 'test-key-not-for-production';
const date = value => new Date(value).getTime();
function database() {
  const sqlite = new DatabaseSync(':memory:');
  const prepare = sql => {
    function bind(...args) {
      return {
        run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...args).changes } }),
        first: async () => sqlite.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: sqlite.prepare(sql).all(...args) })
      };
    }
    return { ...bind(), bind };
  };
  return {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    close: () => sqlite.close()
  };
}
const successes = [];
const fetcher = async (target, options) => {
  assert.match(target, /^https:\/\/api\.eulerpool\.com\/api\/1\/desk\/rating\/US[A-Z0-9]+$/);
  assert.equal(options.headers.Authorization, 'Bearer ' + token);
  assert.equal(options.redirect, 'manual');
  assert.equal(options.cache, 'no-store');
  successes.push(target.split('/').at(-1));
  return Response.json({ rating: { stars: 3, uncertainty: 'medium', date: '2026-03-26' } }, {
    headers: { 'X-RateLimit-Remaining': '999', 'X-RateLimit-Remaining-Day': '99' }
  });
};
const entries = [{ isin: META, buy: false }, { isin: APPLE, buy: true }, { isin: MSFT, buy: false }];
const free = { DB: database() }, licensed = { DB: database(), FAIR_VALUE_STORAGE_ALLOWED: 'true' };
try {
  const dayOne = date('2026-03-27T21:15:00Z');
  const nextDay = date('2026-03-27T23:15:00Z');
  assert.equal((await readFairValue(free, META, { now: dayOne })).dailyAvailable, true);
  assert.equal((await refreshFairValue(free, META, { now: dayOne, fetcher })).status, 'not-configured');
  assert.equal((await runFairValueSchedule(free, { token, now: dayOne, entries, fetcher })).outcome, 'storage-not-enabled');
  assert.equal(successes.length, 0);

  const results = await Promise.all([
    refreshFairValue(free, META, { token, now: dayOne, fetcher }),
    refreshFairValue(free, APPLE, { token, now: dayOne, fetcher })
  ]);
  assert.deepEqual(results.map(r => r.status).sort(), ['daily-limit', 'ready']);
  assert.equal(successes.length, 1);
  const firstIsin = successes[0];
  assert.equal(results.find(r => r.status === 'ready').rating.stars, 3);
  const freeRead = await readFairValue(free, firstIsin, { now: dayOne });
  assert.equal(freeRead.rating, null);
  assert.equal(freeRead.refreshedAt, '2026-03-27T21:15:00.000Z');
  assert.deepEqual(freeRead.quota, { remaining: 999, remainingToday: 99 });
  assert.equal(freeRead.dailyAvailable, false);
  const dayTwo = await readFairValue(free, firstIsin, { now: nextDay });
  assert.equal(dayTwo.dailyAvailable, true);
  assert.deepEqual(dayTwo.quota, { remaining: 999, remainingToday: null });
  const failed = await refreshFairValue(free, firstIsin, {
    token, now: nextDay, fetcher: async () => Response.redirect('https://different.example/')
  });
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.refreshedAt, freeRead.refreshedAt);
  assert.equal(failed.dailyAvailable, false);

  const winterAt22 = date('2026-03-27T21:00:00Z');
  const summerAt22 = date('2026-07-14T20:00:00Z');
  assert.equal((await runFairValueSchedule(licensed, {
    token, now: winterAt22 - 60_000, entries, fetcher
  })).outcome, 'outside-window');
  assert.deepEqual(await runFairValueSchedule(licensed, { token, now: winterAt22, entries, fetcher }), { outcome: 'ready', isin: APPLE });
  assert.equal((await refreshFairValue(licensed, META, { token, now: dayOne, fetcher })).status, 'daily-limit');
  const cached = await readFairValue(licensed, APPLE, { now: nextDay });
  assert.deepEqual(cached.rating, { stars: 3, uncertainty: 'medium', date: '2026-03-26' });
  assert.equal(cached.refreshedAt, '2026-03-27T21:00:00.000Z');
  const inaccessible = await readFairValue({ DB: licensed.DB }, APPLE, { now: nextDay });
  assert.equal(inaccessible.rating, null);
  assert.equal(inaccessible.refreshedAt, cached.refreshedAt);
  const failedAgainstCache = await refreshFairValue(licensed, APPLE, {
    token, now: nextDay, fetcher: async () => new Response('raw provider message', { status: 429 })
  });
  assert.equal(failedAgainstCache.status, 'rate-limited');
  assert.deepEqual(failedAgainstCache.rating, cached.rating);
  assert.equal(failedAgainstCache.refreshedAt, cached.refreshedAt);
  assert.equal(JSON.stringify(failedAgainstCache).includes('raw provider message'), false);
  assert.deepEqual(await runFairValueSchedule(licensed, { token, now: summerAt22, entries, fetcher }), { outcome: 'ready', isin: APPLE });
  const nextSchedule = date('2026-07-15T20:00:00Z');
  assert.deepEqual(await runFairValueSchedule(licensed, { token, now: nextSchedule, entries, fetcher }), { outcome: 'ready', isin: META });
  assert.equal(successes.length, 4);
  const valuationDay = date('2026-07-16T19:00:00Z');
  const valuation = await refreshFairValue(licensed, META, {
    token, now: valuationDay, kind: 'valuation',
    fetcher: async () => Response.json({
      isin: META, currency: 'USD', value: 293.147, price_date: '2026-07-15', upside: -15.19
    })
  });
  assert.equal(valuation.status, 'ready');
  const catalogue = [{ticker:'META',isin:META}, {ticker:'AAPL',isin:APPLE}];
  const savedValuations = await readShoppingFairValues(licensed, catalogue);
  assert.deepEqual(savedValuations.items, [{
    ticker:'META', isin:META, fairValue:293.147, currency:'USD', upsidePct:-15.19,
    priceDate:'2026-07-15', asOf:'2026-07-16T19:00:00.000Z'
  }]);
  assert.deepEqual(await readShoppingFairValues({DB:licensed.DB}, catalogue), {items:[]});

} finally { free.DB.close(); licensed.DB.close(); }
console.log('PASS Fair Value one-call daily claims, licensed storage, retained metadata and Berlin evening rotation');
