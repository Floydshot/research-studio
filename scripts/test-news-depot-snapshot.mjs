import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleNewsDepotRefresh, NEWS_ISSUER_AUDIENCE, readNewsDepotArticle, readNewsDepotSnapshot, storeNewsDepotSnapshot } from '../server/news-depot-snapshot.mjs';

const now = Date.parse('2026-12-30T12:00:00.000Z');
const iso = offset => new Date(now + offset).toISOString();
const sqlite = new DatabaseSync(':memory:');
const query = (sql, params = []) => ({
  async run() { return { meta: sqlite.prepare(sql).run(...params) }; },
  async all() { return { results: sqlite.prepare(sql).all(...params) }; },
  bind(...bound) { return query(sql, bound); }
});
const db = {
  prepare: query,
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  }
};
const holdings = [
  { ticker: 'AAPL', name: 'Apple', isin: 'US0378331005' },
  { ticker: 'ALV.DE', name: 'Allianz', isin: 'DE0008404005' },
  { ticker: 'AMZN', name: 'Amazon', isin: 'US0231351067' },
  { ticker: '8766.T', name: 'Tokio Marine' },
  { ticker: 'D05.SI', name: 'DBS Group Holdings' }
];
const logo = 'https://s.yimg.com/finance/yahoo.png';
const article = (title, slug, offset = -3600_000) => ({
  title, url: 'https://example.org/' + slug + '?.tsrc=rss', publishedAt: iso(offset), providerLogo: logo,
  image: 'https://unrelated.example.net/marketing.png', personalIdentifier: 'Private data'
});
const feed = (ticker, language, items) => ({ ticker, language, items });
const summaryPrefix = Array(20).fill('word').join(' ');
const joint = { ...article('Apple and Amazon approve new works','joint'), summary: summaryPrefix + ' word' };
const payload = { generatedAt: iso(0), feeds: [
  feed('AAPL','en',[joint]), feed('AMZN','en',[joint]), feed('ALV.DE','de',[article('Allianz steigt in Frankfurt','allianz-de')]),
  feed('ALV.DE','en',[{ ...article('Allianz reports results','allianz-en',-7200_000), summary: '<b>HTML is omitted</b>' }]), feed('8766.T','en',[])
] };

