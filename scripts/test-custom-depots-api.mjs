import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, webcrypto } from 'node:crypto';
import { handleProjectApi, sanitizeProjectSettings, verifyPassword, hashProjectPassword } from '../server/project-api.mjs';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
let checks = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const reject = (value, message) => { assert.throws(() => sanitizeProjectSettings(value), error => error.status === 400, message); checks++; };
const depotId = number => 'depot-' + number.toString(16).padStart(8, '0') + '-1234-4567-89ab-0123456789ab';
const custom = (number = 1, overrides = {}) => ({
  id: depotId(number), name: 'Depot ' + number, dividends: true,
  settings: { schemaVersion: 2, includeInOverview: false, initial: 12000, years: 15,
    allocationMode: 'shares', shares: { MSFT: 12.5 }, extraTickers: ['MSFT'],
    weights: { MSFT: 100 }, returnOverrides: { MSFT: 11 }, removed: {}, excluded: {} },
  ...overrides
});

const original = {
  tech: { schemaVersion: 2, allocationMode: 'shares', shares: { MSFT: 21, AAPL: 7 },
    weights: { MSFT: 60, AAPL: 40 }, removed: { TSM: false },
    returnOverrides: { MSFT: 8 }, includeInOverview: false, years: 15 },
  value: { schemaVersion: 2, initial: 19000, monthly: 250, years: 15,
    includeInOverview: true, removed: {}, returnOverrides: {} },
  overview: { years: 15 }, customDepots: [custom()]
};

const clean = sanitizeProjectSettings(original);
const separateProjection = { mode: 'separate', priceGrowthPct: 3.5, dividendGrowthPct: null };
const totalProjection = { ...separateProjection, mode: 'total' };
const growthScenario = {
  total: { source: '5y', manualRatePct: null },
  separate: { source: 'manual', manualRatePct: 4.25 }
};
eq(clean, original, 'complete private scenario round-trips unchanged');
eq(sanitizeProjectSettings({ value: { dividendProjection: separateProjection } }).value.dividendProjection, separateProjection);
eq(sanitizeProjectSettings({ customDepots: [custom(1, { settings: { dividendProjection: totalProjection } })] })
  .customDepots[0].settings.dividendProjection, totalProjection, 'switching modes retains scenario inputs');
for (const dividendProjection of [null, [], {}, { ...separateProjection, mode: 'automatic' },
  { ...separateProjection, priceGrowthPct: -100 }, { ...separateProjection, dividendGrowthPct: 1001 },
  { ...separateProjection, dividendGrowthPct: '4' }, { ...separateProjection, unexpected: true }]) {
  reject({ value: { dividendProjection } }, 'range/shape validation on dividend scenarios');
}
eq(sanitizeProjectSettings({ value: { dividendGrowthScenario: growthScenario } }).value.dividendGrowthScenario, growthScenario);
eq(sanitizeProjectSettings({ customDepots: [custom(1, { settings: { dividendGrowthScenario: { total: growthScenario.total } } })] })
  .customDepots[0].settings.dividendGrowthScenario, { total: growthScenario.total }, 'one-mode configuration is supported');
for (const dividendGrowthScenario of [null, [], { other: growthScenario.total }, { total: null },
  { separate: { source: '5y' } }, { total: { ...growthScenario.total, source: '3y' } },
  { total: { ...growthScenario.total, manualRatePct: -101 } }, { total: { ...growthScenario.total, manualRatePct: 1001 } },
  { total: { ...growthScenario.total, unexpected: true } }]) {
  reject({ value: { dividendGrowthScenario } }, 'range/shape validation on dividend-growth scenarios');
}
for (const dividendGrowthPct of [-100, 0, 4.25, 1000, null]) {
  eq(sanitizeProjectSettings({ value: { dividendGrowthPct } }).value.dividendGrowthPct, dividendGrowthPct);
}
for (const dividendGrowthPct of [-101, 1001, '5', true, Infinity]) {
  reject({ value: { dividendGrowthPct } }, 'annual dividend increase must be numeric or explicitly null');
}
eq(Object.hasOwn(clean.value, 'dividendGrowthPct'), false, 'legacy scenarios retain an absent dividend increase');
for (const dividendCalculation of ['finanzfluss', 'per-share']) {
  eq(sanitizeProjectSettings({ value: { dividendCalculation } }).value.dividendCalculation, dividendCalculation);
  eq(sanitizeProjectSettings({ customDepots: [custom(1, { settings: { dividendCalculation } })] })
    .customDepots[0].settings.dividendCalculation, dividendCalculation);
}
for (const dividendCalculation of [null, true, 1, [], {}, '', 'Finanzfluss', 'total']) {
  reject({ value: { dividendCalculation } }, 'dividend calculation must match a supported mode');
}
reject({ customDepots: [custom(1, { settings: { dividendCalculation: 'total' } })] });
eq(Object.hasOwn(clean.value, 'dividendCalculation'), false, 'legacy scenarios retain an absent calculation mode');
for (const dividendReturnBasis of ['price', 'total']) {
  eq(sanitizeProjectSettings({ value: { dividendReturnBasis } }).value.dividendReturnBasis, dividendReturnBasis);
  eq(sanitizeProjectSettings({ customDepots: [custom(1, { settings: { dividendReturnBasis } })] })
    .customDepots[0].settings.dividendReturnBasis, dividendReturnBasis);
}
for (const dividendReturnBasis of [null, true, 1, [], {}, '', 'Price', 'per-share']) {
  reject({ value: { dividendReturnBasis } }, 'dividend return basis must match a supported mode');
}
reject({ customDepots: [custom(1, { settings: { dividendReturnBasis: 'per-share' } })] });
eq(Object.hasOwn(clean.value, 'dividendReturnBasis'), false, 'legacy scenarios retain an absent dividend return basis');
eq(sanitizeProjectSettings({}).tech.includeInOverview, true, 'old Tech defaults to Overview');
eq(sanitizeProjectSettings({}).value.includeInOverview, true, 'old Value defaults to Overview');
eq(sanitizeProjectSettings({ customDepots: [custom(2, { settings: {} })] }).customDepots[0].settings.includeInOverview, true);
eq(sanitizeProjectSettings({ customDepots: [custom(2, { name: '  Mein   Dividenden-Depot  ' })] }).customDepots[0].name, 'Mein Dividenden-Depot');
eq(sanitizeProjectSettings({ customDepots: [custom(2, { name: '🏛️'.repeat(20) })] }).customDepots.length, 1, 'bounded Unicode names supported');
eq(sanitizeProjectSettings({ customDepots: [custom(2, { dividends: false })] }).customDepots[0].dividends, false, 'Growth type remains explicit');
eq(sanitizeProjectSettings({ depotMeta: { tech: { name: 'HP state', retirement: true } } }).depotMeta.tech,
  { name: 'HP state', retirement: true }, 'built-in retirement metadata preserves the flag');
for (const retirement of [null, false, 1, 'true']) {
  reject({ customDepots: [custom(1, { retirement })] }, 'custom retirement marker accepts only literal true or absence');
  reject({ depotMeta: { tech: { retirement } } }, 'built-in retirement marker accepts only literal true or absence');
}
eq(sanitizeProjectSettings({ customDepots: Array.from({ length: 20 }, (_, i) => custom(i + 1)) }).customDepots.length, 20);

