import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDepotNews, loadNewsWatchlist, NewsWatchlistError } from '../server/news-watchlist.mjs';

const now = Date.parse('2026-12-30T12:00:00Z');
const articleDate = 'Wed, 30 Dec 2026 10:00:00 GMT';
const logo = 'https://s.yimg.com/rz/yahoo-finance.png';
const yahooItem = (title, slug, { summary = '', date = articleDate, url = 'https://example.com/news/' + slug + '?.tsrc=rss', image = '' } = {}) =>
  `<item><title>${title}</title><link>${url}</link><pubDate>${date}</pubDate><description>${summary}</description>${image}</item>`;
const yahooFeed = (ticker, items) => new Response(`<?xml version="1.0"?><rss><channel><image><url>${logo}</url><title>Channel logo</title></image>
  ${items.join('\n')}<language>en-US</language><title>Yahoo! Finance: ${ticker} News</title></channel></rss>`, {
  headers: { 'Content-Type': 'application/xml; charset=utf-8' }
});
const holdings = [
  { ticker: 'GOOGL', name: 'Alphabet Inc.', isin: 'US02079K3059' },
  { ticker: 'AMZN', name: 'Amazon', isin: 'US0231351067' },
  { ticker: 'ALV.DE', name: 'Allianz SE', isin: 'DE0008404005' },
  { ticker: 'ZURN.SW', name: 'Zurich Insurance', isin: 'CH0011075394' },
  { ticker: 'D05.SI', name: 'DBS Group Holdings', isin: 'SG1L01001701' },
  { ticker: '8766.T', name: 'Tokio Marine', isin: 'JP3910660004', aliases: ['東京海上ホールディングス'] },
  { ticker: 'SAP.DE', name: 'SAP', isin: 'DE0007164600' }
];
const joint = yahooItem('Alphabet and Amazon invest in new infrastructure', 'joint');
const feeds = {
  GOOGL: [joint, yahooItem('Google reviews 2027 cloud spending', 'google', { summary: 'The provider&apos;s supplied excerpt.', image: '<media:thumbnail url="https://s.yimg.com/news/photo.png"/>' }),
    yahooItem('Sector earnings roundup', 'excerpt', { summary: '<![CDATA[Services led by Alphabet reached new markets.]]>' }),
    yahooItem('New $GOOGL forecast', 'ticker'), yahooItem('Comparing $GOOGL.O alternatives', 'not-exact'),
    yahooItem('Alphabetically sorted data', 'substring'), yahooItem('Unrelated Fortinet release', 'unrelated'),
    yahooItem('Alphabet old filing', 'old', { date: 'Wed, 21 Oct 2026 15:00:00 GMT' }),
    yahooItem('Alphabet future filing', 'future', { date: 'Thu, 31 Dec 2026 15:00:00 GMT' }),
    yahooItem('Alphabet bad link', 'bad', { url: 'javascript:alert(1)' }),
    yahooItem('Alphabet unrelated image', 'image', { image: '<media:thumbnail url="https://outside.example/private.png"/>' })],
  AMZN: [joint, yahooItem('Amazon releases updated package tracking', 'amzn')],
  'ALV.DE': [yahooItem('Die Allianz-Aktie im Fokus', 'allianz')],
  'ZURN.SW': [yahooItem('UBS hebt Zurich auf Buy', 'zurich')],
  'D05.SI': [yahooItem('DBS expands Hong Kong wealth service', 'dbs')],
  '8766.T': [yahooItem('東京海上ホールディングスが新サービスを発表', 'tokio')],
  'SAP.DE': [yahooItem('This trick can sap energy from your stocks', 'sap-lower'), yahooItem('SAP reports software revenue', 'sap')]
};
let inFlight = 0;
let busiest = 0;
const outbound = [];
async function yahooFetcher(target, options) {
  const url = new URL(target);
  assert.equal(url.origin + url.pathname, 'https://feeds.finance.yahoo.com/rss/2.0/headline');
  assert.deepEqual([...url.searchParams.keys()], ['s', 'region', 'lang']);
  assert.equal(options.redirect, 'manual');
  assert.equal(new Headers(options.headers).has('Authorization'), false);
  assert.equal(new Headers(options.headers).has('Cookie'), false);
  const ticker = url.searchParams.get('s');
  assert.match(ticker, /^[A-Z0-9.-]+$/);
  outbound.push(ticker);
  if (ticker.endsWith('.DE') || ticker.endsWith('.SW')) {
    assert.equal(url.searchParams.get('lang'), 'de-DE');
  } else {
    assert.equal(url.searchParams.get('lang'), 'en-US');
  }
  busiest = Math.max(busiest, ++inFlight);
  await new Promise(resolve => setImmediate(resolve));
  inFlight--;
  if (ticker === 'FAIL') return new Response('Error details', { status: 429 });
  if (ticker === 'BAD') return new Response('malformed provider response', { headers: { 'Content-Type': 'application/xml' } });
  if (ticker === 'WRONG') return yahooFeed('WRONG.OTHER', [yahooItem('The wrong exchange', 'wrong')]);
  return yahooFeed(ticker, feeds[ticker] ?? []);
}

