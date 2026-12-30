import { isDeepResearchPilotIsin, validResearchIsin } from './deep-research.mjs';
import { selectFairValueCandidate } from './fair-value-priority.mjs';

const API = 'https://api.eulerpool.com/api/1/';
const endpoints = {rating:'desk/rating/',valuation:'intelligence/fair-value/'};
const MAX_PAYLOAD_BYTES = 64_000;
const berlinClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hourCycle: 'h23'
});
const schemas = new WeakMap();
const supportsStorage = env => env.FAIR_VALUE_STORAGE_ALLOWED === 'true';

function berlinPeriod(now) {
  if (!Number.isFinite(now)) throw new TypeError('Invalid Fair Value timestamp.');
  const parts = Object.fromEntries(berlinClock.formatToParts(now).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: parts.hour };
}

async function ensureSchema(db) {
  if (!schemas.has(db)) {
    const pending = db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS fair_value_attempts (
        day TEXT PRIMARY KEY, isin TEXT NOT NULL, started_at TEXT NOT NULL,
        source TEXT NOT NULL, outcome TEXT NOT NULL, refreshed_at TEXT,
        remaining INTEGER, remaining_today INTEGER
      )`),
      db.prepare(`CREATE TABLE IF NOT EXISTS fair_value_snapshots (
        isin TEXT PRIMARY KEY, refreshed_at TEXT NOT NULL, stars INTEGER NOT NULL,
        uncertainty TEXT, source_date TEXT
      )`),
      db.prepare(`CREATE TABLE IF NOT EXISTS fair_value_estimates (
        isin TEXT PRIMARY KEY, refreshed_at TEXT NOT NULL, valuation TEXT NOT NULL
      )`),
      db.prepare(`CREATE INDEX IF NOT EXISTS fair_value_attempts_recent
        ON fair_value_attempts (isin, outcome, day DESC)`)
    ]).catch(error => { schemas.delete(db); throw error; });
    schemas.set(db, pending);
  }
  await schemas.get(db);
}

function quota(response) {
  const count = name => {
    const raw = response?.headers.get(name);
    return /^\d{1,9}$/.test(raw ?? '') ? Number(raw) : null;
  };
  return { remaining: count('X-RateLimit-Remaining'), remainingToday: count('X-RateLimit-Remaining-Day') };
}

function isoDay(value) {
  const timestamp = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : null;
}

const uncertainty = value => ['low','medium','high','veryHigh','very_high'].includes(value) ? value : null;
const positive = value => Number.isFinite(value) && value > 0 ? value : null;

function normalizedRating(payload,isin) {
  const rating = payload?.rating;
  if ((payload?.isin && payload.isin!==isin) || !Number.isInteger(rating?.stars) || rating.stars<1 || rating.stars>5) return null;
  return {stars:rating.stars,uncertainty:uncertainty(rating.uncertainty),date:isoDay(rating.date)};
}

function normalizedValuation(payload,isin) {
  if (payload?.isin!==isin || !/^[A-Z]{3}$/.test(payload.currency ?? '') || !positive(payload.value)) return null;
  const low = positive(payload.low);
  const high = positive(payload.high);
  const interval = low && high && low <= payload.value && payload.value <= high;
  return {currency:payload.currency,value:payload.value,low:interval ? low : null,high:interval ? high : null,
    uncertainty:uncertainty(payload.uncertainty),price:positive(payload.price),priceDate:isoDay(payload.price_date),
    upside:Number.isFinite(payload.upside) ? payload.upside : null};
}

async function requestReading(isin, token, fetcher, kind) {
  try {
    const response = await fetcher(API + endpoints[kind] + isin, {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8_000)
    });
    const remaining = quota(response);
    if (!response.ok || Number(response.headers.get('Content-Length')) > MAX_PAYLOAD_BYTES) {
      await response.body?.cancel();
      const status = response.status === 429 ? 'rate-limited'
        : [401, 403].includes(response.status) ? 'access-denied' : 'unavailable';
      return { status, quota: remaining };
    }
    const body = await response.text();
    const payload = body.length <= MAX_PAYLOAD_BYTES ? JSON.parse(body) : null;
    const reading = kind==='valuation' ? normalizedValuation(payload,isin) : normalizedRating(payload,isin);
    return reading ? {status:'ready',quota:remaining,reading} : {status:'unavailable',quota:remaining};
  } catch (_) {
    return { status: 'unavailable', quota: quota() };
  }
}

const supportsKind = (isin,kind) => kind==='valuation' ? validResearchIsin(isin) : kind==='rating' && isDeepResearchPilotIsin(isin);
const readyOutcome = kind => kind==='valuation' ? 'valuation-ready' : 'ready';

/** Reads only private project metadata or a licensed snapshot. Never calls Eulerpool. */
export async function readFairValue(env, isin, { now = Date.now(), kind = 'rating' } = {}) {
  if (!supportsKind(isin,kind)) throw new TypeError('Unknown Research valuation security.');
  const { DB: db } = env;
  const { day } = berlinPeriod(now);
  const autoEnabled = supportsStorage(env);
  await ensureSchema(db);
  const snapshotQuery = kind==='valuation'
    ? 'SELECT valuation, refreshed_at FROM fair_value_estimates WHERE isin = ?'
    : 'SELECT stars, uncertainty, source_date, refreshed_at FROM fair_value_snapshots WHERE isin = ?';
  const [latest, attemptToday, providerQuota, snapshot] = await Promise.all([
    db.prepare(`SELECT refreshed_at FROM fair_value_attempts
      WHERE isin = ? AND outcome = ? ORDER BY day DESC LIMIT 1`).bind(isin,readyOutcome(kind)).first(),
    db.prepare('SELECT day FROM fair_value_attempts WHERE day = ?').bind(day).first(),
    db.prepare(`SELECT day, remaining, remaining_today FROM fair_value_attempts
      WHERE remaining IS NOT NULL OR remaining_today IS NOT NULL ORDER BY day DESC LIMIT 1`).first(),
    autoEnabled ? db.prepare(snapshotQuery).bind(isin).first() : null
  ]);
  const reading = !snapshot ? null : kind==='valuation' ? JSON.parse(snapshot.valuation)
    : {stars:snapshot.stars,uncertainty:snapshot.uncertainty,date:snapshot.source_date};
  return {
    status: snapshot ? 'ready' : 'empty', isin,
    [kind]:reading,
    refreshedAt: snapshot?.refreshed_at ?? latest?.refreshed_at ?? null,
    quota: {
      remaining: providerQuota?.remaining ?? null,
      remainingToday: providerQuota?.day === day ? providerQuota?.remaining_today ?? null : null
    },
    dailyAvailable: !attemptToday,
    autoEnabled
  };
}

/** Shopping reads the same licensed numerical estimates as Research. */
export async function readShoppingFairValues(env, listings) {
  if (!supportsStorage(env)) return { items: [] };
  const supported = new Map(listings.map(({ ticker, isin }) => [ticker, isin]));
  if (!supported.size) return { items: [] };
  const { DB: db } = env;
  await ensureSchema(db);
  const { results } = await db.prepare('SELECT isin, refreshed_at, valuation FROM fair_value_estimates').all();
  const snapshots = new Map(results.map(row => [row.isin, row]));
  const items = [];
  for (const [ticker, isin] of supported) {
    const row = snapshots.get(isin);
    if (!row || !Number.isFinite(Date.parse(row.refreshed_at))) continue;
    const value = JSON.parse(row.valuation);
    if (!/^[A-Z]{3}$/.test(value?.currency ?? '') || !positive(value.value)) continue;
    items.push({ ticker, isin, fairValue: value.value, currency: value.currency,
      upsidePct: Number.isFinite(value.upside) ? value.upside : null,
      priceDate: isoDay(value.priceDate), asOf: row.refreshed_at });
  }
  return { items };
}

/** A unique D1 day claim serializes manual loads and scheduler invocations. */
export async function refreshFairValue(env, isin, { token, now = Date.now(), fetcher = globalThis.fetch, source = 'manual', kind = 'rating' } = {}) {
  if (!supportsKind(isin,kind)) throw new TypeError('Unknown Research valuation security.');
  const { DB: db } = env;
  const { day } = berlinPeriod(now);
  await ensureSchema(db);
  if (typeof token !== 'string' || !token.trim()) return { ...await readFairValue(env, isin, { now,kind }), status: 'not-configured' };

  const startedAt = new Date(now).toISOString();
  const claim = await db.prepare(`INSERT INTO fair_value_attempts (day, isin, started_at, source, outcome)
    VALUES (?, ?, ?, ?, 'pending') ON CONFLICT(day) DO NOTHING`)
    .bind(day, isin, startedAt, source === 'scheduled' ? 'scheduled' : 'manual').run();
  if (claim.meta.changes !== 1) return { ...await readFairValue(env, isin, { now,kind }), status: 'daily-limit' };

  const result = await requestReading(isin,token.trim(),fetcher,kind);
  const outcome = result.reading ? readyOutcome(kind) : result.status;
  const statements = [db.prepare(`UPDATE fair_value_attempts SET outcome = ?, refreshed_at = ?, remaining = ?, remaining_today = ?
    WHERE day = ?`).bind(outcome, startedAt, result.quota.remaining, result.quota.remainingToday, day)];
  if (result.reading && supportsStorage(env)) {
    const snapshot = kind==='valuation' ? db.prepare(`INSERT INTO fair_value_estimates (isin, refreshed_at, valuation) VALUES (?, ?, ?)
      ON CONFLICT(isin) DO UPDATE SET refreshed_at = excluded.refreshed_at, valuation = excluded.valuation
      WHERE excluded.refreshed_at > fair_value_estimates.refreshed_at`).bind(isin,startedAt,JSON.stringify(result.reading))
      : db.prepare(`INSERT INTO fair_value_snapshots (isin, refreshed_at, stars, uncertainty, source_date) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(isin) DO UPDATE SET refreshed_at = excluded.refreshed_at, stars = excluded.stars,
          uncertainty = excluded.uncertainty, source_date = excluded.source_date
        WHERE excluded.refreshed_at > fair_value_snapshots.refreshed_at`)
        .bind(isin, startedAt, result.reading.stars, result.reading.uncertainty, result.reading.date);
    statements.push(snapshot);
  }
  await db.batch(statements);
  const state = await readFairValue(env, isin, { now,kind });
  return {
    ...state, status: result.status, [kind]: result.reading ?? state[kind],
    refreshedAt: result.reading ? startedAt : state.refreshedAt,
    quota: {
      remaining: result.quota.remaining ?? state.quota.remaining,
      remainingToday: result.quota.remainingToday ?? state.quota.remainingToday
    }
  };
}

export async function runFairValueSchedule(env, { now = Date.now(), token, entries = [], fetcher = globalThis.fetch } = {}) {
  if (!supportsStorage(env)) return { outcome: 'storage-not-enabled' };
  const { day, hour } = berlinPeriod(now);
  if (hour !== '22') return { outcome: 'outside-window' };
  if (typeof token !== 'string' || !token.trim()) return { outcome: 'not-configured' };
  const { DB: db } = env;
  await ensureSchema(db);
  if (await db.prepare('SELECT day FROM fair_value_attempts WHERE day = ?').bind(day).first()) return { outcome: 'daily-limit' };
  const history = await db.prepare(`SELECT isin, MAX(day) AS day FROM fair_value_attempts
    WHERE outcome = 'ready' GROUP BY isin`).all();
  const candidate = selectFairValueCandidate(entries.filter(entry => isDeepResearchPilotIsin(entry.isin)),
    new Map(history.results.map(row => [row.isin, row.day])), day);
  if (!candidate) return { outcome: 'no-candidate' };
  const result = await refreshFairValue(env, candidate.isin, { token, now, fetcher, source: 'scheduled' });
  return { outcome: result.status, isin: candidate.isin };
}
