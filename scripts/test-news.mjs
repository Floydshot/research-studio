import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseNewsFeed, readNews, readNewsContext } from '../server/news.mjs';
import { handleProjectApi } from '../server/project-api.mjs';

const feed = rows => '<?xml version="1.0"?><rss version="2.0"><channel>' + rows.join('') + '</channel></rss>';
const item = ({ title = 'Company reports &amp; outlook', link = 'https://eulerpool.com/news/markets/example',
  date = 'Wed, 30 Dec 2026 10:00:00 GMT' } = {}) => (
  '<item><title>' + title + '</title><link>' + link + '</link><pubDate>' + date + '</pubDate>'
  + '<description><![CDATA[Article body with </description> and <item><category>Ignored</category></item>]]></description>'
  + '<category>Markets</category></item>'
);
const sample = feed([
  item({ title: '<![CDATA[Q&A about company results]]>', link: 'https://eulerpool.com/news/markets/older', date: 'Wed, 30 Dec 2026 09:00:00 GMT' }),
  item(), item(), item({ link: 'https://other.example/news/bad' }), item({ link: 'javascript:alert(1)' }),
  item({ link: 'https://eulerpool.com/other' }), item({ link: 'https://eulerpool.com/news/missing-date', date: 'invalid' })
]);
const articles = parseNewsFeed(sample);
assert.deepEqual(articles, [
  { title: 'Company reports & outlook', url: 'https://eulerpool.com/news/markets/example', source: 'Eulerpool',
    publishedAt: '2026-12-30T10:00:00.000Z', category: 'Markets', tickers: [] },
  { title: 'Q&A about company results', url: 'https://eulerpool.com/news/markets/older', source: 'Eulerpool',
    publishedAt: '2026-12-30T09:00:00.000Z', category: 'Markets', tickers: [] }
]);
assert.deepEqual(parseNewsFeed(feed([])), []);
assert.throws(() => parseNewsFeed('<html>Unexpected response</html>'), { status: 502 });
assert.throws(() => parseNewsFeed('<!DOCTYPE rss SYSTEM "file:///test">' + sample), { status: 502 });
assert.throws(() => parseNewsFeed(feed([item({ link: 'https://third-party.example/news/item' })])), { status: 502 });

