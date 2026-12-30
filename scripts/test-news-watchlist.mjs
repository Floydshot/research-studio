import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadNewsWatchlist, NewsWatchlistError } from '../server/news-watchlist.mjs';

const sqlite = new DatabaseSync(':memory:');
const db = {
  prepare(query) {
    return {
      async run() { return sqlite.prepare(query).run(); },
      bind(...values) { return { async first() { return sqlite.prepare(query).get(...values); } }; }
    };
  }
};
const token = 'example-key-for-tests';
const berlinLate = Date.parse('2026-12-30T22:59:00Z');
const berlinTomorrow = Date.parse('2026-12-30T23:00:00Z');
const url = 'https://finance.example.com/articles/example';
const archive = [
  { title: 'Two sectors', link: 'https://finance.example.com/articles/other', ts: '2026-12-29T12:00:00Z', symbols: ['MUV2.XETRA'] },
  { title: '  Company news\n for investors ', link: url, ts: '2026-12-29T14:00:00Z', symbols: [' aapl.us ', 'SAP.XETRA', 'US0378331005', 'US0378331005', 'not an identifier'], tags: ['EARNINGS'], description: 'Provider body excluded' },
  { title: 'Company news for investors', link: url + '#update', ts: '2026-12-29T14:00:00Z', symbols: ['AAPL.US', 'MSFT.US'], tags: ['MARKETS'] },
  { title: 'General news with no security tags', link: 'https://example.com/general', ts: '2026-12-29T15:00:00Z' },
  { title: 'Invalid link', link: 'javascript:alert(1)', ts: '2026-12-29T10:00:00Z', symbols: ['AAPL.US'] },
  { title: 'Credentials in link', link: 'https://username:secret@foo.example', ts: '2026-12-29T10:00:00Z', symbols: ['AAPL.US'] },
  { title: 'Invalid date', link: 'https://example.com/invalid', ts: 'invalid', symbols: ['AAPL.US'] }
];
const company = [
  { source: 'ft', title: 'Amazon headline', url: 'https://www.ft.com/content/some-headline', publishedAt: '2026-12-30T10:00:00Z', summary: 'Provider summary excluded' }
];
let calls = 0;
const fetcher = async (target, options) => {
  const request = new URL(target);
  assert.equal(request.origin, 'https://api.eulerpool.com');
  assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer ' + token);
  assert.equal(options.cache, 'no-store');
  assert.equal(options.redirect, 'manual');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(request.searchParams.has('token'), false);
  calls++;
  if (request.pathname === '/api/1/news/archive') {
    assert.equal(request.searchParams.has('symbol'), false);
    assert.equal(request.searchParams.get('limit'), '2000');
    const first = request.searchParams.get('to') === '2026-12-30';
    assert.equal(request.searchParams.get('to'), first ? '2026-12-30' : '2026-12-31');
    assert.equal(request.searchParams.get('from'), first ? '2026-12-27' : '2026-12-28');
    return Response.json(archive);
  }
  assert.ok(['/api/1/news/headlines/US0231351067', '/api/1/news/headlines/AMZN.US'].includes(request.pathname));
  assert.equal(request.searchParams.get('limit'), '16');
  assert.equal(request.searchParams.get('per_source'), '4');
  return Response.json(company);
};

try {
  const options = { token, now: berlinLate, fetcher };
  await assert.rejects(loadNewsWatchlist(db, { ...options, token: null }), { status: 503 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: '../secrets' }), { status: 400 });
  assert.equal(calls, 0);
  const data = await loadNewsWatchlist(db, options);
  assert.ok(Number.isFinite(Date.parse(data.fetchedAt)));
  assert.deepEqual(data.items, [
    { title: 'Company news for investors', url, source: 'finance.example.com', publishedAt: '2026-12-29T14:00:00.000Z', category: 'EARNINGS', tickers: ['AAPL.US', 'SAP.XETRA', 'MSFT.US'], isins: ['US0378331005'], topics: ['EARNINGS', 'MARKETS'] },
    { title: 'Two sectors', url: 'https://finance.example.com/articles/other', source: 'finance.example.com', publishedAt: '2026-12-29T12:00:00.000Z', category: '', tickers: ['MUV2.XETRA'], isins: [], topics: [] }
  ]);
  assert.equal(calls, 1);
  await assert.rejects(loadNewsWatchlist(db, options), error => error instanceof NewsWatchlistError && error.status === 429);
  assert.equal(calls, 1);

  const companyData = await loadNewsWatchlist(db, { ...options, identifier: ' us0231351067 ' });
  assert.deepEqual(companyData.items, [
    { title: 'Amazon headline', url: 'https://www.ft.com/content/some-headline', source: 'Financial Times', publishedAt: '2026-12-30T10:00:00.000Z', category: '', tickers: [], isins: ['US0231351067'], topics: [] }
  ]);
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: 'MSFT' }), { status: 429 });
  assert.equal(calls, 2);

  const concurrent = await Promise.allSettled(Array.from({ length: 2 }, () => loadNewsWatchlist(db, { ...options, now: berlinTomorrow })));
  assert.equal(concurrent.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(concurrent.find(value => value.status === 'rejected').reason.status, 429);
  assert.equal(calls, 3);
  assert.deepEqual((await loadNewsWatchlist(db, { ...options, identifier: 'amzn.us', now: berlinTomorrow })).items[0].tickers, ['AMZN.US']);
  assert.equal(calls, 4);
  const future = day => Date.parse(`2027-01-0${day}T08:00:00Z`);
  await assert.rejects(loadNewsWatchlist(db, { ...options, now: future(1), fetcher: async () => Response.json({ items: [] }) }), { status: 502 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, now: future(2), fetcher: async () => new Response('{not json', { headers: { 'Content-Type': 'application/json' } }) }), { status: 502 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, now: future(3), fetcher: async () => new Response('provider detail', { status: 403 }) }), { status: 503 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, now: future(4), fetcher: async () => Response.json([' '.repeat(2_000_001)]) }), { status: 502 });
  const empty = await loadNewsWatchlist(db, { ...options, now: future(5), fetcher: async () => Response.json([]) });
  assert.deepEqual(empty.items, []);
  const claims = sqlite.prepare('SELECT * FROM news_watchlist_claims ORDER BY scope').all().map(row => Object.assign({}, row));
  assert.deepEqual(claims, [{ scope: 'archive', day: '2027-01-05' }, { scope: 'company', day: '2026-12-31' }]);
} finally {
  sqlite.close();
}

console.log('News watchlist tests passed');