try {
  await assert.rejects(readNewsDepotSnapshot(db, { holdings: [], now }), { status: 400 });
  assert.deepEqual(await readNewsDepotSnapshot(db, { holdings, now }), {
    fetchedAt: null, items: [], attempted: 5, available: 0, unavailable: ['8766.T','AAPL','ALV.DE','AMZN','D05.SI'], withoutMatches: []
  });
  assert.deepEqual(await storeNewsDepotSnapshot(db, payload, { now }), { received: 5, updated: 5 });
  const data = await readNewsDepotSnapshot(db, { holdings, now });
  assert.equal(data.fetchedAt, iso(0));
  assert.equal(data.available, 4);
  assert.deepEqual(data.withoutMatches, ['8766.T']);
  assert.deepEqual(data.unavailable, ['D05.SI']);
  const items = Object.fromEntries(data.items.map(item => [item.title,item]));
  assert.deepEqual(items[joint.title].tickers, ['AAPL','AMZN']);
  assert.deepEqual(items[joint.title].isins, ['US0378331005','US0231351067']);
  assert.equal(items[joint.title].publisher, 'example.org');
  assert.equal(items[joint.title].source, 'Yahoo Finance');
  assert.equal(items[joint.title].sourceUrl, 'https://finance.yahoo.com/quote/AAPL/news/');
  assert.equal(items[joint.title].providerLogo, logo);
  assert.equal(items[joint.title].image, '');
  assert.equal(items[joint.title].summary, summaryPrefix + '…');
  assert.deepEqual(await readNewsDepotArticle(db, 'https://example.org/joint', { now }), {
    title: joint.title, url: joint.url, publishedAt: joint.publishedAt,
    source: 'Yahoo Finance', publisher: 'example.org', category: 'Companies', summary: summaryPrefix + '…'
  });
  assert.equal(await readNewsDepotArticle(db, 'https://example.org/joint?variant=other', { now }), null);
  assert.equal(await readNewsDepotArticle(db, 'https://example.org/allianz-de', { now }), null);
  assert.equal(items['Allianz steigt in Frankfurt'].summary, undefined);
  assert.equal(items['Allianz reports results'].summary, undefined);
  assert.equal(items['Allianz steigt in Frankfurt'].url, payload.feeds[2].items[0].url);
  assert.ok(items['Allianz reports results']);
  const english = await readNewsDepotSnapshot(db, { holdings, language: 'en', now });
  assert.equal(english.items.some(item => item.title === 'Allianz steigt in Frankfurt'), false);
  assert.equal(english.items.some(item => item.title === 'Allianz reports results'), true);

  const rows = sqlite.prepare('SELECT ticker, language, expires_at, items FROM news_issuer_headlines').all();
  assert.equal(rows.every(row => row.expires_at === now + 240 * 60_000), true);
  assert.equal(rows.every(row => !/privateIdentifier|personalIdentifier|US0378331005/.test(row.items)), true);
  const repeated = { generatedAt: iso(-500), feeds: [feed('AAPL','en',[article('Older observation','old')])] };
  assert.deepEqual(await storeNewsDepotSnapshot(db, repeated, { now }), { received: 1, updated: 0 });
  assert.equal((await readNewsDepotSnapshot(db, { holdings, now })).items.some(item=>item.title === joint.title), true);
  const fresh = { generatedAt: iso(1500), feeds: [feed('ALV.DE','de',[article('Neuer Artikel','new')])] };
  assert.deepEqual(await storeNewsDepotSnapshot(db, fresh, { now: now + 1500, ttlMinutes: 45 }), { received: 1, updated: 1 });
  assert.equal((await readNewsDepotSnapshot(db, { holdings, now: now + 1500 })).items.some(item=>item.title === 'Neuer Artikel'), true);
  const englishFallback = await readNewsDepotSnapshot(db, { holdings, now: now + 46 * 60_000 });
  assert.equal(englishFallback.items.some(item=>item.title === 'Neuer Artikel'), false);
  assert.equal(englishFallback.items.some(item=>item.title === 'Allianz reports results'), true);
  assert.equal((await readNewsDepotSnapshot(db, { holdings, now: now + 240 * 60_000 })).available, 0);
  assert.equal(await readNewsDepotArticle(db, 'https://example.org/joint', { now: now + 240 * 60_000 }), null);
  assert.deepEqual(await storeNewsDepotSnapshot(db, { generatedAt: iso(241 * 60_000), feeds: [feed('AAPL','en',[])] }, { now: now + 241 * 60_000 }),
    { received: 1, updated: 1 });
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM news_issuer_headlines').get().count, 1);

  const invalidCases = [
    { ...payload, generatedAt: iso(2 * 60_000) }, { ...payload, generatedAt: iso(-90 * 60_000) },
    { ...payload, feeds: [payload.feeds[0], payload.feeds[0]] },
    { ...payload, feeds: [feed('WRONG?', 'en', [])] }, { ...payload, feeds: [feed('AAPL', 'de', [])] },
    { ...payload, feeds: [feed('AAPL','en',[{ ...joint, url: 'javascript:alert(1)' }])] },
    { ...payload, feeds: [feed('AAPL','en',[{ ...joint, url: 'https://a:b@example.org' }])] }
  ];
  for (const invalid of invalidCases) assert.equal(await storeNewsDepotSnapshot(db, invalid, { now }), null);

  const upload = 'https://test.example/api/projects/news-issuer-refresh';
  assert.equal((await handleNewsDepotRefresh(new Request(upload),{ DB: db })).status,405);
  const rejected = await handleNewsDepotRefresh(new Request(upload,{ method: 'POST',body:'{}' }),{ DB: db });
  assert.equal(rejected.status,401);
  assert.equal(rejected.headers.get('Cache-Control'),'private, no-store');

  const algorithm = { name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]) };
  const { publicKey, privateKey } = await crypto.subtle.generateKey(algorithm,true,['sign','verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk',publicKey),kid:'news-issuer-test' };
  const issuer = 'https://token.actions.githubusercontent.com';
  const runtimeNow = Date.now(), seconds = Math.floor(runtimeNow / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  async function signedUpload(changes, body = JSON.stringify({ generatedAt: new Date(runtimeNow).toISOString(), feeds: [feed('GOOGL','en',[])] }), contentType = 'application/json') {
    const header = encode({ alg:'RS256',kid:jwk.kid });
    const claims = encode({ iss:issuer,aud:NEWS_ISSUER_AUDIENCE,repository:'Floydshot/research-studio',repository_id:'1429576660',ref:'refs/heads/main',
      workflow_ref:'Floydshot/research-studio/.github/workflows/daily_update.yml@refs/heads/main',event_name:'push',run_id:'202',nbf:seconds-5,exp:seconds+60,...changes });
    const tokenBody = header + '.' + claims;
    const signature = Buffer.from(await crypto.subtle.sign(algorithm,privateKey,new TextEncoder().encode(tokenBody))).toString('base64url');
    return handleNewsDepotRefresh(new Request(upload,{ method:'POST',headers:{ Authorization:'Bearer ' + tokenBody + '.' + signature,'Content-Type':contentType },body }),{ DB:db });
  }
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      assert.equal(url,issuer+'/.well-known/jwks');
      return Response.json({keys:[jwk]});
    };
    for (const event_name of ['push','schedule','workflow_dispatch']) assert.equal((await signedUpload({event_name})).status,200);
    for (const change of [{event_name:'pull_request'},{ref:'refs/heads/feature'},{aud:'research-studio-news-market'},
      {repository_id:'0'},{workflow_ref:'Floydshot/research-studio/.github/workflows/other.yml@refs/heads/main'}]) {
      assert.equal((await signedUpload(change)).status,401);
    }
    assert.equal((await signedUpload({},'{','text/plain')).status,415);
    assert.equal((await signedUpload({},'{')).status,400);
    assert.equal((await signedUpload({},'x'.repeat(400_001))).status,413);
  } finally { globalThis.fetch = originalFetch; }
} finally { sqlite.close(); }

console.log('Public issuer snapshot retention, private depot lookup and signed workflow gate tests passed');
