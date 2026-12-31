import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { newsExcerpt, parseNewsFeed, readNews, readNewsContext } from '../server/news.mjs';
import { handleProjectApi } from '../server/project-api.mjs';
import { readNewsWire, readNewsWireArticle, refreshNewsWire } from '../server/news-wire.mjs';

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
    publishedAt: '2026-12-30T10:00:00.000Z', category: 'Markets', tickers: [], summary: 'Article body with and Ignored' },
  { title: 'Q&A about company results', url: 'https://eulerpool.com/news/markets/older', source: 'Eulerpool',
    publishedAt: '2026-12-30T09:00:00.000Z', category: 'Markets', tickers: [], summary: 'Article body with and Ignored' }
]);
assert.equal(newsExcerpt('First  sentence.\nSecond sentence.'), 'First sentence. Second sentence.');
assert.equal(newsExcerpt('Repeated headline', 'Repeated headline'), '');
assert.equal(newsExcerpt('<b>Untrusted markup</b>'), '');
assert.equal(newsExcerpt(Array(21).fill('word').join(' ')), Array(20).fill('word').join(' ') + '…');
assert.equal(newsExcerpt('a'.repeat(148) + '😀' + 'b').length, 149);
assert.equal(newsExcerpt('a'.repeat(151)).length, 150);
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
  assert.equal(options.redirect, 'manual');
  calls++;
  return response();
};
assert.deepEqual((await readNews('de', fetcher)).items, articles);
assert.equal((await readNews('en', fetcher)).language, 'en');
await assert.rejects(readNews('invalid', fetcher), { status: 400 });
assert.equal(calls, 2);
await assert.rejects(readNews('de', async () => new Response('private response', { status: 429 })), { status: 429, retryAfter: 60 });
await assert.rejects(readNews('de', async () => new Response(null, {
  status: 302, headers: { Location: 'https://other.example/feed' }
})), { status: 503 });
await assert.rejects(readNews('de', async () => { throw new Error('private upstream error'); }), { status: 503 });
await assert.rejects(readNews('de', async () => new Response(sample)), { status: 502 });
await assert.rejects(readNews('de', async () => response(' '.repeat(1_000_001))), { status: 502 });
let complete;
const running = readNews('de', () => new Promise(resolve => { complete = resolve; }));
await assert.rejects(readNews('de', fetcher), { status: 429, retryAfter: 3 });
complete(response());
assert.equal((await running).items.length, 2);

// Exercise the real retention and compare-and-swap statements against SQLite.
const wireSqlite = new DatabaseSync(':memory:');
const wireDb = {
  prepare(query) {
    return {
      async run() { return wireSqlite.prepare(query).run(); },
      async first() { return wireSqlite.prepare(query).get(); },
      bind(...values) { return { async first() { return wireSqlite.prepare(query).get(...values); } }; }
    };
  }
};
const wireBase = Date.parse('2026-12-30T10:10:00Z');
const halfHour = 30 * 60_000;
let wireClock = wireBase;
let wireInput = sample;
let wireCalls = 0;
const wireOptions = {
  now: () => wireClock,
  fetcher: async (...args) => {
    await fetcher(...args);
    assert.equal(new URL(args[0]).searchParams.get('language'), 'en');
    wireCalls++;
    return wireInput === null ? new Response(null, {status:503}) : response(wireInput);
  }
};
const initialWire = await Promise.all([readNewsWire(wireDb, 'en', wireOptions), refreshNewsWire(wireDb, wireOptions)]);
assert.deepEqual(initialWire[0], initialWire[1]);
assert.equal(wireCalls, 1, 'overlapping initial view and cron share one fetch');
assert.equal(initialWire[0].fetchedAt, new Date(wireBase).toISOString());
assert.equal(initialWire[0].items.length, 2);
assert.ok(initialWire[0].items.every(article => article.summary === 'Article body with and Ignored'));
const { tickers: unusedTickers, ...wireArticle } = articles[0];
assert.deepEqual(await readNewsWireArticle(wireDb, wireArticle.url, { now: wireClock }), wireArticle);
assert.equal(await readNewsWireArticle(wireDb, wireArticle.url + '?different=1', { now: wireClock }), null);
wireClock += halfHour - 1;
assert.deepEqual(await readNewsWire(wireDb, 'en', wireOptions), initialWire[0]);
assert.equal(wireCalls, 1, 'fresh view reads the durable wire without another fetch');
wireClock += 2;
wireInput = feed([item({ title:'AI earnings forecasts',link:'https://eulerpool.com/news/technology/new',
  date:new Date(wireClock).toUTCString() }), item()]);
const mergedWire = await refreshNewsWire(wireDb, wireOptions);
assert.deepEqual(mergedWire.items.map(article => article.title),
  ['AI earnings forecasts', 'Company reports & outlook', 'Q&A about company results']);