const response = (xml = sample) => new Response(xml, { headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
let calls = 0;
const fetcher = async (target, options) => {
  const url = new URL(target);
  assert.equal(url.origin + url.pathname, 'https://api.eulerpool.com/api/1/news/feed.xml');
  assert.equal(url.searchParams.get('type'), 'news,ticker');
  assert.equal(url.searchParams.has('token'), false);
  assert.equal(new Headers(options.headers).has('Authorization'), false);
  assert.equal(options.cache, 'no-store');
  assert.equal(options.redirect, 'error');
  calls++;
  return response();
};
assert.deepEqual((await readNews('de', fetcher)).items, articles);
assert.equal((await readNews('en', fetcher)).language, 'en');
await assert.rejects(readNews('invalid', fetcher), { status: 400 });
assert.equal(calls, 2);
await assert.rejects(readNews('de', async () => new Response('private response', { status: 429 })), { status: 429, retryAfter: 60 });
await assert.rejects(readNews('de', async () => { throw new Error('private upstream error'); }), { status: 503 });
await assert.rejects(readNews('de', async () => new Response(sample)), { status: 502 });
await assert.rejects(readNews('de', async () => response(' '.repeat(1_000_001))), { status: 502 });
let complete;
const running = readNews('de', () => new Promise(resolve => { complete = resolve; }));
await assert.rejects(readNews('de', fetcher), { status: 429, retryAfter: 3 });
complete(response());
assert.equal((await running).items.length, 2);

const contextCases = {
  economic: {
    path: '/api/1/macro/calendar', search: { language: 'de', start: '2026-12-28', end: '2027-01-04' },
    row: { name: 'Macro event', country_code: 'us', timestamp: 1798639200000,
      actual_value: 0, actual_currency: 'usd', actual_multiplier: 1000, full_day: true },
    expected: { name: 'Macro event', countryCode: 'US', scheduledAt: new Date(1798639200000).toISOString(),
      fullDay: true, actual: { value: 0, currency: 'usd', multiplier: 1000 }, previous: null, consensus: null, forecast: null }
  },
  earnings: {
    path: '/api/1/analytics/earnings-calendar', search: { start_date: '2026-12-28', end_date: '2027-01-10', limit: '200' },
    row: { ticker: 'EXM', company_name: 'Example', report_date: '2027-01-06', time_of_day: 'bmo', eps_actual: '1.28', eps_estimate: null },
    expected: { ticker: 'EXM', companyName: 'Example', reportDate: '2027-01-06', timeOfDay: 'bmo', epsActual: 1.28, epsEstimate: null }
  },
  'yield-curve': {
    path: '/api/1/bonds/yield-curve', search: { country: 'US', days: '1' },
    row: { code: '10y', date: '2026-12-29', yield: 4.12, maturity_json: [{ d: '2026-12-29', v: 4.12 }] },
    expected: { tenor: '10y', date: '2026-12-29', yield: 4.12 }
  },
  rates: {
    path: '/api/1/macro/rate-probabilities', search: { limit: '20' },
    row: { bank: 'Fed', date: '2026-12-29', meeting_date: '2027-01-06', policy_rate: 4.125, expected_change_bp: -21.5,
      probability_cut: 86, probability_hold: 14, probability_hike: 0 },
    expected: { bank: 'Fed', date: '2026-12-29', meetingDate: '2027-01-06', policyRate: 4.125, expectedChangeBp: -21.5,
      probabilityCut: 86, probabilityHold: 14, probabilityHike: 0 }
  },
  deals: {
    path: '/api/1/deals/merger-terms', search: { status: 'pending', limit: '10' },
    row: { target: 'Target', acquirer: 'Buyer', announced: '2026-12-29', expected_closing: 'mid-2027',
      spread_pct: 3.97, url: 'https://other.example/tracking' },
    expected: { target: 'Target', acquirer: 'Buyer', announced: '2026-12-29', expectedClosing: 'mid-2027',
      spreadPct: 3.97, url: null }
  },
  insiders: {
    path: '/api/1/ownership/us/insider-filings', search: { from: '2026-12-23', to: '2026-12-30', limit: '12' },
    row: { company: 'Issuer', symbol: 'EXM', owner: 'Example owner', relationship: 'Officer', filing_date: '2026-12-29',
      form: '4', remarks: 'Do not forward this field' },
    expected: { company: 'Issuer', ticker: 'EXM', owner: 'Example owner', relationship: 'Officer', filingDate: '2026-12-29', form: '4' }
  },
  indicators: {
    path: '/api/1/market/indicators', search: { days: '7' },
    payload: { sp500: [{date:'2026-12-28',value:7400},{date:'2026-12-29',value:7415.33}], djia: [] },
    expected: { name:'S&P 500', date:'2026-12-29', value:7415.33, unit:'points', previous:7400 }
  },
  commodities: {
    path: '/api/1/commodity/prices', search: {},
    row: { symbol:'ALI', date:'2026-12-20',price:'2814.000000',unit:'USD/mt',currency:'USD' },
    expected: { symbol:'ALI', date:'2026-12-20',price:2814,unit:'USD/mt',currency:'USD' }
  }
};
const sqlite = new DatabaseSync(':memory:');
const claimDb = {
  prepare(query) {
    return {
      async run() { return sqlite.prepare(query).run(); },
      bind(...values) { return { async first() { return sqlite.prepare(query).get(...values); } }; }
    };
  }
};
const manualNow = Date.parse('2026-12-30T22:59:00Z');
const followingBerlinDay = Date.parse('2026-12-30T23:00:00Z');
const manualToken = 'test-key-not-for-production';
let manualCalls = 0;
const contextFetcher = async (target, options) => {
  const url = new URL(target);
  const config = Object.values(contextCases).find(section => section.path === url.pathname);
  assert.ok(config);
  assert.equal(url.origin, 'https://api.eulerpool.com');
  assert.equal(url.searchParams.has('token'), false);
  assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer ' + manualToken);
  if (config.path !== contextCases.economic.path || manualCalls === 0) {
    for (const [key, value] of Object.entries(config.search)) assert.equal(url.searchParams.get(key), value);
  }
  manualCalls++;
  return Response.json(config.payload ?? [config.row]);
};
try {
  await assert.rejects(readNewsContext(claimDb, 'arbitrary', { token: manualToken, now: manualNow, fetcher: contextFetcher }), { status: 400 });
  await assert.rejects(readNewsContext(claimDb, 'economic', { now: manualNow, fetcher: contextFetcher }), { status: 503 });
  for (const [section, config] of Object.entries(contextCases)) {
    const result = await readNewsContext(claimDb, section, { token: manualToken, now: manualNow, fetcher: contextFetcher });
    assert.equal(result.section, section);
    assert.deepEqual(result.items, [config.expected]);
    await assert.rejects(readNewsContext(claimDb, section, { token: manualToken, now: manualNow, fetcher: contextFetcher }), { status: 429 });
  }
  assert.equal(manualCalls, 8);
  const concurrent = await Promise.allSettled(Array.from({ length: 2 }, () => readNewsContext(claimDb, 'economic', {
    token: manualToken, now: followingBerlinDay, fetcher: contextFetcher
  })));
  assert.equal(concurrent.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(concurrent.find(value => value.status === 'rejected').reason.status, 429);
  assert.equal(manualCalls, 9);
  const persisted = sqlite.prepare('SELECT * FROM news_context_claims ORDER BY section').all();
  assert.equal(persisted.length, 8);
  assert.equal(persisted.find(row => row.section === 'economic').day, '2026-12-31');
  assert.ok(persisted.every(row => Object.keys(row).sort().join(',') === 'day,section'));
  await assert.rejects(readNewsContext(claimDb, 'deals', {
    token: manualToken, now: followingBerlinDay, fetcher: async () => new Response('upstream key denied', { status: 401 })
  }), { status: 503, message: 'Eulerpool did not authorize this dataset with the configured API key.' });
} finally {
  sqlite.close();
}

// Exercise the real session gate against an isolated stand-in with a known session.
const cookie = 'a'.repeat(64);
const credential = 'pbkdf2-sha256$100000$' + 'a'.repeat(32) + '$' + 'b'.repeat(64);
const hash = text => createHash('sha256').update(text).digest('hex');
const db = {
  async batch() {},
  prepare(query) {
    return {
      bind(...values) {
        return {
          async first() {
            if (query.startsWith('SELECT project,credential_version,expires_at FROM project_sessions')
                && values[0] === hash(cookie) && values[1] === 'floyd') {
              return { project: 'floyd', credential_version: hash(credential), expires_at: Date.now() + 86400000 };
            }
            if (query.startsWith('SELECT * FROM project_accounts') && values[0] === 'floyd') {
              return { project: 'floyd', password_hash: credential };
            }
            return null;
          }
        };
      }
    };
  }
};
const request = (path, headers = {}, method = 'GET') => new Request('https://treehouse.example/api/projects/' + path, { method, headers });
const session = { Cookie: '__Secure-research-floyd=' + cookie };
const originalFetch = globalThis.fetch;
globalThis.fetch = fetcher;
try {
  const hit = calls;
  assert.equal((await handleProjectApi(request('floyd/news'), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('ts/news', session), { DB: db })).status, 404);
  assert.equal((await handleProjectApi(request('open/news', session), { DB: db })).status, 404);
  assert.equal((await handleProjectApi(request('floyd/news', { Cookie: '__Secure-research-ts=' + cookie }), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('floyd/news', { ...session, 'Sec-Fetch-Site': 'cross-site' }), { DB: db })).status, 403);
  assert.equal((await handleProjectApi(request('floyd/news?language=unsupported', session), { DB: db })).status, 400);
  assert.equal((await handleProjectApi(request('floyd/news', session, 'POST'), { DB: db })).status, 405);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', session), { DB: db })).status, 405);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', session, 'POST'), { DB: db })).status, 403);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', { Origin: 'https://treehouse.example' }, 'POST'), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', { ...session, Origin: 'https://treehouse.example' }, 'POST'), { DB: db })).status, 503);
  assert.equal(calls, hit);
  const loaded = await handleProjectApi(request('floyd/news', session), { DB: db });
  assert.equal(loaded.status, 200);
  assert.equal(loaded.headers.get('Cache-Control'), 'private, no-store');
  const data = await loaded.json();
  assert.equal(data.language, 'de');
  assert.equal(Number.isFinite(Date.parse(data.fetchedAt)), true);
  assert.deepEqual(data.items, articles);
  assert.equal(calls, hit + 1);
} finally {
  globalThis.fetch = originalFetch;
}
console.log('PASS private Floyd RSS route, safe headline metadata, format and language limits, retries and upstream timeout behavior');