for (const invalid of [null, {}, 'depot-one', 'tech', 'value', '__proto__', depotId(1).toUpperCase(), depotId(1) + '/state']) {
  reject({ customDepots: [custom(1, { id: invalid })] }, 'reject unsafe/ambiguous depot IDs');
}
for (const name of ['', '  ', 'x'.repeat(49), '<script>', 'test\nname', 'test\u200bname', 'Overview', 'OVERVIEW', 'Ｔｅｃｈ Ｓｔｏｎｋｓ', 'Value Stonks', 'A24']) {
  reject({ customDepots: [custom(1, { name })] }, 'reject invalid/reserved name');
}
for (const dividends of [undefined, null, 0, 1, 'true']) reject({ customDepots: [custom(1, { dividends })] });
for (const includeInOverview of [null, 0, 1, 'false']) {
  reject({ tech: { includeInOverview } });
  reject({ customDepots: [custom(1, { settings: { includeInOverview } })] });
}
reject({ customDepots: [custom(1), custom(1, { name: 'Different name' })] }, 'duplicate ID');
reject({ customDepots: [custom(1), custom(2, { name: 'DEPOT 1' })] }, 'case-insensitive duplicate name');
reject({ customDepots: Array.from({ length: 21 }, (_, i) => custom(i + 1)) });
reject({ customDepots: [custom(1, { settings: null })] });
reject({ customDepots: [custom(1, { settings: { shares: { MSFT: -1 } } })] });
reject({ customDepots: [custom(1, { settings: { weights: { MSFT: 101 } } })] });
reject({ customDepots: [custom(1, { settings: { returnOverrides: { MSFT: Infinity } } })] });
reject({ customDepots: [custom(1, { settings: { extraTickers: ['<script>'] } })] });
reject({ customDepots: [custom(1, { owner: 'ts' })] }, 'depot cannot inject another project owner');
reject(JSON.parse('{"customDepots":[{"id":"' + depotId(1) + '","name":"Safe","dividends":true,"settings":{"__proto__":{"admin":true}}}]}'));
reject(JSON.parse('{"customDepots":[{"id":"' + depotId(1) + '","name":"Safe","dividends":true,"settings":{"shares":{"constructor":12}}}]}'));
eq({}.admin, undefined, 'no prototype pollution');

eq(Object.prototype.hasOwnProperty.call(sanitizeProjectSettings(original), 'depotMeta'), false, 'old settings gain no depotMeta property');
eq(sanitizeProjectSettings({ depotMeta: {} }).depotMeta, {}, 'explicit empty metadata resets built-ins');
eq(sanitizeProjectSettings({ depotMeta: { tech: { name: 'Tech Stonks', deleted: false }, value: { name: 'Value Stonks' } } }).depotMeta,
  { tech: { name: 'Tech Stonks', deleted: false }, value: { name: 'Value Stonks' } }, 'own canonical built-in labels remain valid');
eq(sanitizeProjectSettings({ depotMeta: { tech: { name: '  Mein   Wachstum  ' }, value: { deleted: true } } }).depotMeta,
  { tech: { name: 'Mein Wachstum' }, value: { deleted: true } }, 'metadata names are normalized and deleted is boolean');
eq(sanitizeProjectSettings({ depotMeta: { tech: { name: 'Wachstum' } }, customDepots: [custom(1, { name: 'Tech Stonks' })] }).customDepots[0].name,
  'Tech Stonks', 'a former built-in label is free only after its effective name changes');
eq(Object.prototype.hasOwnProperty.call(sanitizeProjectSettings({ customDepots: [custom(1, { name: 'Tech Stonks' })] },
  { depotMeta: { tech: { name: 'Wachstum' } } }), 'depotMeta'), false, 'preserved metadata guides validation without being emitted');
for (const depotMeta of [null, [], 'invalid', { classic: {} }, { open: {} }, { [depotId(1)]: {} },
  { tech: [] }, { tech: null }, { tech: { dividends: true } }, { tech: { deleted: 1 } },
  { value: { deleted: 'true' } }, { value: { deleted: null } },
  { tech: { name: '' } }, { value: { name: 'x'.repeat(49) } }, { tech: { name: '<b>Growth</b>' } },
  { tech: { name: 'Hidden\u200btext' } }, { value: { name: 'line\nbreak' } },
  { tech: { name: 'Overview' } }, { value: { name: 'Ａ２４' } },
  { tech: { name: 'VALUE STONKS' } }, { tech: { name: 'same' }, value: { name: 'SAME' } }]) {
  reject({ depotMeta }, 'metadata has only valid unique built-in labels and deletion flags');
}
reject({ depotMeta: { tech: { name: 'Hidden Growth', deleted: true } }, customDepots: [custom(1, { name: 'hidden growth' })] }, 'deleted built-ins retain name ownership');
assert.throws(() => sanitizeProjectSettings({ depotMeta: { tech: { name: 'Income' } } }, { customDepotNames: ['INCOME'] }), error => error.status === 400); checks++;
reject(JSON.parse('{"depotMeta":{"__proto__":{"name":"Injected"}}}'));
reject(JSON.parse('{"depotMeta":{"tech":{"constructor":"Injected"}}}'));

const depotTrees = { tech: 'giant-sequoia', value: 'african-baobab', [depotId(1)]: 'cedar-of-lebanon' };
eq(Object.hasOwn(sanitizeProjectSettings(original), 'depotTrees'), false, 'legacy callers can omit tree assignments');
eq(sanitizeProjectSettings({ depotTrees }).depotTrees, depotTrees);
eq(sanitizeProjectSettings({ depotTrees: {} }).depotTrees, {}, 'an empty tree map is an explicit reset');
const maxDepotTrees = Object.fromEntries([
  ['tech', 'giant-sequoia'], ['value', 'african-baobab'],
  ...Array.from({ length: 20 }, (_, i) => [depotId(i + 1), i % 2 ? 'scots-pine' : 'montezuma-cypress'])
]);
eq(sanitizeProjectSettings({ depotTrees: maxDepotTrees }).depotTrees, maxDepotTrees);
for (const invalid of [
  null, [], 'invalid', { overview: 'scots-pine' }, { 'Depot 1': 'scots-pine' },
  { 'depot-not-a-uuid': 'scots-pine' }, { tech: 'constructor' }, { tech: 'retired-tree' },
  { value: null }, { value: ['scots-pine'] }, { ...maxDepotTrees, [depotId(21)]: 'scots-pine' },
  JSON.parse('{"__proto__":"scots-pine"}')
]) reject({ depotTrees: invalid }, 'tree assignments accept only bounded depot IDs and catalog values');

class LocalD1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this, sql, []); }
  async batch(statements) {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try { const result = statements.map(statement => statement.execute()); this.sqlite.exec('COMMIT'); return result; }
    catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  close() { this.sqlite.close(); }
}
class Statement {
  constructor(db, sql, parameters) { Object.assign(this, { db, sql, parameters }); }
  bind(...parameters) { return new Statement(this.db, this.sql, parameters); }
  execute() {
    const results=this.db.sqlite.prepare(this.sql).all(...this.parameters).map(row=>({...row}));
    const {changes}=this.db.sqlite.prepare('SELECT changes() AS changes').get();
    return {success:true,results,meta:{changes}};
  }
  async all() { return this.execute(); }
  async first(column) { const row = this.execute().results[0] || null; return column && row ? row[column] : row; }
  async run() { return this.execute(); }
}
async function hash(password) {
  const salt = randomBytes(16), key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const value = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return 'pbkdf2-sha256$100000$' + salt.toString('hex') + '$' + Buffer.from(value).toString('hex');
}
const db = new LocalD1(), origin = 'https://depot-tests.example';
const env = { DB: db, FLOYD_PASSWORD_HASH: await hash('local-test-only-floyd'), TS_PASSWORD_HASH: await hash('local-test-only-ts'),
  SESSION_SECRET: randomBytes(32).toString('hex'),
  PASSWORD_VERIFIER: { idFromName: name => name, get: () => ({ verify: verifyPassword, hash: hashProjectPassword }) } };