assert.equal(mergedWire.fetchedAt, new Date(wireClock).toISOString());
wireClock += halfHour + 1;
wireInput = null;
const staleWire = await readNewsWire(wireDb, 'en', wireOptions);
assert.deepEqual(staleWire, { ...mergedWire, stale: true });
assert.equal(wireCalls, 3);
wireClock += 72 * 60 * 60_000 + 1;
assert.equal(await readNewsWireArticle(wireDb, wireArticle.url, { now: wireClock }), null);
await assert.rejects(readNewsWire(wireDb, 'en', wireOptions), {status:503});
wireInput = feed([item({date:new Date(wireClock).toUTCString()})]);
const recoveredWire = await refreshNewsWire(wireDb, wireOptions);
assert.deepEqual(recoveredWire.items.map(article => article.title), ['Company reports & outlook']);
assert.equal(recoveredWire.fetchedAt, new Date(wireClock).toISOString());
const storedWire = wireSqlite.prepare('SELECT items FROM news_wire WHERE id=1').get();
assert.equal(JSON.parse(storedWire.items).length, 1);
assert.equal(JSON.parse(storedWire.items)[0].summary, 'Article body with and Ignored');
assert.ok(!storedWire.items.includes('tickers'));
wireSqlite.close();
console.log('PASS 30-minute English wire cache, bounded preview retention and stale fallback');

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
    expected: { symbol:'sp500', name:'S&P 500', date:'2026-12-29', value:7415.33, unit:'points', previous:7400, previousDate:'2026-12-28' }
  },
  commodities: {
    path: '/api/1/commodity/prices', search: {},
    row: { symbol:'ALI', date:'2026-12-20',price:'2814.000000',unit:'USD/mt',currency:'USD' },
    expected: { symbol:'ALI', date:'2026-12-20',price:2814,unit:'USD/mt',currency:'USD' }
  },
  bitcoin: {
    path: '/api/1/desk/price/assets/COIN%3ABTC', search: {},
    payload: { t:[1798502400,1798588800], c:[87000,88000], currency:'USD' },
    expected: { symbol:'BTC', name:'Bitcoin', date:'2026-12-30', value:88000, unit:'USD', currency:'USD',
      previous:87000, previousDate:'2026-12-29' }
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
  const commodityList = [{ symbol:'BZ', asOf:'2026-12-29', lastQuote:'62.25', chg:-0.5, unit:'USD/bbl', currency:'USD' },
    { symbol:'XAU', asOf:'2026-12-29', lastQuote:'4440', chg:12, unit:'USD/oz', currency:'USD' },
    { symbol:'XAU', asOf:'2026-12-28', lastQuote:'4410', chg:10, unit:'USD/oz', currency:'USD' },
    { symbol:'XAU', asOf:'2027-01-03', lastQuote:'10000', chg:250, unit:'USD/oz', currency:'USD' }];
  const stripFetcher = async (target, options) => {
    if (!target.endsWith('/commodity/list')) return contextFetcher(target, options);
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer ' + manualToken);
    return Response.json(commodityList);
  };
  const strip = await readNewsContext(claimDb, 'market-strip', {
    token:manualToken, now:followingBerlinDay, fetcher:stripFetcher
  });
  assert.deepEqual(strip.items, [contextCases.indicators.expected,
    {symbol:'GOLD',name:'Gold',date:'2026-12-29',value:4440,unit:'USD/oz',currency:'USD',previous:4428,previousDate:null,
      source:'Eulerpool',sourceUrl:'https://eulerpool.com/commodity/XAU'},
    {symbol:'BRENT',name:'Brent',date:'2026-12-29',value:62.25,unit:'USD/bbl',currency:'USD',previous:62.75,previousDate:null,
      source:'Eulerpool',sourceUrl:'https://eulerpool.com/commodity/BZ'},
    contextCases.bitcoin.expected
  ]);
  assert.deepEqual(strip.unavailable, []);
  await assert.rejects(readNewsContext(claimDb, 'market-strip', { token:manualToken, now:followingBerlinDay, fetcher:stripFetcher }), { status:429 });
  const nextDay = followingBerlinDay + 86400000;
  await readNewsContext(claimDb, 'market-commodities', { token:manualToken, now:nextDay, fetcher:stripFetcher });
  const partial = await readNewsContext(claimDb, 'market-strip', { token:manualToken, now:nextDay, fetcher:stripFetcher });
  assert.deepEqual(partial.unavailable, ['market-commodities']);
  assert.deepEqual(partial.items.map(row => row.symbol), ['sp500','BTC']);
} finally {
  sqlite.close();
}

