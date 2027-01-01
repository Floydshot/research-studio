import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleNewsMarketRefresh, readNewsMarketBoard, storeNewsMarketBoard } from '../server/news-market-board.mjs';

const now = Date.parse('2026-12-30T12:00:00.000Z');
const sqlite = new DatabaseSync(':memory:');
const query = (sql, params = []) => ({
  async run() { return {meta:sqlite.prepare(sql).run(...params)}; },
  async all() { return {results:sqlite.prepare(sql).all(...params)}; },
  bind(...bound) { return query(sql,bound); }
});
const db = {
  prepare:query,
  async batch(statements) { return Promise.all(statements.map(statement => statement.run())); }
};
const iso = offset => new Date(now + offset).toISOString();
const quote = (symbol, ticker, value, previous, asOf=iso(-1000)) => ({symbol,ticker,value,previous,asOf,currency:'USD'});
const rows = [
  quote('sp500','^GSPC',7375,7422), quote('nasdaq','^IXIC',24500,24390), quote('vix','^VIX',15.11,14.22),
  quote('tnx_10y','^TNX',5.04,5.03), quote('eurusd','EURUSD=X',1.056,.993), quote('GOLD','GC=F',3564,3552),
  quote('BRENT','BZ=F',83,82), quote('BTC','BTC-USD',49000,48800),
  { ...quote('dax','^GDAXI',25200,25040), currency:'EUR' }
];

try {
  assert.deepEqual(await readNewsMarketBoard(db,{now}),{
    section:'market-public',fetchedAt:null,items:[],unavailable:rows.map(row=>row.symbol)
  });
  assert.deepEqual(await storeNewsMarketBoard(db,{generatedAt:iso(0),items:rows},{now}),{received:9,updated:9});
  const first = await readNewsMarketBoard(db,{now});
  assert.equal(first.fetchedAt,iso(0));
  assert.deepEqual(first.unavailable,[]);
  assert.deepEqual(first.items.map(row=>[row.symbol,row.unit,row.value]),[
    ['sp500','points',7375],['nasdaq','points',24500],['vix','points',15.11],['tnx_10y','percent',5.04],
    ['eurusd','USD/EUR',1.056],['GOLD','USD/oz',3564],['BRENT','USD/bbl',83],['BTC','USD/BTC',49000],
    ['dax','points',25200]
  ]);
  assert.equal(first.items.find(row=>row.symbol==='BTC').priceKind,'Spotpreis');
  assert.equal(first.items.find(row=>row.symbol==='GOLD').priceKind,'COMEX-Gold-Future');
  assert.equal(first.items.find(row=>row.symbol==='dax').currency,'EUR');
  assert.equal(first.items.every(row=>row.source === 'Yahoo Finance' && row.date === '2026-12-30'),true);

  const invalidCases = [
    {generatedAt:iso(-2*60*60*1000),items:rows},
    {generatedAt:iso(60*60*1000),items:rows},
    {generatedAt:iso(0),items:[rows[0],rows[0]]},
    {generatedAt:iso(0),items:[{...rows[0],ticker:'SPY'}]},
    {generatedAt:iso(0),items:[{...rows[0],currency:'EUR'}]},
    {generatedAt:iso(0),items:[{...rows.at(-1),currency:'USD'}]},
    {generatedAt:iso(0),items:[{...rows.at(-1),ticker:'DAXEX.DE'}]},
    {generatedAt:iso(0),items:[{...rows[0],asOf:iso(24*60*60*1000)}]},
  ];
  for (const payload of invalidCases) assert.equal(await storeNewsMarketBoard(db,payload,{now}),null);
  assert.deepEqual(await readNewsMarketBoard(db,{now}),first);

  const olderQuote = { ...rows[0], asOf:iso(-10000),value:5 };
  const newestBitcoin = { ...rows[7], asOf:iso(1000),value:49500 };
  const newer = { generatedAt:iso(1500), items:[olderQuote,newestBitcoin] };
  assert.deepEqual(await storeNewsMarketBoard(db,newer,{now:now+1500}),{received:2,updated:1});
  const retained = await readNewsMarketBoard(db,{now:now+1500});
  assert.equal(retained.items.find(row=>row.symbol==='sp500').value,7375);
  assert.equal(retained.items.find(row=>row.symbol==='BTC').value,49500);
  assert.deepEqual(retained.unavailable,[]);
  assert.equal(retained.fetchedAt,iso(1500));
  assert.deepEqual(await storeNewsMarketBoard(db,{generatedAt:iso(1000),items:[{...newestBitcoin,value:4}]},{now:now+1500}),
    {received:1,updated:0});
  const upload = 'https://test.example/api/projects/news-market-refresh';
  assert.equal((await handleNewsMarketRefresh(new Request(upload),{DB:db})).status,405);
  const rejected = await handleNewsMarketRefresh(new Request(upload,{method:'POST',body:'{}'}),{DB:db});
  assert.equal(rejected.status,401);
  assert.equal(rejected.headers.get('Cache-Control'),'private, no-store');

  const algorithm = {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])};
  const { publicKey, privateKey } = await crypto.subtle.generateKey(algorithm,true,['sign','verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk',publicKey),kid:'news-market-test' };
  const issuer = 'https://token.actions.githubusercontent.com';
  const runtimeNow = Date.now(), seconds = Math.floor(runtimeNow/1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = async changes => {
    const header = encode({alg:'RS256',kid:jwk.kid});
    const claims = encode({iss:issuer,aud:'research-studio-news-market',repository:'Floydshot/research-studio',
      repository_id:'1429576660',ref:'refs/heads/main',workflow_ref:'Floydshot/research-studio/.github/workflows/daily_update.yml@refs/heads/main',
      event_name:'push',run_id:'202',nbf:seconds-5,exp:seconds+60,...changes});
    const body = header+'.'+claims;
    return body+'.'+Buffer.from(await crypto.subtle.sign(algorithm,privateKey,new TextEncoder().encode(body))).toString('base64url');
  };
  const signedUpload = async changes => handleNewsMarketRefresh(new Request(upload,{
    method:'POST', headers:{Authorization:'Bearer '+await token(changes),'Content-Type':'application/json'},
    body:JSON.stringify({generatedAt:new Date(runtimeNow).toISOString(),items:[{
      ...rows[0],asOf:new Date(runtimeNow-1000).toISOString()
    }]})
  }),{DB:db});
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      assert.equal(url,issuer+'/.well-known/jwks');
      return Response.json({keys:[jwk]});
    };
    for (const event_name of ['push','schedule','workflow_dispatch']) {
      assert.equal((await signedUpload({event_name})).status,200);
    }
    for (const changes of [{event_name:'pull_request'},{ref:'refs/heads/feature'},
      {aud:'research-studio-stock-requests'},{repository_id:'0'},
      {workflow_ref:'Floydshot/research-studio/.github/workflows/other.yml@refs/heads/main'}]) {
      assert.equal((await signedUpload(changes)).status,401);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
} finally {
  sqlite.close();
}
console.log('PASS private News market board, exact DAX identity, durable observations, stale-write rejection and upload gate');
