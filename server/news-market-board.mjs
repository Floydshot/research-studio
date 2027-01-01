import { verifyDashboardWorkflow } from './stock-research.mjs';

const AUDIENCE = 'research-studio-news-market';
const WORKFLOW_EVENTS = ['schedule', 'workflow_dispatch', 'push'];
const MAX_SNAPSHOT_BYTES = 8192;
const MAX_UPLOAD_AGE_MS = 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;
const SOURCE = 'Yahoo Finance';
const MARKETS = new Map([
  ['sp500', { ticker:'^GSPC', name:'S&P 500', unit:'points', zone:'America/New_York', priceKind:'Index' }],
  ['nasdaq', { ticker:'^IXIC', name:'Nasdaq Composite', unit:'points', zone:'America/New_York', priceKind:'Index' }],
  ['vix', { ticker:'^VIX', name:'VIX', unit:'points', zone:'America/Chicago', priceKind:'Index' }],
  ['tnx_10y', { ticker:'^TNX', name:'US 10Y', unit:'percent', zone:'America/Chicago', priceKind:'Treasury-Rendite' }],
  ['eurusd', { ticker:'EURUSD=X', name:'EUR/USD', unit:'USD/EUR', zone:'Europe/London', priceKind:'Devisenkurs' }],
  ['GOLD', { ticker:'GC=F', name:'Gold', unit:'USD/oz', zone:'America/New_York', priceKind:'COMEX-Gold-Future' }],
  ['BRENT', { ticker:'BZ=F', name:'Brent', unit:'USD/bbl', zone:'America/New_York', priceKind:'Brent-Future' }],
  ['BTC', { ticker:'BTC-USD', name:'Bitcoin', unit:'USD/BTC', zone:'UTC', priceKind:'Spotpreis' }],
  ['dax', { ticker:'^GDAXI', name:'DAX', unit:'points', currency:'EUR', zone:'Europe/Berlin', priceKind:'Index' }]
]);

const dates = new Map([...new Set([...MARKETS.values()].map(({zone}) => zone))].map(zone => [zone,
  new Intl.DateTimeFormat('sv-SE', { timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit' })]));

const json = (body, status = 200) => Response.json(body, { status, headers:{'Cache-Control':'private, no-store'} });

async function ensureMarketTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS news_market_board (
    symbol TEXT PRIMARY KEY, observed_at INTEGER NOT NULL, generated_at INTEGER NOT NULL, quote TEXT NOT NULL
  )`).run();
}

function isoInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString() === value ? stamp : null;
}

function normalizedQuote(raw, generatedAt) {
  const market = MARKETS.get(raw?.symbol);
  const observedAt = isoInstant(raw?.asOf);
  if (!market || raw.ticker !== market.ticker || raw.currency !== (market.currency ?? 'USD') || !Number.isFinite(raw.value) || raw.value <= 0
      || (market.unit === 'percent' && raw.value > 100) || observedAt === null || observedAt > generatedAt + MAX_CLOCK_SKEW_MS
      || (raw.previous !== null && (!Number.isFinite(raw.previous) || raw.previous <= 0))) return null;
  const { symbol, previous, asOf, value } = raw;
  const { name, unit, zone, ticker, priceKind } = market;
  const currency = market.currency ?? (unit.startsWith('USD') ? 'USD' : undefined);
  return { observedAt, quote:{ symbol, name, unit, priceKind, currency, value, previous, previousDate:null,
    date:dates.get(zone).format(observedAt), asOf, source:SOURCE, sourceUrl:'https://finance.yahoo.com/quote/' + encodeURIComponent(ticker) + '/' } };
}

export async function storeNewsMarketBoard(db, payload, { now = Date.now() } = {}) {
  const generatedAt = isoInstant(payload?.generatedAt);
  if (generatedAt === null || generatedAt > now + MAX_CLOCK_SKEW_MS || now - generatedAt > MAX_UPLOAD_AGE_MS
      || !Array.isArray(payload.items) || !payload.items.length || payload.items.length > MARKETS.size) return null;
  const normalized = payload.items.map(raw => normalizedQuote(raw, generatedAt));
  if (normalized.some(row => !row) || new Set(normalized.map(({quote}) => quote.symbol)).size !== normalized.length) return null;
  await ensureMarketTable(db);
  const rows = await db.batch(normalized.map(({ observedAt, quote }) => db.prepare(`
    INSERT INTO news_market_board(symbol,observed_at,generated_at,quote) VALUES (?,?,?,?)
    ON CONFLICT(symbol) DO UPDATE SET observed_at=excluded.observed_at, generated_at=excluded.generated_at, quote=excluded.quote
    WHERE excluded.generated_at >= news_market_board.generated_at AND excluded.observed_at >= news_market_board.observed_at
  `).bind(quote.symbol, observedAt, generatedAt, JSON.stringify(quote))));
  return { received:normalized.length, updated:rows.reduce((count,row) => count + row.meta.changes, 0) };
}

export async function readNewsMarketBoard(db, { now = Date.now() } = {}) {
  await ensureMarketTable(db);
  const { results } = await db.prepare(`SELECT symbol,generated_at,quote FROM news_market_board
    WHERE generated_at <= ? AND observed_at <= ?`).bind(now + MAX_CLOCK_SKEW_MS, now + MAX_CLOCK_SKEW_MS).all();
  const stored = new Map(results.map(row => [row.symbol, row]));
  const symbols = [...MARKETS.keys()];
  const available = symbols.flatMap(symbol => stored.has(symbol) ? [stored.get(symbol)] : []);
  const latest = available.reduce((stamp,row) => Math.max(stamp, row.generated_at), 0);
  return { section:'market-public', fetchedAt:latest ? new Date(latest).toISOString() : null,
    items:available.map(row => JSON.parse(row.quote)), unavailable:symbols.filter(symbol => !stored.has(symbol)) };
}

export async function handleNewsMarketRefresh(request, env) {
  if (request.method !== 'POST') return new Response(null, {status:405, headers:{Allow:'POST', 'Cache-Control':'private, no-store'}});
  const run = await verifyDashboardWorkflow(request, { audience:AUDIENCE, events:WORKFLOW_EVENTS }).catch(() => null);
  if (!run) return json({error:'Unauthorized'},401);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) return json({error:'Expected JSON'},415);
  if (Number(request.headers.get('Content-Length')) > MAX_SNAPSHOT_BYTES) return json({error:'Payload too large'},413);
  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_SNAPSHOT_BYTES) return json({error:'Payload too large'},413);
  let payload;
  try { payload = JSON.parse(body); } catch { return json({error:'Invalid JSON'},400); }
  const result = await storeNewsMarketBoard(env.DB, payload);
  return result ? json(result) : json({error:'Invalid market snapshot'},400);
}