const treasuryEntry = (date, rates) => `<entry><content><m:properties><d:NEW_DATE m:type="Edm.DateTime">${date}T00:00:00</d:NEW_DATE>`
  + Object.entries(rates).map(([field,value]) => `<d:BC_${field} m:type="Edm.Double">${value}</d:BC_${field}>`).join('')
  + '</m:properties></content></entry>';
const treasuryResponse = entries => new Response(`<?xml version="1.0"?><feed xml:base="https://home.treasury.gov/" xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`,
  { headers:{'Content-Type':'application/xml'} });
let treasuryCalls = 0;
const treasuryFetcher = async (target, options) => {
  const url = new URL(target);
  assert.equal(url.origin,'https://home.treasury.gov');
  assert.equal(url.searchParams.get('data'),'daily_treasury_yield_curve');
  assert.equal(new Headers(options.headers).has('Authorization'), false);
  treasuryCalls++;
  return treasuryResponse(treasuryEntry('2026-12-30',{'10YEAR':4.29,'2YEAR':3.88,'1MONTH':3.72,'1_5MONTH':3.78})
    + treasuryEntry('2026-12-29',{'10YEAR':4.26,'2YEAR':3.87,'20YEAR':4.56}) + treasuryEntry('2027-01-01',{'10YEAR':40}));
};
const curves = await Promise.all(Array.from({ length:2 }, () => readNewsContext(null, 'yield-curve', {
  token:manualToken, now:manualNow, fetcher:treasuryFetcher
})));
assert.equal(treasuryCalls, 1);
assert.deepEqual(curves[0], curves[1]);
assert.deepEqual(curves[0].items, [
  {tenor:'1m',date:'2026-12-30',yield:3.72}, {tenor:'1.5m',date:'2026-12-30',yield:3.78},
  {tenor:'2y',date:'2026-12-30',yield:3.88}, {tenor:'10y',date:'2026-12-30',yield:4.29}
]);
assert.equal(curves[0].benchmark.source, 'U.S. Treasury');
assert.equal(curves[0].benchmark.previous, 4.26);
assert.equal(curves[0].benchmark.previousDate, '2026-12-29');
await readNewsContext(null,'yield-curve',{ now:manualNow+15*60*1000, fetcher:treasuryFetcher });
assert.equal(treasuryCalls,2);

const months = [];
const yearTurn = await readNewsContext(null,'yield-curve',{
  now:Date.parse('2027-01-01T22:00:00Z'), fetcher:async target => {
    const month = new URL(target).searchParams.get('field_tdr_date_value_month');
    months.push(month);
    return treasuryResponse(month === '202701' ? '' : treasuryEntry('2026-12-31',{'10YEAR':4.29,'2YEAR':3.88})
      + treasuryEntry('2026-12-30',{'10YEAR':4.26}));
  }
});
assert.deepEqual(months,['202701','202612']);
assert.equal(yearTurn.benchmark.date,'2026-12-31');
assert.equal(yearTurn.benchmark.previousDate,'2026-12-30');

let publicMarketCalls = 0;
const publicFetcher = async (target, options) => {
  const url = new URL(target);
  assert.equal(url.origin + url.pathname,'https://fred.stlouisfed.org/graph/fredgraph.csv');
  assert.equal(url.searchParams.get('id'),'DCOILBRENTEU');
  assert.equal(new Headers(options.headers).has('Authorization'),false);
  publicMarketCalls++;
  return new Response('observation_date,DCOILBRENTEU\r\n2026-12-28,60.89\r\n2026-12-29,61.21\r\n2026-12-30,\r\n2026-12-31,99.01', {
    headers:{'Content-Type':'application/csv'}
  });
};
const publicMarket = await readNewsContext(null,'market-public',{ token:manualToken, now:manualNow, fetcher:publicFetcher });
assert.deepEqual(publicMarket.items,[{symbol:'BRENT',name:'Brent',date:'2026-12-29',value:61.21,unit:'USD/bbl',currency:'USD',
  previous:60.89,previousDate:'2026-12-28',source:'U.S. Energy Information Administration via FRED',
  sourceUrl:'https://fred.stlouisfed.org/series/DCOILBRENTEU'}]);
await readNewsContext(null,'market-public',{ now:manualNow+15*60*1000, fetcher:publicFetcher });
assert.equal(publicMarketCalls,1);