await assert.rejects(loadDepotNews({ holdings: [], fetcher: yahooFetcher }), { status: 400 });
await assert.rejects(loadDepotNews({ holdings, language: 'fr', fetcher: yahooFetcher }), { status: 400 });
await assert.rejects(loadDepotNews({ holdings: [...holdings, ...holdings], fetcher: yahooFetcher }), { status: 400 });
await assert.rejects(loadDepotNews({ holdings: [{ ticker: '../invalid' }], fetcher: yahooFetcher }), { status: 400 });
await assert.rejects(loadDepotNews({ holdings: [{ ticker: 'GOOGL', isin: 'bad' }], fetcher: yahooFetcher }), { status: 400 });
assert.deepEqual(outbound, []);
const publicData = await loadDepotNews({ holdings: [...holdings, ...['FAIL', 'BAD', 'WRONG', 'EMPTY'].map(ticker => ({ ticker }))], now, fetcher: yahooFetcher });
assert.equal(busiest, 4);
assert.equal(outbound.length, 11);
assert.equal(publicData.fetchedAt, new Date(now).toISOString());
assert.equal(publicData.attempted, 11);
assert.equal(publicData.available, 8);
assert.deepEqual(publicData.unavailable, ['BAD', 'FAIL', 'WRONG']);
assert.deepEqual(publicData.withoutMatches, ['EMPTY']);
const titles = publicData.items.map(item => item.title);
assert.deepEqual(titles, [
  'Alphabet and Amazon invest in new infrastructure', 'Google reviews 2027 cloud spending',
  'Sector earnings roundup', 'New $GOOGL forecast', 'Alphabet unrelated image', 'Amazon releases updated package tracking',
  'Die Allianz-Aktie im Fokus', 'UBS hebt Zurich auf Buy', 'DBS expands Hong Kong wealth service',
  '東京海上ホールディングスが新サービスを発表', 'SAP reports software revenue'
]);
assert.deepEqual(publicData.items[0].tickers, ['GOOGL', 'AMZN']);
assert.deepEqual(publicData.items[0].isins, ['US02079K3059', 'US0231351067']);
assert.equal(publicData.items[1].source, 'Yahoo Finance');
assert.equal(publicData.items[1].sourceUrl, 'https://finance.yahoo.com/quote/GOOGL/news/');
assert.equal(publicData.items[1].publisher, 'example.com');
assert.equal(publicData.items[1].summary, 'The provider\'s supplied excerpt.');
assert.equal(publicData.items[1].image, 'https://s.yimg.com/news/photo.png');
assert.equal(publicData.items[1].providerLogo, logo);
assert.equal(publicData.items[4].image, '');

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
const company = [
  { source: 'ft', title: 'Amazon fixture headline', url: 'https://www.ft.com/content/some-headline', publishedAt: '2026-12-30T10:00:00Z', summary: 'Provider summary excluded' }
];
let calls = 0;
const companyFetcher = async (target, options) => {
  const request = new URL(target);
  assert.equal(request.origin, 'https://api.eulerpool.com');
  assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer ' + token);
  assert.equal(request.searchParams.has('token'), false);
  assert.ok(['/api/1/news/headlines/US0231351067', '/api/1/news/headlines/AMZN.US'].includes(request.pathname));
  assert.equal(request.searchParams.get('limit'), '16');
  assert.equal(request.searchParams.get('per_source'), '4');
  calls++;
  return Response.json(company);
};
try {
  const options = { token, now: berlinLate, fetcher: companyFetcher };
  await assert.rejects(loadNewsWatchlist(db, options), { status: 400 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: 'AMZN', token: null }), { status: 503 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: '../secrets' }), { status: 400 });
  assert.equal(calls, 0);
  const companyData = await loadNewsWatchlist(db, { ...options, identifier: ' us0231351067 ' });
  assert.deepEqual(companyData.items, [
    { title: 'Amazon fixture headline', url: 'https://www.ft.com/content/some-headline', source: 'Financial Times', publishedAt: '2026-12-30T10:00:00.000Z',
      category: 'Companies', tickers: [], isins: ['US0231351067'], topics: ['Companies'] }
  ]);
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: 'MSFT' }), error => error instanceof NewsWatchlistError && error.status === 429);
  const concurrent = await Promise.allSettled(Array.from({ length: 2 }, () => loadNewsWatchlist(db, { ...options,
    identifier: 'amzn.us', now: berlinTomorrow })));
  assert.equal(concurrent.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(concurrent.find(value => value.status === 'rejected').reason.status, 429);
  assert.deepEqual(concurrent.find(value => value.status === 'fulfilled').value.items[0].tickers, ['AMZN.US']);
  assert.equal(calls, 2);
  const future = day => Date.parse(`2027-01-0${day}T08:00:00Z`);
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: 'AMZN', now: future(1), fetcher: async () => Response.json({ items: [] }) }), { status: 502 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: 'AMZN', now: future(2), fetcher: async () => new Response('provider detail', { status: 403 }) }), { status: 503 });
  await assert.rejects(loadNewsWatchlist(db, { ...options, identifier: 'AMZN', now: future(3), fetcher: async () => Response.json([' '.repeat(192_001)]) }), { status: 502 });
  const empty = await loadNewsWatchlist(db, { ...options, identifier: 'AMZN', now: future(4), fetcher: async () => Response.json([]) });
  assert.deepEqual(empty.items, []);
  const claims = sqlite.prepare('SELECT * FROM news_watchlist_claims ORDER BY scope').all().map(row => Object.assign({}, row));
  assert.deepEqual(claims, [{ scope: 'company', day: '2027-01-04' }]);
} finally {
  sqlite.close();
}

console.log('Public depot and Eulerpool company news tests passed');
