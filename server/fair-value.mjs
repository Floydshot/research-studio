import { isDeepResearchPilotIsin } from './deep-research.mjs';
import { selectFairValueCandidate } from './fair-value-priority.mjs';

const API = 'https://api.eulerpool.com/api/1/desk/rating/';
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

async function requestRating(isin, token, fetcher) {
  try {
    const response = await fetcher(API + isin, {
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
    const rating = payload?.rating;
    if ((payload?.isin && payload.isin !== isin) || !Number.isInteger(rating?.stars) || rating.stars < 1 || rating.stars > 5) {
      return { status: 'unavailable', quota: remaining };
    }
    const normalized = {
      stars: rating.stars,
      uncertainty: ['low', 'medium', 'high', 'veryHigh'].includes(rating.uncertainty) ? rating.uncertainty : null,
      date: isoDay(rating.date)
    };
    return { status: 'ready', quota: remaining, rating: normalized };
  } catch (_) {
    return { status: 'unavailable', quota: quota() };
  }
}

function assertPilotIsin(isin) {
  if (!isDeepResearchPilotIsin(isin)) throw new TypeError('Unknown Fair Value pilot security.');
}

/** Reads only private project metadata or a licensed snapshot. Never calls Eulerpool. */
export async function readFairValue(env, isin, { now = Date.now() } = {}) {
  assertPilotIsin(isin);
  const { DB: db } = env;
  const { day } = berlinPeriod(now);
  const autoEnabled = supportsStorage(env);
  await ensureSchema(db);
  const [latest, attemptToday, providerQuota, snapshot] = await Promise.all([
    db.prepare(`SELECT refreshed_at FROM fair_value_attempts
      WHERE isin = ? AND outcome = 'ready' ORDER BY day DESC LIMIT 1`).bind(isin).first(),
    db.prepare('SELECT day FROM fair_value_attempts WHERE day = ?').bind(day).first(),
    db.prepare(`SELECT day, remaining, remaining_today FROM fair_value_attempts
      WHERE remaining IS NOT NULL OR remaining_today IS NOT NULL ORDER BY day DESC LIMIT 1`).first(),
    autoEnabled ? db.prepare(`SELECT stars, uncertainty, source_date, refreshed_at FROM fair_value_snapshots
      WHERE isin = ?`).bind(isin).first() : null
  ]);
  return {
    status: snapshot ? 'ready' : 'empty', isin,
    rating: snapshot ? { stars: snapshot.stars, uncertainty: snapshot.uncertainty, date: snapshot.source_date } : null,
    refreshedAt: snapshot?.refreshed_at ?? latest?.refreshed_at ?? null,
    quota: {
      remaining: providerQuota?.remaining ?? null,
      remainingToday: providerQuota?.day === day ? providerQuota?.remaining_today ?? null : null
    },
    dailyAvailable: !attemptToday,
    autoEnabled
  };
}

/** A unique D1 day claim serializes manual loads and scheduler invocations. */
export async function refreshFairValue(env, isin, { token, now = Date.now(), fetcher = globalThis.fetch, source = 'manual' } = {}) {
  assertPilotIsin(isin);
  const { DB: db } = env;
  const { day } = berlinPeriod(now);
  await ensureSchema(db);
  if (typeof token !== 'string' || !token.trim()) return { ...await readFairValue(env, isin, { now }), status: 'not-configured' };

  const startedAt = new Date(now).toISOString();
  const claim = await db.prepare(`INSERT INTO fair_value_attempts (day, isin, started_at, source, outcome)
    VALUES (?, ?, ?, ?, 'pending') ON CONFLICT(day) DO NOTHING`)
    .bind(day, isin, startedAt, source === 'scheduled' ? 'scheduled' : 'manual').run();
  if (claim.meta.changes !== 1) return { ...await readFairValue(env, isin, { now }), status: 'daily-limit' };

  const result = await requestRating(isin, token.trim(), fetcher);
  const statements = [db.prepare(`UPDATE fair_value_attempts SET outcome = ?, refreshed_at = ?, remaining = ?, remaining_today = ?
    WHERE day = ?`).bind(result.status, startedAt, result.quota.remaining, result.quota.remainingToday, day)];
  if (result.rating && supportsStorage(env)) {
    statements.push(db.prepare(`INSERT INTO fair_value_snapshots (isin, refreshed_at, stars, uncertainty, source_date) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(isin) DO UPDATE SET refreshed_at = excluded.refreshed_at, stars = excluded.stars,
        uncertainty = excluded.uncertainty, source_date = excluded.source_date
      WHERE excluded.refreshed_at > fair_value_snapshots.refreshed_at`)
      .bind(isin, startedAt, result.rating.stars, result.rating.uncertainty, result.rating.date));
  }
  await db.batch(statements);
  const state = await readFairValue(env, isin, { now });
  return {
    ...state, status: result.status, rating: result.rating ?? state.rating,
    refreshedAt: result.rating ? startedAt : state.refreshedAt,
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