// Exercise the real session gate against an isolated stand-in with a known session.
const cookie = 'a'.repeat(64);
const tsCookie = 'b'.repeat(64);
const demoCookie = 'c'.repeat(64);
const memberCookies = new Map([['floyd', cookie], ['ts', tsCookie]]);
const credential = 'pbkdf2-sha256$100000$' + 'a'.repeat(32) + '$' + 'b'.repeat(64);
const hash = text => createHash('sha256').update(text).digest('hex');
const recentWireArticle = { ...wireArticle, publishedAt: new Date().toISOString() };
const { source: unusedSource, ...storedRecentWireArticle } = recentWireArticle;
const db = {
  async batch() {},
  prepare(query) {
    return {
      async run() {},
      async first() {
        return query === 'SELECT fetched_at, items FROM news_wire WHERE id=1'
          ? { fetched_at: Date.now(), items: JSON.stringify([storedRecentWireArticle]) } : null;
      },
      bind(...values) {
        return {
          async all() { return { results: [] }; },
          async first() {
            const member = memberCookies.get(values[1]);
            if (query.startsWith('SELECT project,credential_version,expires_at FROM project_sessions')
                && member && values[0] === hash(member)) {
              return { project: values[1], credential_version: hash(credential), expires_at: Date.now() + 86400000 };
            }
            if (query.startsWith('SELECT * FROM project_accounts') && memberCookies.has(values[0])) {
              return { project: values[0], password_hash: credential };
            }
            if (query.startsWith('SELECT expires_at FROM demo_sessions') && values[0] === hash(demoCookie)) {
              return { expires_at: Date.now() + 86400000 };
            }
            return null;
          }
        };
      }
    };
  }
};
const request = (path, headers = {}, method = 'GET', body) => new Request('https://treehouse.example/api/projects/' + path, {
  method, headers, body: body === undefined ? undefined : JSON.stringify(body)
});
const session = { Cookie: '__Secure-research-floyd=' + cookie };
const tsSession = { Cookie: '__Secure-research-ts=' + tsCookie };
const demoSession = { Cookie: '__Secure-research-open=' + demoCookie };
const originalFetch = globalThis.fetch;
globalThis.fetch = fetcher;
try {
  const hit = calls;
  assert.equal((await handleProjectApi(request('floyd/news'), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('ts/news', session), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('open/news', session), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('floyd/news', tsSession), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('ts/news', { Cookie: '__Secure-research-ts=' + cookie }), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('other/news', tsSession), { DB: db })).status, 404);
  for (const [project, headers] of [['ts', tsSession], ['open', demoSession]]) {
    const wire = await handleProjectApi(request(project + '/news?language=en', headers), { DB: db });
    assert.equal(wire.status, 200);
    assert.deepEqual((await wire.json()).items.map(item => item.url), [recentWireArticle.url]);
    const sameOrigin = { ...headers, Origin: 'https://treehouse.example', 'Content-Type': 'application/json' };
    const watchlist = await handleProjectApi(request(project + '/news/watchlist', sameOrigin, 'POST', {
      holdings: [{ ticker:'MSFT', name:'Microsoft', isin:'US5949181045' }], language:'en'
    }), { DB: db });
    assert.equal(watchlist.status, 200);
    assert.deepEqual((await watchlist.json()).unavailable, ['MSFT']);
  }
  assert.equal((await handleProjectApi(request('open/news/context/earnings', { ...demoSession, Origin: 'https://treehouse.example' }, 'POST'), { DB: db })).status, 403);
  assert.equal((await handleProjectApi(request('floyd/news', { ...session, 'Sec-Fetch-Site': 'cross-site' }), { DB: db })).status, 403);
  assert.equal((await handleProjectApi(request('floyd/news?language=unsupported', session), { DB: db })).status, 400);
  assert.equal((await handleProjectApi(request('floyd/news', session, 'POST'), { DB: db })).status, 405);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', session), { DB: db })).status, 405);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', session, 'POST'), { DB: db })).status, 403);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', { Origin: 'https://treehouse.example' }, 'POST'), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request('floyd/news/context/earnings', { ...session, Origin: 'https://treehouse.example' }, 'POST'), { DB: db })).status, 503);
  const articlePath = 'floyd/news/article?url=' + encodeURIComponent(wireArticle.url + '?.tsrc=rss#heading');
  assert.equal((await handleProjectApi(request(articlePath), { DB: db })).status, 401);
  assert.equal((await handleProjectApi(request(articlePath, session, 'POST'), { DB: db })).status, 405);
  assert.equal((await handleProjectApi(request('floyd/news/article', session), { DB: db })).status, 400);
  assert.equal((await handleProjectApi(request('floyd/news/article?url=javascript%3Aalert%281%29', session), { DB: db })).status, 400);
  assert.equal((await handleProjectApi(request('floyd/news/article?url=https%3A%2F%2Fmissing.example', session), { DB: db })).status, 404);
  const articleResult = await handleProjectApi(request(articlePath, session), { DB: db });
  assert.equal(articleResult.status, 200);
  assert.equal(articleResult.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await articleResult.json(), recentWireArticle);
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
console.log('PASS project-scoped News routes, safe headline metadata, format and language limits, retries and upstream timeout behavior');