async function call(project, action, method = 'GET', body, headers = {}) {
  return handleProjectApi(new Request(`${origin}/api/projects/${project ? project + "/" : ""}${action}`, { method,
    headers: { ...(method !== 'GET' ? { Origin: origin, 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) }), env, undefined, new Set(['US30303M1027']));
}
const cookie = response => response.headers.get('set-cookie').split(';')[0];
const save = (project, token, revision, settings) => call(project, 'state', 'PUT', { settings }, { Cookie: token, 'If-Match': String(revision) });

try {
  const floydLogin = await call('', 'login', 'POST', { username: 'Floyd', password: 'local-test-only-floyd' });
  const tsLogin = await call('ts', 'login', 'POST', { username: 'TS', password: 'local-test-only-ts' });
  eq(floydLogin.status, 200); eq(tsLogin.status, 200);
  const floydCookie = cookie(floydLogin), tsCookie = cookie(tsLogin);
  const researchPath = 'deep-research/US30303M1027';
  const researchHeaders = { Cookie: floydCookie };
  const tsHeaders = { Cookie: tsCookie };
  eq((await call('open', 'session')).status, 401, 'direct demo access needs a session');
  eq((await call('', 'login', 'POST', { username: 'Budenheim', password: '0001' })).status, 401);
  eq((await call('floyd', 'login', 'POST', { username: 'Budenheim', password: '0000' })).status, 401);
  const demoLogin = await call('', 'login', 'POST', { username: 'Budenheim', password: '0000' });
  eq(demoLogin.status, 200);
  const demoCookie = cookie(demoLogin);
  const demoSession = await demoLogin.json();
  eq(demoSession.project, 'open');
  assert.match(demoLogin.headers.get('set-cookie'), /^__Secure-research-open=[a-f0-9]{64}; Path=\/api\/projects\/open; HttpOnly; Secure; SameSite=Strict$/); checks++;
  const demoHeaders = { Cookie: demoCookie };
  const upstreamFetch = globalThis.fetch;
  const upstreamCalls = [];
  try {
    globalThis.fetch = async (url, options) => {
      upstreamCalls.push({url,options});
      return Response.json({rating:{stars:4,date:'2026-12-21',uncertainty:'medium'}},{
        headers:{'X-RateLimit-Remaining':'999','X-RateLimit-Remaining-Day':'99'}
      });
    };
    eq((await call('floyd',researchPath)).status,401,'private rating metadata requires a session');
    eq((await call('floyd',researchPath,'POST',undefined,tsHeaders)).status,401,'TS cannot use the Floyd route');
    eq((await call('ts',researchPath,'GET',undefined,researchHeaders)).status,401,'Floyd cannot use the TS route');
    eq((await call('ts',researchPath,'GET',undefined,tsHeaders)).status,200,'TS can read the rating through its own session');
    eq((await call('ts',researchPath + '/valuation','GET',undefined,tsHeaders)).status,200,'TS can read the valuation through its own session');
    eq((await call('open',researchPath)).status,401,'the demo research endpoint requires a demo session');
    eq((await call('open',researchPath,'GET',undefined,tsHeaders)).status,401);
    eq((await call('ts',researchPath,'GET',undefined,demoHeaders)).status,401);
    eq((await call('open',researchPath,'GET',undefined,demoHeaders)).status,200);
    eq((await call('open',researchPath + '/valuation','GET',undefined,demoHeaders)).status,200);
    eq((await call('open',researchPath,'POST',undefined,{...demoHeaders,Origin:'https://other.example'})).status,403);
    eq((await call('ts',researchPath,'POST',undefined,{...tsHeaders,Origin:'https://other.example'})).status,403);
    eq((await call('floyd',researchPath,'POST',undefined,{...researchHeaders,'Sec-Fetch-Site':'cross-site'})).status,403);
    eq((await call('floyd',researchPath,'PUT',undefined,researchHeaders)).status,405);
    eq((await call('floyd','deep-research/US30303M1028','POST',undefined,researchHeaders)).status,400);
    eq((await call('floyd','deep-research/US11135F1012','POST',undefined,researchHeaders)).status,404);
    const metadata = await call('floyd',researchPath,'GET',undefined,researchHeaders);
    eq(metadata.headers.get('Cache-Control'),'private, no-store');
    eq((await metadata.json()).dailyAvailable,true);
    const unconfigured = await call('floyd',researchPath,'POST',undefined,researchHeaders);
    eq((await unconfigured.json()).status,'not-configured');
    eq(upstreamCalls.length,0,'GET and missing-key requests never reach Eulerpool');
    env.EULERPOOL_API_KEY = 'test-key-not-for-production';
    const research = await (await call('open',researchPath,'POST',undefined,demoHeaders)).json();
    eq(research.status,'ready');
    eq(research.rating,{stars:4,uncertainty:'medium',date:'2026-12-21'});
    eq(research.quota,{remaining:999,remainingToday:99});
    eq(research.dailyAvailable,false);
    eq(upstreamCalls.length,1);
    eq(upstreamCalls[0].url,'https://api.eulerpool.com/api/1/desk/rating/US30303M1027');
    eq(upstreamCalls[0].options.headers.Authorization,'Bearer test-key-not-for-production');
    for (const [project, headers] of [['floyd',researchHeaders], ['ts',tsHeaders]]) {
      const second = await (await call(project,'deep-research/US5949181045','POST',undefined,headers)).json();
      eq(second.status,'daily-limit','the demo shares the same one-request daily budget');
    }
    const stored = await (await call('floyd',researchPath,'GET',undefined,researchHeaders)).json();
    eq([stored.rating,stored.refreshedAt,stored.quota],[null,research.refreshedAt,research.quota],
      'Free metadata persists without retaining a vendor snapshot');
    eq(upstreamCalls.length,1,'an old GET or switching to another pilot stock cannot consume another call');
  } finally {
    globalThis.fetch = upstreamFetch;
    delete env.EULERPOOL_API_KEY;
  }
  const activeDemo = await (await call('open', 'session', 'GET', undefined, demoHeaders)).json();
  eq(activeDemo.authenticated, true);
  eq(activeDemo.expiresAt, demoSession.expiresAt);
  for (const project of ['floyd', 'ts']) {
    for (const route of ['session', 'state', 'account', 'purchases']) {
      eq((await call(project, route, 'GET', undefined, demoHeaders)).status, 401);
    }
  }
  eq((await call('open', 'account', 'GET', undefined, demoHeaders)).status, 404);
  eq((await call('open', 'logout', 'POST', {}, { ...demoHeaders, Origin: 'https://other.example' })).status, 403);
  eq((await call('open', 'logout', 'POST', {}, demoHeaders)).status, 200);
  eq((await call('open', 'session', 'GET', undefined, demoHeaders)).status, 401, 'logout revokes the demo token');
  eq((await call('open', researchPath, 'GET', undefined, demoHeaders)).status, 401, 'logout revokes access to demo Research');
  eq((await call('floyd', 'session', 'GET', undefined, { Cookie: floydCookie })).status, 200, 'demo logout leaves member sessions alone');
  const floydInitial = await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json();
  const tsInitial = await (await call('ts', 'state', 'GET', undefined, { Cookie: tsCookie })).json();
  let response = await save('floyd', floydCookie, floydInitial.revision, original);
  eq(response.status, 200);
  let state = await response.json();
  eq(state.settings, original, 'API does not lose holdings/maps when adding custom depot');
  eq(state.settings.customDepots[0].settings.includeInOverview, false, 'custom disabled flag preserved');
  const reread = await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json();
  eq(reread, state, 'separate device read returns complete custom depots');
  response = await save('floyd', floydCookie, state.revision, { ...state.settings, depotTrees });
  eq(response.status, 200);
  state = await response.json();
  eq(state.settings.depotTrees, depotTrees);
  const purchasePath='purchases/MSFT?depot='+depotId(1);
  const purchaseHeaders={Cookie:floydCookie,'If-Match':'0'};
  const buy=await call('floyd',purchasePath,'PUT',{buys:'50;10;500;2026-12-17',ratings:{},depotRevision:state.revision},purchaseHeaders);
  eq(buy.status,200,'a purchase and its shares are saved together');
  const receipt=await buy.json();
  eq(receipt.state.settings.customDepots[0].settings.shares.MSFT,22.5);
  eq(receipt.state.settings.tech.shares.MSFT,21,'the same ticker in a different depot is untouched');
  eq(receipt.state.settings.depotTrees, depotTrees, 'recording a purchase preserves tree assignments');
  eq(await (await call('floyd','state','GET',undefined,{Cookie:floydCookie})).json(),receipt.state);
  eq((await call('floyd',purchasePath,'PUT',{buys:'50;10;500;2026-12-17',ratings:{},depotRevision:state.revision},purchaseHeaders)).status,409);
  eq(await (await call('floyd','purchases','GET',undefined,{Cookie:floydCookie})).json(),{histories:{}},'legacy Tech history remains separate');
  eq(Object.keys((await (await call('floyd','purchases?depot='+depotId(1),'GET',undefined,{Cookie:floydCookie})).json()).histories),['MSFT']);
  eq((await call('ts',purchasePath,'PUT',{buys:'50;10;500;2026-12-17',ratings:{},depotRevision:0},purchaseHeaders)).status,401);
  const firstBuy='50;10;500;2026-12-17';
  const historicalBuy='30,1234;5;150,62;2020-05-04;historical';
  const transfer=';7,5;;2003-12-31;transfer';
  const detailedBuys=[firstBuy,historicalBuy,transfer].join('\n');
  const historyHeaders={Cookie:floydCookie,'If-Match':'1'};
  const historyImport={buys:detailedBuys,ratings:{},historyOnly:true};
  eq((await call('floyd',purchasePath,'PUT',{...historyImport,depotRevision:receipt.state.revision},historyHeaders)).status,400,'the two import modes are exclusive');
  eq((await call('floyd',purchasePath,'PUT',{buys:detailedBuys,ratings:{},depotRevision:receipt.state.revision},historyHeaders)).status,400,'historical lots cannot change current holdings');
  eq((await call('floyd',purchasePath,'PUT',{...historyImport,buys:detailedBuys+'\n;11;;2003-12-31;transfer'},historyHeaders)).status,400,'historical lots cannot exceed current holdings');
  eq((await call('floyd','purchases/AAPL?depot='+depotId(1),'PUT',{...historyImport,buys:transfer},purchaseHeaders)).status,400,'history import requires an existing position in the selected depot');
  eq((await call('floyd',purchasePath,'PUT',{...historyImport,buys:[firstBuy,historicalBuy,'15;1;15;2022-01-03'].join('\n')},historyHeaders)).status,400,'ordinary purchases cannot be added through historical import');
  const imported=await call('floyd',purchasePath,'PUT',historyImport,historyHeaders);
  eq(imported.status,200,'history-only import saves a purchase and an unknown-basis transfer');
  eq(await imported.json(),{revision:2,buys:detailedBuys,ratings:{}},'the import preserves original source values and returns no state update');
  eq(await (await call('floyd','state','GET',undefined,{Cookie:floydCookie})).json(),receipt.state,'the import leaves the entire project state and revision unchanged');
  eq((await call('floyd',purchasePath,'PUT',historyImport,historyHeaders)).status,409,'history imports honor history revisions');
  const ratingHeaders={Cookie:floydCookie,'If-Match':'2'};
  const firstBuyRating={key:'perfect',comment:'Existing purchase'};
  const rated=await call('floyd',purchasePath,'PUT',{buys:detailedBuys,ratings:{'["2026-12-17",50,10,500]#1':firstBuyRating}},ratingHeaders);
  eq(rated.status,200,'existing purchases remain rateable');
  eq((await rated.json()).ratings,{'["2026-12-17",50,10,500]#1':firstBuyRating});
  const nextPurchaseHeaders={Cookie:floydCookie,'If-Match':'3'};
  eq((await call('floyd',purchasePath,'PUT',{buys:firstBuy,ratings:{}},nextPurchaseHeaders)).status,400,'rating saves cannot lose historical lots');
  const nextPurchase=await call('floyd',purchasePath,'PUT',{
    buys:detailedBuys+'\n60;1;60;2026-12-18',ratings:{'["2026-12-17",50,10,500]#1':firstBuyRating},depotRevision:receipt.state.revision
  },nextPurchaseHeaders);
  eq(nextPurchase.status,200,'regular purchases remain available after a historical import');
  const nextReceipt=await nextPurchase.json();
  eq(nextReceipt.state.settings.customDepots[0].settings.shares.MSFT,23.5,'an ordinary purchase adds only the new shares');

  const transferPath='purchases/AAPL?depot=tech';
  const putTransferHistory=(revision,body)=>call('floyd',transferPath,'PUT',body,{Cookie:floydCookie,'If-Match':String(revision)});
  const genuine='40,00;2;80,00;2020-05-04;historical';
  const unpriced=';2;;2003-12-31;transfer';
  const priced='10,00;3;30,00;2016-02-24;transfer';
  const partial=[genuine,unpriced].join('\n');
  const raw=[genuine,unpriced,priced].join('\n');
  eq((await putTransferHistory(0,{buys:partial,ratings:{},historyOnly:true})).status,200);
  const firstReplacement={id:2,date:'2022-01-03',amount:150};
  eq((await putTransferHistory(1,{buys:partial,ratings:{},transferPurchases:[firstReplacement]})).status,400,
    'transfer conversions require the imported share count to match the actual holding');
  eq((await putTransferHistory(1,{buys:raw,ratings:{},historyOnly:true})).status,200);
  const purchaseRating={'["2020-05-04",40,2,80]#1':{key:'good',comment:'Historical purchase'}};
  eq((await putTransferHistory(2,{buys:raw,ratings:purchaseRating})).status,200);
  const secondReplacement={id:3,date:'2021-08-11',amount:30};
  const conversion={buys:raw,ratings:{},transferPurchases:[firstReplacement,secondReplacement]};
  for (const invalid of [
    { ...conversion, transferPurchases:[{...firstReplacement,id:1}] },
    { ...conversion, transferPurchases:[firstReplacement,firstReplacement] },
    { ...conversion, transferPurchases:[{...secondReplacement,amount:31}] },
    { ...conversion, transferPurchases:[{...firstReplacement,date:'2022-02-30'}] },
    { ...conversion, transferPurchases:[{...firstReplacement,amount:0}] },
    { ...conversion, historyOnly:true },
    { ...conversion, depotRevision:nextReceipt.state.revision }
  ]) eq((await putTransferHistory(3,invalid)).status,400,'the conversion cannot mutate other lots, basis or holdings');
  eq((await putTransferHistory(3,{...conversion,buys:raw+'\n'})).status,409,'conversion rejects a changed history snapshot');
  eq((await putTransferHistory(2,conversion)).status,409,'conversion honors the purchase revision');
  const converted=await putTransferHistory(3,conversion);
  eq(converted.status,200);
  const convertedHistory=await converted.json();
  eq(convertedHistory,{
    revision:4,
    buys:[genuine,'75;2;150;2022-01-03;historical','10,00;3;30,00;2021-08-11;historical'].join('\n'),
    ratings:purchaseRating,
    transferOrigins:[
      {purchaseId:'["2022-01-03",75,2,150]#1',date:'2003-12-31',shares:2,price:null,amount:null},
      {purchaseId:'["2021-08-11",10,3,30]#1',date:'2016-02-24',shares:3,price:10,amount:30}
    ]
  },'the transfer rows alone become purchases and their original data remains recoverable');
  eq(await (await call('floyd','state','GET',undefined,{Cookie:floydCookie})).json(),nextReceipt.state,
    'conversion changes neither the share count nor the project state revision');
  eq((await putTransferHistory(4,{...conversion,buys:convertedHistory.buys})).status,400,'converted lots cannot be converted twice');
  const rerating=await putTransferHistory(4,{buys:convertedHistory.buys,ratings:{}});
  eq(rerating.status,200);
  eq((await rerating.json()).transferOrigins,convertedHistory.transferOrigins,'later rating changes retain original transfer details');

  response=await save('floyd',floydCookie,nextReceipt.state.revision,original);
  state=await response.json();
  eq((await call('ts', 'state', 'GET', undefined, { Cookie: floydCookie })).status, 401, 'Floyd session cannot read TS');
  eq((await save('ts', floydCookie, tsInitial.revision, original)).status, 401, 'Floyd session cannot write TS');
  eq(await (await call('ts', 'state', 'GET', undefined, { Cookie: tsCookie })).json(), tsInitial, 'TS settings are unchanged');
  eq((await save('floyd', floydCookie, floydInitial.revision, original)).status, 409, 'stale device CAS rejected');
  eq((await save('floyd', floydCookie, state.revision, { ...original, customDepots: [custom(1), custom(1)] })).status, 400);
  eq((await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json()).revision, state.revision, 'invalid collection never writes');

  // A still-open old UI has no new collection/toggles. Its CAS update must not
  // erase another device's new feature data or reset a false flag to true.
  const configured = structuredClone(state.settings);
  configured.value.dividendProjection = separateProjection;
  configured.customDepots[0].settings.dividendProjection = separateProjection;
  configured.value.dividendGrowthScenario = growthScenario;
  configured.customDepots[0].settings.dividendGrowthScenario = growthScenario;
  configured.value.dividendGrowthPct = 4.25;
  configured.customDepots[0].settings.dividendGrowthPct = 0;
  configured.value.dividendCalculation = 'finanzfluss';
  configured.customDepots[0].settings.dividendCalculation = 'per-share';
  configured.value.dividendReturnBasis = 'total';
  configured.customDepots[0].settings.dividendReturnBasis = 'price';
  response = await save('floyd', floydCookie, state.revision, configured);
  eq(response.status, 200); state = await response.json();
  eq(state.settings, { ...configured, depotTrees }, 'settings persist for built-in and custom depots with legacy tree preservation');
  const legacy = structuredClone(original);
  delete legacy.customDepots;
  delete legacy.tech.includeInOverview; delete legacy.value.includeInOverview;
  delete legacy.tech.removed; delete legacy.value.removed;
  delete legacy.tech.returnOverrides; delete legacy.value.returnOverrides;
  legacy.tech.monthly = 75;
  response = await save('floyd', floydCookie, state.revision, legacy);
  eq(response.status, 200); state = await response.json();
  eq(state.settings.customDepots, configured.customDepots, 'old-client save preserves complete collection atomically');
  eq(state.settings.value.dividendProjection, separateProjection, 'old-client save preserves built-in scenario including its null input');
  eq(state.settings.value.dividendGrowthScenario, growthScenario, 'old-client save preserves both growth modes on a built-in depot');
  eq(state.settings.value.dividendGrowthPct, 4.25, 'old-client save preserves annual dividend increase on a built-in depot');
  eq(Object.hasOwn(state.settings.tech, 'dividendGrowthPct'), false, 'omitted annual dividend increase stays absent');
  eq(state.settings.value.dividendCalculation, 'finanzfluss', 'old-client save preserves built-in calculation mode');
  eq(Object.hasOwn(state.settings.tech, 'dividendCalculation'), false, 'omitted calculation mode stays absent');
  eq(state.settings.value.dividendReturnBasis, 'total', 'old-client save preserves built-in dividend return basis');
  eq(Object.hasOwn(state.settings.tech, 'dividendReturnBasis'), false, 'omitted dividend return basis stays absent');
  eq(state.settings.tech.includeInOverview, false, 'old client preserves false include flag');
  eq(state.settings.value.includeInOverview, true);
  eq(state.settings.tech.removed, original.tech.removed);
  eq(state.settings.tech.returnOverrides, original.tech.returnOverrides);
  eq(state.settings.tech.shares, original.tech.shares);
  eq(state.settings.tech.monthly, 75, 'ordinary old-client change is still applied');

  const toggled = structuredClone(state.settings);
  toggled.tech.includeInOverview = true; toggled.value.includeInOverview = false;
  toggled.value.dividendProjection = totalProjection;
  toggled.value.dividendGrowthScenario = { ...growthScenario, total: { source: 'default', manualRatePct: 6 } };
  toggled.value.dividendGrowthPct = null;
  toggled.tech.dividendCalculation = 'finanzfluss';
  toggled.value.dividendCalculation = 'per-share';
  toggled.tech.dividendReturnBasis = 'total';
  toggled.value.dividendReturnBasis = 'price';
  toggled.customDepots[0].settings.includeInOverview = true;
  toggled.customDepots[0].settings.dividendCalculation = 'finanzfluss';
  response = await save('floyd', floydCookie, state.revision, toggled);
  eq(response.status, 200); state = await response.json();
  eq(state.settings.tech.includeInOverview, true);
  eq(state.settings.value.includeInOverview, false);
  eq(state.settings.value.dividendProjection, totalProjection, 'explicit switch replaces the mode without losing saved rates');
  eq(state.settings.value.dividendGrowthScenario, toggled.value.dividendGrowthScenario, 'explicit growth scenario replacement keeps selected modes');
  eq(state.settings.value.dividendGrowthPct, null, 'explicit null clears the annual dividend increase input');
  eq(state.settings.value.dividendCalculation, 'per-share', 'explicit selection replaces the saved calculation mode');
  eq(state.settings.customDepots[0].settings.dividendCalculation, 'finanzfluss', 'custom calculation mode is updated');
  eq(state.settings.value.dividendReturnBasis, 'price', 'explicit selection replaces the saved dividend return basis');
  eq(state.settings.customDepots[0].settings.dividendReturnBasis, 'price', 'custom dividend return basis is retained');
  eq(state.settings.customDepots[0].settings.includeInOverview, true);
  eq(state.settings.tech.shares, original.tech.shares, 'toggle does not affect shares');

  const concurrent = await Promise.all([1, 2].map(number => save('floyd', floydCookie, state.revision, { ...state.settings, customDepots: [custom(number)] })));
  eq(concurrent.map(result => result.status).sort(), [200, 409], 'concurrent custom-depot writes stay isolated by revision');
  state = await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json();
  response = await save('floyd', floydCookie, state.revision, { ...state.settings, customDepots: [] });
  eq(response.status, 200); state = await response.json();
  eq(state.settings.customDepots, [], 'explicit empty collection deliberately clears');
  eq(state.settings.value.includeInOverview, false);

  const named = structuredClone(state.settings);
  named.depotMeta = { tech: { name: 'Mein Wachstum' }, value: { name: 'Mein Einkommen', deleted: true } };
  named.customDepots = [custom(10, { name: 'Tech Stonks', retirement: true })];
  const holdingsBeforeRename = structuredClone({ tech: named.tech, value: named.value });
  response = await save('floyd', floydCookie, state.revision, named);
  eq(response.status, 200); state = await response.json();
  eq(state.settings.depotMeta, named.depotMeta, 'rename and built-in deletion persist');
  eq(state.settings.customDepots, named.customDepots, 'retirement metadata persists with all scenario inputs');
  eq({ tech: state.settings.tech, value: state.settings.value }, holdingsBeforeRename, 'rename/delete does not alter holdings or inputs');
  eq((await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json()).settings.depotMeta,
    named.depotMeta, 'a second device sees names and deletion flags');

  const oldNamesClient = structuredClone(state.settings); delete oldNamesClient.depotMeta;
  oldNamesClient.tech.monthly = 80;
  response = await save('floyd', floydCookie, state.revision, oldNamesClient);
  eq(response.status, 200, 'old client with former builtin custom label validates against persisted effective names');
  state = await response.json();
  eq(state.settings.depotMeta, named.depotMeta, 'old-client save preserves metadata atomically');
  const olderClient = structuredClone(state.settings); delete olderClient.depotMeta; delete olderClient.customDepots;
  response = await save('floyd', floydCookie, state.revision, olderClient);
  eq(response.status, 200); state = await response.json();
  eq(state.settings.depotMeta, named.depotMeta);
  eq(state.settings.customDepots, named.customDepots, 'old client preserves collection and names together');
  eq((await save('floyd', floydCookie, state.revision, { tech: state.settings.tech, value: state.settings.value,
    depotMeta: { tech: { name: 'Tech Stonks' } } })).status, 400, 'renaming cannot collide with an omitted persisted custom collection');
  eq((await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json()).revision,
    state.revision, 'metadata collision never writes');

  response = await save('floyd', floydCookie, state.revision, { ...state.settings, customDepots: [] });
  eq(response.status, 200); state = await response.json();
  eq(state.settings.depotMeta, named.depotMeta, 'removing custom depot leaves built-in metadata intact');
  eq(state.settings.customDepots, []);
  response = await save('floyd', floydCookie, state.revision, { ...state.settings, depotMeta: {} });
  eq(response.status, 200); state = await response.json();
  eq(state.settings.depotMeta, {}, 'explicit metadata reset is honored');
  eq(state.settings.tech.shares, original.tech.shares, 'metadata reset preserves shares');

  const metadataConcurrent = await Promise.all([
    save('floyd', floydCookie, state.revision, { ...state.settings, depotMeta: { tech: { name: 'Concurrent Growth' } } }),
    save('floyd', floydCookie, state.revision, { ...state.settings, depotMeta: { value: { deleted: true } } })
  ]);
  eq(metadataConcurrent.map(result => result.status).sort(), [200, 409], 'rename/delete writes remain revision-atomic');
  state = await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json();
  const winner = await metadataConcurrent.find(result => result.status === 200).json();
  eq(state.settings.depotMeta, winner.settings.depotMeta, 'concurrent metadata is not partially merged');
  eq((await save('ts', floydCookie, tsInitial.revision, { ...original, depotMeta: { tech: { name: 'Wrong owner' } } })).status,
    401, 'Floyd cannot rename a TS depot');
  response = await save('ts', tsCookie, tsInitial.revision, { tech: {}, value: {}, depotMeta: { tech: { name: 'TS Growth' }, value: { deleted: true } } });
  eq(response.status, 200);
  eq((await response.json()).settings.depotMeta, { tech: { name: 'TS Growth' }, value: { deleted: true } });
  eq((await (await call('floyd', 'state', 'GET', undefined, { Cookie: floydCookie })).json()).settings,
    state.settings, 'TS name/deletion changes cannot affect Floyd');

  eq(state.settings.depotTrees, depotTrees, 'legacy saves preserve the entire tree map');
  const tsSettings = (await (await call('ts', 'state', 'GET', undefined, { Cookie: tsCookie })).json()).settings;
  eq(Object.hasOwn(tsSettings, 'depotTrees'), false, 'Floyd tree assignments do not reach TS');
  response = await save('floyd', floydCookie, state.revision, { ...state.settings, depotTrees: { tech: 'oak-tree' } });
  eq(response.status, 200);
  state = await response.json();
  eq(state.settings.depotTrees, { tech: 'oak-tree' }, 'submitted tree maps replace existing assignments with the new oak');
  eq((await save('floyd', floydCookie, state.revision - 1, { ...state.settings, depotTrees: {} })).status, 409);
  response = await save('floyd', floydCookie, state.revision, { ...state.settings, depotTrees: {} });
  eq(response.status, 200);
  state = await response.json();
  eq(state.settings.depotTrees, {}, 'explicit empty tree map clears all assignments');
  eq(state.settings.tech.shares, original.tech.shares, 'changes to tree assignments preserve shares');

  const populated = Array.from({ length: 20 }, (_, n) => custom(n + 1, { settings: {
    schemaVersion: 2, includeInOverview: n % 2 === 0, extraTickers: Array.from({ length: 100 }, (_, i) => 'TEST' + i),
    shares: Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['TEST' + i, 123.5])),
    weights: Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['TEST' + i, 1])),
    returnOverrides: Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['TEST' + i, 11]))
  } }));
  const large = { ...original, customDepots: populated };
  assert.ok(new TextEncoder().encode(JSON.stringify({ settings: large })).length > 65536); checks++;
  response = await save('floyd', floydCookie, state.revision, large);
  eq(response.status, 200, 'bounded many-depot state can exceed legacy 64KiB');
  const largeSettings = (await response.json()).settings;
  eq(largeSettings.customDepots.length, 20);
  eq(largeSettings.value.dividendGrowthPct, null, 'old-client save preserves explicitly cleared dividend increase');
  eq(largeSettings.tech.dividendCalculation, 'finanzfluss', 'omitted tech calculation mode is retained independently');
  eq(largeSettings.value.dividendCalculation, 'per-share', 'omitted value calculation mode is retained independently');
  eq(largeSettings.tech.dividendReturnBasis, 'total', 'omitted tech dividend return basis is retained independently');
  eq(largeSettings.value.dividendReturnBasis, 'price', 'omitted value dividend return basis is retained independently');
  eq((await call('floyd', 'login', 'POST', { password: 'x'.repeat(70000) })).status, 413, 'login keeps smaller existing budget');
  eq((await save('floyd', floydCookie, state.revision + 1, { ...large, ignored: 'x'.repeat(524288) })).status, 413, 'state hard byte cap enforced');
  eq((await call('floyd', 'state', 'PUT', { settings: original }, { Cookie: floydCookie, 'If-Match': String(state.revision + 1), Origin: 'https://evil.example' })).status, 403);

  const projectDraft = { schemaVersion: 2, initial: null, excluded: { AMD: false, MSFT: true }, removed: { AMD: false, MSFT: true }, extraTickers: ['AMD', 'AMD'] };
  const savedDraft = sanitizeProjectSettings({ tech: projectDraft }).tech;
  const normalizedDraft = { schemaVersion: 2, initial: null, excluded: { MSFT: true }, removed: { MSFT: true }, extraTickers: ['AMD'] };
  eq(savedDraft, { ...normalizedDraft, removed: projectDraft.removed, includeInOverview: true }, 'API preserves explicit removal resets and defaults Overview membership');
  eq(sanitizeProjectSettings({tech: { ignored: true }}).tech, { schemaVersion: 2, includeInOverview: true }, 'API accepts legacy settings and discards unknown fields');
  const fHeaders = { Cookie: floydCookie }, tHeaders = { Cookie: tsCookie };
  const draftAccount = { username: 'Floyd-2', email: 'floyd@example.test', background: 'taupe', font: 'clove' };
  eq((await call('floyd', 'account', 'GET')).status, 401, 'account data requires a session');
  eq((await call('ts', 'account', 'GET', undefined, fHeaders)).status, 401, 'account isolation');
  eq((await call('floyd', 'account', 'PATCH', { background: 'taupe' })).status, 401, 'theme saves require a session');
  eq((await call('ts', 'account', 'PATCH', { background: 'taupe' }, fHeaders)).status, 401, 'theme saves are project scoped');
  eq((await call('floyd', 'account', 'PATCH', { background: 'taupe' }, { ...fHeaders, Origin: 'https://other.example' })).status, 403, 'theme saves require same origin');
  eq((await (await call('floyd', 'account', 'GET', undefined, fHeaders)).json()).account,
    { username: 'Floyd', email: '', background: null, font: null, emailVerified: false, recoveryAvailable: false },
    'existing account defaults are migrated without reading passwords');
  eq((await call('floyd', 'account', 'PUT', draftAccount, fHeaders)).status, 401, 'identity changes require current password');
  eq((await call('floyd', 'account', 'PUT', { ...draftAccount, username: 'ts', currentPassword: 'local-test-only-floyd' }, fHeaders)).status,
    409, 'reserved by other account, including case variants');
  const accountSave = await call('floyd', 'account', 'PUT', { ...draftAccount, currentPassword: 'local-test-only-floyd' }, fHeaders);
  eq(await accountSave.json(), { account: { ...draftAccount, emailVerified: false, recoveryAvailable: false } },
    'public account data excludes password hashes');
  const {username, email} = draftAccount;
  for (const [project, headers, profile] of [
    ['floyd', fHeaders, { username, email }],
    ['ts', tHeaders, { username: 'TS', email: '', font: 'clove' }]
  ]) {
    const storedBackground = async () => (await env.DB.prepare('SELECT background FROM project_accounts WHERE project=?').bind(project).first()).background;
    for (const legacy of ['light', 'purple', 'haze']) {
      await env.DB.prepare('UPDATE project_accounts SET background=? WHERE project=?').bind(legacy, project).run();
      const read = await call(project, 'account', 'GET', undefined, headers);
      eq((await read.json()).account.background, 'petrol', project + ' reads its legacy ' + legacy + ' as Rainforest');
      eq(await storedBackground(), legacy, 'reading legacy appearance does not write settings');
      const legacySave = await call(project, 'account', 'PUT', { ...profile, background: legacy }, headers);
      eq(legacySave.status, 200, 'older clients can still save account preferences');
      eq((await legacySave.json()).account.background, 'petrol', 'legacy writes return the canonical theme');
      eq(await storedBackground(), 'petrol', 'legacy writes store the canonical theme');
    }
    for (const background of ['taupe', 'blackforest', 'whitewillow', 'petrol']) {
      const themeSave = await call(project, 'account', 'PUT', { ...profile, background }, headers);
      eq(themeSave.status, 200, project + ' can change its theme without entering a password');
      eq((await themeSave.json()).account.font, 'clove', 'theme changes preserve the font preference');
      const read = await call(project, 'account', 'GET', undefined, headers);
      eq((await read.json()).account.background, background, 'the selected theme persists across account reload');
    }
    const invalidTheme = await call(project, 'account', 'PUT', { ...profile, background: 'invalid' }, headers);
    eq(invalidTheme.status, 400, 'unknown appearance values are rejected');
    eq(await storedBackground(), 'petrol', 'an invalid write leaves the theme intact');
    for (const invalid of [{}, { background: 'invalid' }, { background: 'taupe', email: 'draft@example.test' }]) {
      eq((await call(project, 'account', 'PATCH', invalid, headers)).status, 400, 'autosave accepts only a valid theme');
    }
    for (const background of ['whitewillow', 'blackforest']) {
      const themeOnly = await call(project, 'account', 'PATCH', { background }, headers);
      eq(themeOnly.status, 200, project + ' can autosave ' + background);
      eq(await themeOnly.json(), { background }, 'only the saved theme is returned');
      eq(await storedBackground(), background, 'autosave stores the selected theme');
    }
    const afterTheme = await call(project, 'account', 'GET', undefined, headers);
    eq((await afterTheme.json()).account, { ...profile, font: 'clove', background: 'blackforest', emailVerified: false, recoveryAvailable: false },
      'theme changes preserve identity and font');
    const saveDetails = await call(project, 'account', 'PUT', profile, headers);
    eq(saveDetails.status, 200, 'profile saves can omit a managed theme');
    eq((await saveDetails.json()).account.background, 'blackforest', 'profile save keeps the autosaved theme');
  }
  eq((await call('', 'login', 'POST', { username:'Floyd', password:'local-test-only-floyd' })).status, 401, 'old login name no longer works');
  eq((await call('ts', 'login', 'POST', { username:'Floyd-2', password:'local-test-only-floyd' })).status, 401, 'fixed route cannot grant another project');
  eq((await call('floyd', 'login', 'POST', { password:'local-test-only-floyd' })).status, 400, 'no password-only endpoint');
  const rerouted = await call('', 'login', 'POST', { username:'floyd-2', password:'local-test-only-floyd' });
  eq((await rerouted.clone().json()).project, 'floyd', 'changed name selects its original project');
  const anotherFloyd = { Cookie: cookie(rerouted) };
  eq((await call('floyd', 'password', 'POST', { currentPassword:'wrong', newPassword:'new-password-long-enough' }, fHeaders)).status, 401);
  const change = await call('floyd', 'password', 'POST', { currentPassword:'local-test-only-floyd', newPassword:'new-password-long-enough' }, fHeaders);
  eq(change.status, 200);
  assert.match(change.headers.get('set-cookie'), /Max-Age=0/); checks++;
  for (const headers of [fHeaders, anotherFloyd]) eq((await call('floyd', 'session', 'GET', undefined, headers)).status, 401, 'all sessions from previous credential invalidated');
  eq((await call('ts', 'session', 'GET', undefined, tHeaders)).status, 200, 'other account session stays valid');
  eq((await call('', 'login', 'POST', { username:'floyd-2', password:'local-test-only-floyd' })).status, 401);
  const updatedLogin = await call('', 'login', 'POST', { username:'floyd-2', password:'new-password-long-enough' });
  eq(updatedLogin.status, 200);
  const fresh = { Cookie: cookie(updatedLogin) }, mail = [];
  env.RESEND_API_KEY = 'synthetic-mail-test-key-only';
  env.STOCK_REQUEST_EMAIL = { async send(message) { mail.push(message); return { accepted: true }; } };
  env.ACCOUNT_MAIL_FROM = 'example@resend.dev';
  eq((await call('floyd', 'verify-email', 'POST', {}, fresh)).status, 503, 'test sender is not used for recovery');
  env.ACCOUNT_MAIL_FROM = 'Treehouse Capital <account@example.test>';
  eq((await call('floyd', 'verify-email', 'POST', {})).status, 401, 'verification dispatch requires login');
  eq((await call('', 'request-reset', 'POST', { username: 'Floyd-2' })).status, 202);
  eq(mail.length, 0, 'unverified recipient cannot reset');
  eq((await call('floyd', 'verify-email', 'POST', {}, fresh)).status, 202);
  eq(mail[0].to, draftAccount.email);
  const tokenFrom = (message, action) => {
    const link = message.text.split('\n')[1];
    eq(new URL(link).origin, 'https://research-studio.research-studio.workers.dev', 'recovery origin is fixed');
    return new URLSearchParams(new URL(link).hash.slice(1)).get(action);
  };
  const verifyToken = tokenFrom(mail[0], 'verify');
  eq((await call('', 'verify-email', 'POST', { token: verifyToken }, { Origin: 'https://other.example' })).status, 403);
  eq((await call('', 'verify-email', 'POST', { token: verifyToken })).status, 200);
  eq((await call('', 'verify-email', 'POST', { token: verifyToken })).status, 400, 'verification link is single-use');
  eq((await (await call('floyd', 'account', 'GET', undefined, fresh)).json()).account.emailVerified, true);
  const requestReset = username => call('', 'request-reset', 'POST', { username });
  eq(await (await requestReset('Missing')).json(), await (await requestReset('floyd-2')).json(), 'reset responses do not disclose the account');
  const resetToken = tokenFrom(mail[1], 'reset');
  eq(mail[1].to, draftAccount.email);
  eq((await requestReset('Floyd-2')).status, 202);
  eq(mail.length, 2, 'repeated requests preserve the active reset link');
  const reset = (token, ip) => call('', 'reset-password', 'POST', { token, newPassword: 'a-different-long-test-passphrase' }, { 'CF-Connecting-IP': ip });
  db.sqlite.prepare('UPDATE project_recovery SET reset_until=? WHERE project=?').run(Date.now() - 1, 'floyd');
  eq((await reset(resetToken, '192.0.2.1')).status, 400, 'expired reset is rejected');
  db.sqlite.prepare('UPDATE project_recovery SET reset_sent=0 WHERE project=?').run('floyd');
  eq((await requestReset('Floyd-2')).status, 202);
  const validReset = tokenFrom(mail[2], 'reset');
  const outcomes = await Promise.all([reset(validReset, '192.0.2.2'), reset(validReset, '192.0.2.3')]);
  eq(outcomes.map(result => result.status).sort(), [200, 400], 'concurrent reset only succeeds once');
  eq(mail.length, 4, 'one password changed notice');
  eq((await call('floyd', 'session', 'GET', undefined, fresh)).status, 401, 'reset invalidates the previous session');
  eq((await call('ts', 'session', 'GET', undefined, tHeaders)).status, 200, 'reset is account-specific');
  const resetLogin = await call('', 'login', 'POST', { username: 'Floyd-2', password: 'a-different-long-test-passphrase' });
  eq(resetLogin.status, 200);
  const replacement = await call('floyd', 'account', 'PUT', {
    ...draftAccount, email: 'new@example.test', currentPassword: 'a-different-long-test-passphrase'
  }, { Cookie: cookie(resetLogin) });
  eq((await replacement.json()).account.emailVerified, false, 'changing the address requires verification again');
  const contactMail = [];
  env.STOCK_REQUEST_FROM = 'Treehouse Capital <contact@example.test>';
  env.STOCK_REQUEST_TO = 'owner@example.test';
  env.STOCK_REQUEST_EMAIL = { async send(message) {
    contactMail.push(message);
    return { accepted: true };
  } };
  const inquiry = { name: ' Test Person ', email: 'person@example.test', requestId: crypto.randomUUID() };
  const contact = (body, headers) => call('', 'contact-requests', 'POST', body, headers);
  eq((await call('', 'contact-requests')).status, 405, 'there is no public contact readback');
  eq((await contact(inquiry, { Origin: 'https://other.example' })).status, 403);
  eq((await contact({ ...inquiry, email: 'one@example.test,two@example.test' })).status, 400);
  const sent = await contact(inquiry);
  eq(sent.status, 201);
  eq(await sent.json(), { sent: true });
  eq(contactMail[0].to, env.STOCK_REQUEST_TO);
  eq(contactMail[0].replyTo, inquiry.email);
  assert.match(contactMail[0].text, /Name: Test Person/); checks++;
  eq(contactMail[0].idempotencyKey, 'contact-request-' + inquiry.requestId);
  eq(await (await contact(inquiry)).json(), { sent: true }, 'same submission ID replays success');
  for (const fields of [
    { name: 'Another Person', email: 'PERSON@example.test' },
    { name: 'test   person', email: 'different@example.test' }
  ]) {
    const duplicate = await contact({ ...fields, requestId: crypto.randomUUID() });
    eq(duplicate.status, 200);
    eq(await duplicate.json(), { duplicate: true }, 'a matching name or email is enough');
  }
  eq(contactMail.length, 1, 'duplicates and replays send no new mail');
  const contactReceipt = db.sqlite.prepare('SELECT * FROM contact_mail_receipts WHERE id = ?').get(inquiry.requestId);
  assert.ok(contactReceipt?.sent_at); checks++;
  assert.doesNotMatch(JSON.stringify(contactReceipt), /Test Person|person@example\.test/i); checks++;

  const outage = { name: 'Retry Person', email: 'retry@example.test', requestId: crypto.randomUUID() };
  const retryHeaders = { 'CF-Connecting-IP': '192.0.2.77' };
  env.STOCK_REQUEST_EMAIL = { async send() { throw new Error('test provider outage'); } };
  eq((await contact(outage, retryHeaders)).status, 503, 'mail failure leaves the form retryable');
  env.STOCK_REQUEST_EMAIL = { async send(message) {
    contactMail.push(message);
    return { accepted: true };
  } };
  const recovered = await contact({ ...outage, requestId: crypto.randomUUID() }, retryHeaders);
  eq(recovered.status, 201);
  eq(await recovered.json(), { sent: true });
  eq(contactMail[1].idempotencyKey, 'contact-request-' + outage.requestId, 'a reopened form can retry safely');
  eq(await (await contact({ ...outage, requestId: crypto.randomUUID() }, retryHeaders)).json(), { duplicate: true });

  const concurrentInquiry = { name: 'Concurrent Person', email: 'concurrent@example.test', requestId: crypto.randomUUID() };
  const sendStarted = Promise.withResolvers();
  const releaseSend = Promise.withResolvers();
  env.STOCK_REQUEST_EMAIL = { async send(message) {
    contactMail.push(message);
    sendStarted.resolve();
    await releaseSend.promise;
    return { accepted: true };
  } };
  const concurrentHeaders = { 'CF-Connecting-IP': '192.0.2.78' };
  const pending = contact(concurrentInquiry, concurrentHeaders);
  await Promise.race([sendStarted.promise, pending.then(() => assert.fail('mail should reach the provider'))]);
  const competing = { ...concurrentInquiry, name: 'Other Person', requestId: crypto.randomUUID() };
  try {
    eq((await contact(competing, concurrentHeaders)).status, 503, 'a concurrent request cannot send separately');
  } finally { releaseSend.resolve(); }
  eq((await pending).status, 201);
  eq(await (await contact(competing, concurrentHeaders)).json(), { duplicate: true });
  eq(contactMail.length, 3, 'one delivery per accepted contact');

  env.STOCK_REQUEST_EMAIL = { async send() { throw new Error('test provider outage'); } };
  const limitHeaders = { 'CF-Connecting-IP': '192.0.2.79' };
  const throttled = { name: 'Throttled Person', email: 'throttled@example.test', requestId: crypto.randomUUID() };
  for (let i = 0; i < 5; i++) eq((await contact(throttled, limitHeaders)).status, 503);
  eq((await contact(throttled, limitHeaders)).status, 429, 'contact submissions are limited per source');
  eq(Object.keys(db.sqlite.prepare('SELECT * FROM contact_mail_attempts LIMIT 1').get()).sort(),
    ['created_at','ip_hash'], 'admission tracking holds no submitted name or email');

  const actualNow = Date.now;
  let now;
  Date.now = () => now;
  try {
    const tsCredentials = { username: 'TS', password: 'local-test-only-ts' };
    for (const [signedIn, midnight] of [
      ['2026-03-28T20:00:00Z', '2026-03-28T23:00:00Z'],
      ['2026-03-28T23:00:01Z', '2026-03-29T22:00:00Z'],
      ['2026-10-24T20:00:00Z', '2026-10-24T22:00:00Z'],
      ['2026-10-24T22:00:01Z', '2026-10-25T23:00:00Z']
    ]) {
      now = Date.parse(signedIn);
      const expiresAt = Date.parse(midnight);
      const login = await call('', 'login', 'POST', tsCredentials);
      eq(login.status, 200);
      eq(await login.json(), { authenticated: true, project: 'ts', expiresAt, serverTime: now });
      const setCookie = login.headers.get('set-cookie');
      assert.doesNotMatch(setCookie, /(?:Max-Age|Expires)=/i); checks++;
      assert.match(setCookie, /; Path=\/api\/projects\/ts; HttpOnly; Secure; SameSite=Strict$/); checks++;
      const headers = { Cookie: cookie(login) };
      now = expiresAt - 1;
      const session = await call('ts', 'session', 'GET', undefined, headers);
      eq(session.status, 200);
      eq(await session.json(), { authenticated: true, project: 'ts', expiresAt, serverTime: now });
      eq(session.headers.get('set-cookie'), null, 'session checks leave new cookies intact');
      now = expiresAt;
      eq((await call('ts', 'state', 'GET', undefined, headers)).status, 401, 'protected state expires at local midnight');
    }
    for (const [signedIn, effectiveExpiry] of [
      ['2026-12-20T09:00:00Z', '2026-12-20T21:00:00Z'],
      ['2026-12-20T18:00:00Z', '2026-12-20T23:00:00Z']
    ]) {
      now = Date.parse(signedIn);
      const legacy = await call('floyd', 'login', 'POST', { username:'Floyd-2', password:'a-different-long-test-passphrase' });
      eq(legacy.status, 200);
      db.sqlite.prepare("UPDATE project_sessions SET expires_at=? WHERE rowid=(SELECT max(rowid) FROM project_sessions WHERE project='floyd')")
        .run(now + 12 * 60 * 60_000);
      const expiresAt = Date.parse(effectiveExpiry), headers = { Cookie: cookie(legacy) };
      now = expiresAt - 1;
      const session = await call('floyd', 'session', 'GET', undefined, headers);
      eq(session.status, 200);
      eq(await session.json(), { authenticated: true, project: 'floyd', expiresAt, serverTime: now });
      eq(cookie(session), cookie(legacy), 'reissue the existing token as a browser-session cookie');
      assert.doesNotMatch(session.headers.get('set-cookie'), /(?:Max-Age|Expires)=/i); checks++;
      now = expiresAt;
      eq((await call('floyd', 'session', 'GET', undefined, headers)).status, 401, 'legacy expiry is capped at midnight without extension');
    }
    const login = await call('ts', 'login', 'POST', tsCredentials);
    const headers = { Cookie: cookie(login) };
    eq((await call('ts', 'session')).status, 401, 'protected state requires a cookie in a new browser session');
    const logout = await call('ts', 'logout', 'POST', {}, headers);
    eq(logout.status, 200);
    assert.match(logout.headers.get('set-cookie'), /^__Secure-research-ts=; Path=\/api\/projects\/ts; Max-Age=0;/); checks++;
    eq((await call('ts', 'session', 'GET', undefined, headers)).status, 401, 'explicit sign-out still revokes the token');
  } finally { Date.now = actualNow; }
  console.log('PASS', checks, 'custom-depot schema, persistence, backwards compatibility, CAS, input budgets and project isolation checks');
} finally { db.close(); }
