import purchaseTools from '../client/purchase-trades.js';
import normalizeScenario from '../client/scenario-validation.js';
import DepotTrees from '../client/depot-trees.js';
import { handleStockRequests } from './stock-requests.mjs';
import { handleStockResearch } from './stock-research.mjs';
import { readResendKey } from './stock-request-mail.mjs';
import { isDeepResearchPilotIsin, validResearchIsin } from './deep-research.mjs';
import { readFairValue, readShoppingFairValues, refreshFairValue, runFairValueSchedule } from './fair-value.mjs';
import { buildFairValuePilotEntries } from './fair-value-priority.mjs';
import { NewsFeedError, readNewsContext } from './news.mjs';
import { readNewsWire, readNewsWireArticle } from './news-wire.mjs';
import { readIndexHeatmap } from './news-index-heatmap.mjs';
import { loadNewsWatchlist, newsArticleKey } from './news-watchlist.mjs';
import { handleNewsDepotRefresh, readNewsDepotArticle, readNewsDepotSnapshot } from './news-depot-snapshot.mjs';
import { handleNewsMarketRefresh, readNewsMarketBoard } from './news-market-board.mjs';

/**
 * Private project API for the Research Studio Cloudflare Worker.
 *
 * Bind a D1 database as DB and ProjectPasswordVerifier as PASSWORD_VERIFIER.
 * Password stretching runs in the private Durable Object so the front Worker
 * does not rely on CPU-limit spike allowances. Configure FLOYD_PASSWORD_HASH,
 * TS_PASSWORD_HASH and SESSION_SECRET as runtime secrets, never static assets.
 * Password format: pbkdf2-sha256$100000$<salt hex, 16+ bytes>$<32-byte hash hex>.
 * Regional Sites secrets use SECRET_<NAME>.get(); their presence takes
 * precedence and an unavailable regional binding always fails closed.
 *
 * PUT /api/projects/:project/state accepts {settings:{tech,value,overview?,customDepots?,depotMeta?,depotTrees?,defaultDepot?}} and requires
 * If-Match: <revision>. Numeric nulls are allowed as unfinished input drafts.
 * Demo portfolios are synthetic and stored in the user's browser.
 */

const ENCODER = new TextEncoder();
const MAX_BODY_BYTES = 65536;
const MAX_SETTINGS_BODY_BYTES = 524288;
const LEGACY_SESSION_MS = 12 * 60 * 60 * 1000;
const BERLIN_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RECOVERY_MS = 30 * 60 * 1000;
const RECOVERY_MAIL_INTERVAL_MS = 2 * 60 * 1000;
const RECOVERY_ORIGIN = 'https://research-studio.research-studio.workers.dev';
const CUSTOM_DEPOT_ID = /^depot-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CUSTOM_DEPOT_KEYS = new Set(['id', 'name', 'dividends', 'retirement', 'settings']);
const RESERVED_DEPOT_NAMES = new Set(['overview', 'a24']);
const BUILTIN_DEPOT_NAMES = Object.freeze({ tech: 'Tech Stonks', value: 'Value Stonks' });
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PRIVATE_PROJECTS = new Set(['floyd', 'ts']);
const DEMO_PROJECT = 'open';
const DEMO_USERNAME = 'budenheim';
// This shared demo PIN never authenticates a member account.
const DEMO_PIN = '0000';
const INITIAL_SETTINGS = '{"tech":{},"value":{}}';
const schemaPromises = new WeakMap();
const MEMBERSHIP_MIGRATION = 'project-membership-2026-11-21-v1';
const FLOYD_VALUE_MEMBERSHIP = Object.freeze(['ALV.DE', 'CS.PA', 'MUV2.DE', 'HNR1.DE', 'D05.SI']);
const MEMBERSHIP_REMOVALS = Object.freeze({
  floyd: Object.freeze({
    tech: Object.freeze({ AVGO: true, TSM: true }),
    value: Object.freeze({ '8630.T': true, 'ZURN.SW': true, 'SREN.SW': true, '8725.T': true, '8766.T': true, 'SLHN.SW': true, GS: true, JPM: true, MS: true, AFL: true, JEPQ: true })
  }),
  ts: Object.freeze({ tech: Object.freeze({ NET: true, NOW: true }) })
});

class ApiError extends Error {
  constructor(status, message, headers = {}) { super(message); this.status = status; this.headers = headers; }
}

function json(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Pragma': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

async function readSecret(env, name) {
  const regional = env['SECRET_' + name];
  let value;
  if (regional !== undefined) {
    if (!regional || typeof regional.get !== 'function') throw new ApiError(503, 'Project access has not been set up yet.');
    value = await regional.get();
  } else {
    value = env[name];
  }
  if (typeof value !== 'string' || !value.trim()) throw new ApiError(503, 'Project access has not been set up yet.');
  return value;
}

function bytesToHex(bytes) { return [...bytes].map(value => value.toString(16).padStart(2, '0')).join(''); }
function hexToBytes(value) {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{2})+$/.test(value)) throw new ApiError(503, 'Project access has not been set up yet.');
  return Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
}
async function digest(value) { return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', ENCODER.encode(value)))); }

function parsePasswordHash(value) {
  const parts = value.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256' || parts[1] !== '100000' || !/^[a-f0-9]{32,128}$/.test(parts[2]) || parts[2].length % 2 || !/^[a-f0-9]{64}$/.test(parts[3])) {
    throw new ApiError(503, 'Project access has not been set up yet.');
  }
  return { salt: hexToBytes(parts[2]), expected: hexToBytes(parts[3]), iterations: 100000 };
}

async function derivePassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', ENCODER.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashProjectPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const derived = await derivePassword(password, salt, 100000);
  return 'pbkdf2-sha256$100000$' + bytesToHex(salt) + '$' + bytesToHex(derived);
}

export async function verifyPassword(password, encoded) {
  if (!validPassword(password)) return false;
  if (typeof encoded !== 'string' || encoded.length > 256) throw new ApiError(503, 'Project access has not been set up yet.');
  const { salt, expected, iterations } = parsePasswordHash(encoded);
  const actual = await derivePassword(password, salt, iterations);
  // Workers exposes a native timing-resistant comparison. The standards-only
  // local adapter uses native HMAC verification rather than a JavaScript loop.
  if (typeof crypto.subtle.timingSafeEqual === 'function') return crypto.subtle.timingSafeEqual(actual, expected);
  const comparisonKey = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const signature = await crypto.subtle.sign('HMAC', comparisonKey, expected);
  return await crypto.subtle.verify('HMAC', comparisonKey, signature, actual);
}

async function verifyViaDurableObject(env, project, password, encoded) {
  const namespace = env.PASSWORD_VERIFIER;
  if (!namespace || typeof namespace.idFromName !== 'function' || typeof namespace.get !== 'function') throw new ApiError(503, 'Project access has not been set up yet.');
  const stub = namespace.get(namespace.idFromName('project:' + project));
  if (!stub || typeof stub.verify !== 'function') throw new ApiError(503, 'Project access has not been set up yet.');
  // No local fallback: an unavailable private verifier must fail closed.
  const result = await stub.verify(password, encoded);
  if (typeof result !== 'boolean') throw new ApiError(503, 'Project access is temporarily unavailable.');
  return result;
}

function assertSameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin || origin !== new URL(request.url).origin || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    throw new ApiError(403, 'This request is not allowed.');
  }
}

async function readJson(request, maximum = MAX_BODY_BYTES) {
  if (!(request.headers.get('Content-Type') || '').toLowerCase().split(';')[0].trim().endsWith('/json')) throw new ApiError(415, 'Please send JSON data.');
  const declared = request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw new ApiError(413, 'This request is too large.');
  const chunks = []; let length = 0;
  if (request.body) {
    const reader = request.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        length += value.byteLength;
        if (length > maximum) { await reader.cancel(); throw new ApiError(413, 'This request is too large.'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch (_) { throw new ApiError(400, 'Please check your input.'); }
}

function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
function inputError() { throw new ApiError(400, 'Please check your depot inputs.'); }

function normalizedDepotName(value) {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(value)) inputError();
  const name = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (!name || [...name].length > 48) inputError();
  return name;
}

function sanitizeDepotMeta(input) {
  if (!plainObject(input) || Object.keys(input).some(key => !Object.prototype.hasOwnProperty.call(BUILTIN_DEPOT_NAMES, key))) inputError();
  const result = {};
  for (const [id, meta] of Object.entries(input)) {
    if (!plainObject(meta) || Object.keys(meta).some(key => !['name', 'deleted', 'retirement'].includes(key))) inputError();
    result[id] = {};
    if (meta.name !== undefined) result[id].name = normalizedDepotName(meta.name);
    if (meta.deleted !== undefined) {
      if (typeof meta.deleted !== 'boolean') inputError();
      result[id].deleted = meta.deleted;
    }
    if (meta.retirement !== undefined) {
      if (meta.retirement !== true) inputError();
      result[id].retirement = true;
    }
  }
  return result;
}

function sanitizeDepotTrees(input) {
  if (!plainObject(input)) inputError();
  const entries = Object.entries(input);
  if (entries.length > 22 || entries.some(([depot, tree]) =>
    (!Object.hasOwn(BUILTIN_DEPOT_NAMES, depot) && !CUSTOM_DEPOT_ID.test(depot)) ||
    typeof tree !== 'string' || !DepotTrees.has(tree))) inputError();
  return Object.fromEntries(entries);
}

function sanitizeScenario(input) { return normalizeScenario(input, inputError); }

export function sanitizeProjectSettings(input, existingMetadata = {}) {
  if (!plainObject(input)) inputError();
  for (const key of Object.keys(input)) if (FORBIDDEN_KEYS.has(key)) inputError();
  // An explicit allowlist prevents settings from another project or A24 being
  // persisted accidentally; unrelated ordinary properties are discarded.
  const result = { tech: sanitizeScenario(input.tech === undefined ? {} : input.tech), value: sanitizeScenario(input.value === undefined ? {} : input.value) };
  if (input.overview !== undefined) {
    if (!plainObject(input.overview) || ![5, 10, 15, 20, 30].includes(input.overview.years)) inputError();
    result.overview = { years: input.overview.years };
  }
  if (input.depotMeta !== undefined) result.depotMeta = sanitizeDepotMeta(input.depotMeta);
  if (input.depotTrees !== undefined) result.depotTrees = sanitizeDepotTrees(input.depotTrees);
  const effectiveMeta = result.depotMeta || sanitizeDepotMeta(existingMetadata.depotMeta || {});
  const names = new Set(RESERVED_DEPOT_NAMES);
  for (const [id, fallback] of Object.entries(BUILTIN_DEPOT_NAMES)) {
    // Deleted built-ins still own their names, so restoring a depot cannot
    // introduce ambiguous navigation labels later.
    const normalizedName = (effectiveMeta[id]?.name || fallback).toLocaleLowerCase('de-DE');
    if (names.has(normalizedName)) inputError();
    names.add(normalizedName);
  }
  if (input.customDepots !== undefined) {
    if (!Array.isArray(input.customDepots) || input.customDepots.length > 20) inputError();
    const ids = new Set();
    result.customDepots = input.customDepots.map(depot => {
      if (!plainObject(depot) || Object.keys(depot).some(key => !CUSTOM_DEPOT_KEYS.has(key))) inputError();
      if (typeof depot.id !== 'string' || !CUSTOM_DEPOT_ID.test(depot.id) || ids.has(depot.id)) inputError();
      const name = normalizedDepotName(depot.name);
      const normalizedName = name.toLocaleLowerCase('de-DE');
      if (names.has(normalizedName) || typeof depot.dividends !== 'boolean') inputError();
      if (depot.retirement !== undefined && depot.retirement !== true) inputError();
      ids.add(depot.id); names.add(normalizedName);
      const result = { id: depot.id, name, dividends: depot.dividends, settings: sanitizeScenario(depot.settings) };
      if (depot.retirement === true) result.retirement = true;
      return result;
    });
  } else {
    for (const value of existingMetadata.customDepotNames || []) {
      const normalizedName = normalizedDepotName(value).toLocaleLowerCase('de-DE');
      if (names.has(normalizedName)) inputError();
      names.add(normalizedName);
    }
  }
  if (input.defaultDepot !== undefined) {
    const depot = input.defaultDepot;
    if (typeof depot !== 'string') inputError();
    const customIds = result.customDepots?.map(({ id }) => id) ?? existingMetadata.customDepotIds ?? [];
    const activeBuiltIn = Object.hasOwn(BUILTIN_DEPOT_NAMES, depot) && effectiveMeta[depot]?.deleted !== true;
    if (depot !== 'overview' && !activeBuiltIn && !customIds.includes(depot)) inputError();
    result.defaultDepot = depot;
  }
  return result;
}

async function ensureSchema(db) {
  if (!db || typeof db.prepare !== 'function' || typeof db.batch !== 'function') throw new ApiError(503, 'Project storage has not been set up yet.');
  if (!schemaPromises.has(db)) {
    const promise = db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS project_accounts (project TEXT PRIMARY KEY CHECK(project IN ('floyd','ts')), username TEXT NOT NULL COLLATE NOCASE UNIQUE, email TEXT NOT NULL DEFAULT '', background TEXT, font TEXT, password_hash TEXT)"),
      db.prepare("INSERT OR IGNORE INTO project_accounts(project,username) VALUES ('floyd','Floyd'),('ts','TS')"),
      db.prepare('CREATE TABLE IF NOT EXISTS project_recovery (project TEXT PRIMARY KEY, verified_email TEXT, verify_hash TEXT UNIQUE, verify_until INTEGER, reset_hash TEXT UNIQUE, reset_until INTEGER, reset_version TEXT, verify_sent INTEGER, reset_sent INTEGER)'),
      db.prepare('CREATE TRIGGER IF NOT EXISTS project_recovery_email_changed AFTER UPDATE OF email ON project_accounts WHEN OLD.email IS NOT NEW.email BEGIN DELETE FROM project_recovery WHERE project=NEW.project; END'),
      db.prepare('CREATE TRIGGER IF NOT EXISTS project_recovery_password_changed AFTER UPDATE OF password_hash ON project_accounts WHEN OLD.password_hash IS NOT NEW.password_hash BEGIN UPDATE project_recovery SET verify_hash=NULL,reset_hash=NULL,reset_version=NULL WHERE project=NEW.project; END'),
      db.prepare("CREATE TABLE IF NOT EXISTS project_states (project TEXT PRIMARY KEY CHECK(project IN ('floyd','ts')), revision INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL, updated_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS project_purchases (project TEXT NOT NULL CHECK(project IN ('floyd','ts')), ticker TEXT NOT NULL, revision INTEGER NOT NULL, history TEXT NOT NULL, PRIMARY KEY(project,ticker))"),
      db.prepare("CREATE TABLE IF NOT EXISTS project_sessions (session_hash TEXT PRIMARY KEY, project TEXT NOT NULL CHECK(project IN ('floyd','ts')), credential_version TEXT NOT NULL, expires_at INTEGER NOT NULL)"),
      db.prepare('CREATE INDEX IF NOT EXISTS project_sessions_expiry ON project_sessions(expires_at)'),
      db.prepare('CREATE TABLE IF NOT EXISTS demo_sessions (session_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)'),
      db.prepare('CREATE INDEX IF NOT EXISTS demo_sessions_expiry ON demo_sessions(expires_at)'),
      db.prepare("CREATE TABLE IF NOT EXISTS project_login_attempts (project TEXT NOT NULL CHECK(project IN ('floyd','ts')), ip_hash TEXT NOT NULL, failures INTEGER NOT NULL, window_start INTEGER NOT NULL, PRIMARY KEY(project,ip_hash))"),
      db.prepare("CREATE TABLE IF NOT EXISTS project_state_migrations (project TEXT NOT NULL CHECK(project IN ('floyd','ts')), migration TEXT NOT NULL, applied_at INTEGER NOT NULL, PRIMARY KEY(project,migration))"),
      db.prepare('INSERT OR IGNORE INTO project_states(project,revision,settings,updated_at) VALUES(?,0,?,?)').bind('floyd', INITIAL_SETTINGS, Date.now()),
      db.prepare('INSERT OR IGNORE INTO project_states(project,revision,settings,updated_at) VALUES(?,0,?,?)').bind('ts', INITIAL_SETTINGS, Date.now())
    ]).catch(error => { schemaPromises.delete(db); throw error; });
    schemaPromises.set(db, promise);
  }
  await schemaPromises.get(db);
}

async function ensureProfileMembershipMigration(db, project) {
  const applied = await db.prepare('SELECT 1 AS applied FROM project_state_migrations WHERE project=? AND migration=?').bind(project, MEMBERSHIP_MIGRATION).first();
  if (applied) return;
  const entries = Object.entries(MEMBERSHIP_REMOVALS[project]), now = Date.now();
  // Depot names are fixed literals from MEMBERSHIP_REMOVALS, never client input.
  // The conditional UPDATE and marker INSERT share one D1 transaction. A
  // concurrent request either observes the marker or skips the UPDATE, so a
  // later catalog restoration is never overwritten by a second migration.
  const parameters = [];
  const paths = entries.map(([depot, removed]) => {
    parameters.push(JSON.stringify(removed));
    let removals = 'json(?)';
    if (project === 'floyd' && depot === 'value') {
      // Existing catalog additions also leave this depot during this one-time
      // reset. Read them inside the UPDATE so a concurrent write cannot be lost.
      // Keep their saved shares/weights and list intact for a later restoration.
      removals = `json_patch(json(?),(SELECT json_group_object(value,json('true')) FROM json_each(CASE WHEN json_type(settings,'$.value.extraTickers')='array' THEN json_extract(settings,'$.value.extraTickers') ELSE '[]' END) WHERE type='text' AND value NOT IN (${FLOYD_VALUE_MEMBERSHIP.map(() => '?').join(',')})))`;
      parameters.push(...FLOYD_VALUE_MEMBERSHIP);
    }
    return ` '$.${depot}.removed', json_patch(CASE WHEN json_type(settings,'$.${depot}.removed')='object' THEN json_extract(settings,'$.${depot}.removed') ELSE '{}' END,${removals})`;
  }).join(',');
  await db.batch([
    db.prepare(`UPDATE project_states SET settings=json_set(settings,${paths}),revision=revision+1,updated_at=? WHERE project=? AND NOT EXISTS(SELECT 1 FROM project_state_migrations WHERE project=? AND migration=?)`).bind(...parameters, now, project, project, MEMBERSHIP_MIGRATION),
    db.prepare('INSERT OR IGNORE INTO project_state_migrations(project,migration,applied_at) SELECT project,?,? FROM project_states WHERE project=?').bind(MEMBERSHIP_MIGRATION, now, project)
  ]);
}

function cookieName(project) { return '__Secure-research-' + project; }
function sessionCookie(project, token) {
  const expiry = token ? '' : '; Max-Age=0';
  return cookieName(project) + '=' + token + '; Path=/api/projects/' + project + expiry + '; HttpOnly; Secure; SameSite=Strict';
}
function berlinClockParts(timestamp) {
  return Object.fromEntries(BERLIN_CLOCK.formatToParts(timestamp)
    .filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}
function nextBerlinMidnight(now) {
  const { year, month, day } = berlinClockParts(now);
  const utcMidnight = Date.UTC(year, month - 1, day + 1);
  // Berlin's offset at 00:00 UTC is still the offset at the preceding local midnight.
  const { hour, minute } = berlinClockParts(utcMidnight);
  return utcMidnight - (hour * 60 + minute) * 60_000;
}
function readCookie(request, project) {
  const prefix = cookieName(project) + '=';
  const values = (request.headers.get('Cookie') || '').split(';').map(part => part.trim()).filter(part => part.startsWith(prefix)).map(part => part.slice(prefix.length));
  return values.length === 1 && /^[a-f0-9]{64}$/.test(values[0]) ? values[0] : null;
}
function passwordKey(project) { return project === 'floyd' ? 'FLOYD_PASSWORD_HASH' : 'TS_PASSWORD_HASH'; }

async function requireSession(request, env, project) {
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') throw new ApiError(403, 'This request is not allowed.');
  const token = readCookie(request, project);
  if (!token) throw new ApiError(401, 'Please sign in.');
  const sessionHash = await digest(token);
  const session = await env.DB.prepare('SELECT project,credential_version,expires_at FROM project_sessions WHERE session_hash=? AND project=? AND expires_at>?').bind(sessionHash, project, Date.now()).first();
  if (!session) throw new ApiError(401, 'Please sign in.');
  const account = await loadAccount(env, project);
  const encoded = await accountCredential(env, account);
  if (session.credential_version !== await digest(encoded)) {
    await env.DB.prepare('DELETE FROM project_sessions WHERE session_hash=?').bind(sessionHash).run();
    throw new ApiError(401, 'Please sign in again.');
  }
  // Old rows only stored the twelve-hour expiry. Subtracting that duration
  // recovers their issue time and also leaves midnight-aligned rows unchanged.
  const midnight = nextBerlinMidnight(session.expires_at - LEGACY_SESSION_MS);
  const expiresAt = Math.min(session.expires_at, midnight);
  const serverTime = Date.now();
  if (expiresAt <= serverTime) throw new ApiError(401, 'Please sign in.');
  return { sessionHash, expiresAt, serverTime, legacy: session.expires_at !== midnight, account, encoded };
}

async function privateFingerprint(env, scope, value) {
  const secret = await readSecret(env, 'SESSION_SECRET');
  if (secret.length < 32) throw new ApiError(503, 'Project access has not been set up yet.');
  const key = await crypto.subtle.importKey('raw', ENCODER.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, ENCODER.encode(scope + ':' + value))));
}

function attemptKey(request, env, scope) {
  return privateFingerprint(env, scope, request.headers.get('CF-Connecting-IP') || 'unknown');
}

function validPassword(value) { return typeof value === 'string' && value.length >= 1 && value.length <= 256; }
function cleanUsername(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9._-]{2,32}$/.test(name) ? name : null;
}

async function loadAccount(env, project) {
  const account = await env.DB.prepare('SELECT * FROM project_accounts WHERE project=?').bind(project).first();
  if (!account) throw new ApiError(503, 'Project access has not been set up yet.');
  return account;
}

async function accountCredential(env, account) {
  const encoded = account.password_hash ?? await readSecret(env, passwordKey(account.project));
  parsePasswordHash(encoded);
  return encoded;
}

async function recoverySender(env) {
  try {
    const from = (await readSecret(env, 'ACCOUNT_MAIL_FROM')).trim();
    const match = /^(?:[^<>\r\n]+ <)?([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>?$/.exec(from);
    if (!match || from.length > 320 || /@(?:[^@]+\.)?resend\.dev$/i.test(match[1])) return null;
    await readResendKey(env);
    return typeof env.STOCK_REQUEST_EMAIL?.send === 'function' ? from : null;
  } catch {
    return null;
  }
}

function normalizeAccountFont(font) {
  return font === 'blackstone' || font === 'eulerpool' ? 'treehouse' : font;
}

const ACCOUNT_BACKGROUNDS = ['petrol', 'taupe', 'blackforest', 'whitewillow'];

function normalizeAccountBackground(background) {
  if (ACCOUNT_BACKGROUNDS.includes(background)) return background;
  return ['light', 'purple', 'haze'].includes(background) ? 'petrol' : null;
}

async function publicAccount(env, { project, username, email, background, font }) {
  const [sender, recovery] = await Promise.all([
    recoverySender(env),
    env.DB.prepare('SELECT verified_email FROM project_recovery WHERE project=?').bind(project).first()
  ]);
  return { username, email, background: normalizeAccountBackground(background), font: normalizeAccountFont(font), emailVerified: Boolean(email && recovery?.verified_email === email), recoveryAvailable: Boolean(sender) };
}

async function countAttempt(request, env, project, scope) {
  const ipHash = await attemptKey(request, env, scope), now = Date.now(), threshold = now - ATTEMPT_WINDOW_MS;
  // The increment is atomic, so parallel attempts cannot bypass the limit.
  const attempt = await env.DB.prepare('INSERT INTO project_login_attempts(project,ip_hash,failures,window_start) VALUES(?,?,1,?) ON CONFLICT(project,ip_hash) DO UPDATE SET failures=CASE WHEN window_start<=? THEN 1 ELSE MIN(failures+1,6) END,window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END RETURNING failures,window_start').bind(project, ipHash, now, threshold, threshold).first();
  if (!attempt || attempt.failures > MAX_ATTEMPTS) {
    const wait = Math.max(1, Math.ceil(((attempt?.window_start || now) + ATTEMPT_WINDOW_MS - now) / 1000));
    throw new ApiError(429, 'Too many attempts. Please try again later.', { 'Retry-After': String(wait) });
  }
  return { ipHash, now, threshold };
}

async function loginDemo(request, env, password) {
  const bucket = 'floyd';
  const { ipHash, now } = await countAttempt(request, env, bucket, 'demo-login');
  if (password !== DEMO_PIN) throw new ApiError(401, 'Name or password is incorrect');
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = nextBerlinMidnight(now);
  const oldToken = readCookie(request, DEMO_PROJECT);
  const statements = [
    env.DB.prepare('DELETE FROM project_login_attempts WHERE project=? AND ip_hash=?').bind(bucket, ipHash),
    env.DB.prepare('DELETE FROM demo_sessions WHERE expires_at<=?').bind(now),
    env.DB.prepare('INSERT INTO demo_sessions(session_hash,expires_at) VALUES(?,?)').bind(await digest(token), expiresAt)
  ];
  if (oldToken) statements.push(env.DB.prepare('DELETE FROM demo_sessions WHERE session_hash=?').bind(await digest(oldToken)));
  await env.DB.batch(statements);
  return json({ authenticated: true, project: DEMO_PROJECT, expiresAt, serverTime: Date.now() }, 200, { 'Set-Cookie': sessionCookie(DEMO_PROJECT, token) });
}

async function requireDemoSession(request, env) {
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') throw new ApiError(403, 'This request is not allowed.');
  const token = readCookie(request, DEMO_PROJECT);
  if (!token) throw new ApiError(401, 'Please sign in.');
  await ensureSchema(env.DB);
  const now = Date.now();
  const session = await env.DB.prepare('SELECT expires_at FROM demo_sessions WHERE session_hash=? AND expires_at>?')
    .bind(await digest(token), now).first();
  if (!session) throw new ApiError(401, 'Please sign in.');
  return { authenticated: true, project: DEMO_PROJECT, expiresAt: session.expires_at, serverTime: now };
}

async function handleDemoSession(request, env, action) {
  const method = action === 'session' ? 'GET' : 'POST';
  if (request.method !== method) throw new ApiError(405, 'This method is not allowed.', { Allow: method });
  if (action === 'session') return json(await requireDemoSession(request, env));
  assertSameOrigin(request);
  const token = readCookie(request, DEMO_PROJECT);
  if (token) {
    await ensureSchema(env.DB);
    await env.DB.prepare('DELETE FROM demo_sessions WHERE session_hash=?').bind(await digest(token)).run();
  }
  return json({ authenticated: false, project: DEMO_PROJECT }, 200, { 'Set-Cookie': sessionCookie(DEMO_PROJECT, '') });
}

async function login(request, env, requestedProject = null) {
  const body = await readJson(request);
  const username = plainObject(body) ? cleanUsername(body.username) : null;
  if (!username || !validPassword(body.password)) {
    throw new ApiError(400, 'Please enter your name and password.');
  }
  if (!requestedProject && username.toLowerCase() === DEMO_USERNAME) return loginDemo(request, env, body.password);
  const bucket = 'floyd';
  const { ipHash, now, threshold } = await countAttempt(request, env, bucket, 'login');
  const account = await env.DB.prepare('SELECT * FROM project_accounts WHERE username=?').bind(username).first();
  const project = account?.project;
  const encoded = account ? await accountCredential(env, account) : 'pbkdf2-sha256$100000$' + '00'.repeat(16) + '$' + '00'.repeat(32);
  const valid = await verifyViaDurableObject(env, bucket, body.password, encoded);
  if (!valid || !account || (requestedProject && requestedProject !== project)) throw new ApiError(401, 'Name or password is incorrect');
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32))), expiresAt = nextBerlinMidnight(Date.now());
  const oldToken = readCookie(request, project);
  const statements = [
    env.DB.prepare('DELETE FROM project_login_attempts WHERE project=? AND ip_hash=?').bind(bucket, ipHash),
    env.DB.prepare('DELETE FROM project_sessions WHERE expires_at<=?').bind(now),
    env.DB.prepare('DELETE FROM project_login_attempts WHERE window_start<?').bind(threshold),
    env.DB.prepare('INSERT INTO project_sessions(session_hash,project,credential_version,expires_at) VALUES(?,?,?,?)').bind(await digest(token), project, await digest(encoded), expiresAt)
  ];
  if (oldToken) statements.push(env.DB.prepare('DELETE FROM project_sessions WHERE session_hash=? AND project=?').bind(await digest(oldToken), project));
  await env.DB.batch(statements);
  return json({ authenticated: true, project, expiresAt, serverTime: Date.now() }, 200, { 'Set-Cookie': sessionCookie(project, token) });
}

async function confirmAccountPassword(request, env, session, password) {
  const { project } = session.account;
  const { ipHash } = await countAttempt(request, env, project, project + ':account');
  if (!await verifyViaDurableObject(env, project, password, session.encoded)) throw new ApiError(401, 'The current password is incorrect.');
  await env.DB.prepare('DELETE FROM project_login_attempts WHERE project=? AND ip_hash=?').bind(project, ipHash).run();
}

async function updateAccount(request, env, session) {
  const { account } = session, body = await readJson(request);
  if (!plainObject(body)) inputError();
  const username = cleanUsername(body.username);
  const fontProvided = Object.hasOwn(body, 'font');
  const font = fontProvided ? normalizeAccountFont(body.font) : null;
  const backgroundProvided = Object.hasOwn(body, 'background');
  const background = normalizeAccountBackground(body.background);
  const allowedFont = fontProvided ? ['treehouse', 'clove'].includes(font) : account.project === 'floyd';
  const email = typeof body.email === 'string' ? body.email.trim() : null;
  if (!username || username.toLowerCase() === DEMO_USERNAME || email === null || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      (backgroundProvided && !background) || !allowedFont) {
    throw new ApiError(400, 'Please check your name, email and display preferences.');
  }
  if (username !== account.username || email !== account.email) {
    await confirmAccountPassword(request, env, session, body.currentPassword);
  }
  const saved = await env.DB.prepare(`UPDATE OR IGNORE project_accounts SET username=?,email=?,background=COALESCE(?,background),font=COALESCE(?,font)
    WHERE project=? AND password_hash IS ? AND username=? COLLATE BINARY AND email=? RETURNING project,username,email,background,font`)
    .bind(username, email, background, font, account.project, account.password_hash, account.username, account.email).first();
  if (!saved) throw new ApiError(409, 'This name is taken or the account has changed. Please reopen your account settings.');
  return json({ account: await publicAccount(env, saved) });
}

async function updateAccountTheme(request, env, { account }) {
  const body = await readJson(request);
  if (!plainObject(body) || Object.keys(body).length !== 1 || !ACCOUNT_BACKGROUNDS.includes(body.background)) {
    throw new ApiError(400, 'Please choose a valid theme.');
  }
  const saved = await env.DB.prepare('UPDATE project_accounts SET background=? WHERE project=? AND password_hash IS ? RETURNING background')
    .bind(body.background, account.project, account.password_hash).first();
  if (!saved) throw new ApiError(409, 'The account has changed. Please reopen your account settings.');
  return json({ background: saved.background });
}

async function deriveNewCredential(env, project, password) {
  const namespace = env.PASSWORD_VERIFIER;
  const encoded = await namespace.get(namespace.idFromName('project:' + project)).hash(password);
  parsePasswordHash(encoded);
  return encoded;
}

async function changeAccountPassword(request, env, session) {
  const body = await readJson(request);
  if (!plainObject(body) || !validPassword(body.newPassword) || body.newPassword.length < 15 || body.newPassword === body.currentPassword) {
    throw new ApiError(400, 'Please choose a different password with at least 15 characters.');
  }
  await confirmAccountPassword(request, env, session, body.currentPassword);
  const { project, password_hash } = session.account;
  const encoded = await deriveNewCredential(env, project, body.newPassword);
  const saved = await env.DB.prepare('UPDATE project_accounts SET password_hash=? WHERE project=? AND password_hash IS ? RETURNING project')
    .bind(encoded, project, password_hash).first();
  if (!saved) throw new ApiError(409, 'Passwort inzwischen geändert. Please sign in again.');
  // The changed credential version invalidates all existing sessions on their next request.
  return json({ authenticated: false, project }, 200, { 'Set-Cookie': sessionCookie(project, '') });
}

function deliverRecoveryMail(env, from, to, subject, text, idempotencyKey) {
  return env.STOCK_REQUEST_EMAIL.send({ from, to, subject, text, idempotencyKey });
}

async function issueRecoveryLink(env, from, account, purpose) {
  const { project, email, password_hash } = account;
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await digest(token), now = Date.now(), until = now + RECOVERY_MS;
  const coalesceTime = now - RECOVERY_MAIL_INTERVAL_MS;
  const verify = purpose === 'verify';
  const version = verify ? null : await digest(await accountCredential(env, account));
  const statement = verify
    ? env.DB.prepare(`INSERT INTO project_recovery(project,verify_hash,verify_until,verify_sent)
        SELECT project,?,?,? FROM project_accounts WHERE project=? AND email=? AND password_hash IS ?
        ON CONFLICT(project) DO UPDATE SET verify_hash=excluded.verify_hash,verify_until=excluded.verify_until,verify_sent=excluded.verify_sent
        WHERE verified_email IS NOT ? AND COALESCE(verify_sent,0)<=? RETURNING project`)
        .bind(hash, until, now, project, email, password_hash, email, coalesceTime)
    : env.DB.prepare(`UPDATE project_recovery SET reset_hash=?,reset_until=?,reset_sent=?,reset_version=?
        WHERE project=? AND verified_email=? AND COALESCE(reset_sent,0)<=? AND (reset_hash IS NULL OR reset_until<=?)
        AND EXISTS(SELECT 1 FROM project_accounts WHERE project=? AND email=? AND password_hash IS ?) RETURNING project`)
        .bind(hash, until, now, version, project, email, coalesceTime, now, project, email, password_hash);
  if (!await statement.first()) return;
  const action = verify ? 'E-Mail bestätigen' : 'Passwort zurücksetzen';
  const link = RECOVERY_ORIGIN + '/#' + purpose + '=' + token;
  try {
    await deliverRecoveryMail(env, from, email, 'Treehouse Capital · ' + action,
      action + ':\n' + link + '\n\nDer Link ist 30 Minuten gültig und kann einmal verwendet werden.', 'account-' + purpose + '-' + hash);
  } catch {
    // Keep retries fenced to this request. A newer challenge must survive a delayed failure.
    const clear = verify
      ? 'UPDATE project_recovery SET verify_hash=NULL,verify_sent=NULL WHERE project=? AND verify_hash=?'
      : 'UPDATE project_recovery SET reset_hash=NULL,reset_sent=NULL WHERE project=? AND reset_hash=?';
    await env.DB.prepare(clear).bind(project, hash).run();
    throw new ApiError(503, 'The email could not be sent right now.');
  }
}

async function requestEmailVerification(request, env, session) {
  const sender = await recoverySender(env);
  if (!sender) throw new ApiError(503, 'Email delivery has not been set up yet.');
  if (!session.account.email) throw new ApiError(400, 'Please save an email address first.');
  await countAttempt(request, env, session.account.project, 'verify-request');
  await issueRecoveryLink(env, sender, session.account, 'verify');
  return json({ accepted: true }, 202);
}

async function sendPasswordReset(request, env, context, username) {
  await countAttempt(request, env, 'floyd', 'reset-request');
  const sender = await recoverySender(env);
  if (!sender) throw new ApiError(503, 'Email delivery has not been set up yet.');
  const task = (async () => {
    const account = await env.DB.prepare(`SELECT a.* FROM project_accounts a JOIN project_recovery r
      ON a.project=r.project AND a.email=r.verified_email WHERE a.username=?`).bind(cleanUsername(username)).first();
    if (account) await issueRecoveryLink(env, sender, account, 'reset');
  })().catch(() => { console.warn('Account recovery email unavailable'); });
  if (context?.waitUntil) context.waitUntil(task);
  else await task;
  return json({ accepted: true }, 202);
}

async function completeRecovery(request, env, context, action, body) {
  await countAttempt(request, env, 'floyd', 'recovery-complete');
  const invalid = () => new ApiError(400, 'This link is invalid or has expired.');
  if (typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) throw invalid();
  const hash = await digest(body.token);
  if (action === 'verify-email') {
    const saved = await env.DB.prepare(`UPDATE project_recovery SET
      verified_email=(SELECT email FROM project_accounts WHERE project=project_recovery.project),verify_hash=NULL
      WHERE verify_hash=? AND verify_until>? RETURNING project`).bind(hash, Date.now()).first();
    if (!saved) throw invalid();
    return json({ verified: true });
  }
  if (!validPassword(body.newPassword) || body.newPassword.length < 15) {
    throw new ApiError(400, 'Please choose a password with at least 15 characters.');
  }
  const account = await env.DB.prepare(`SELECT a.*,r.reset_version FROM project_accounts a JOIN project_recovery r
    ON a.project=r.project AND a.email=r.verified_email WHERE r.reset_hash=? AND r.reset_until>?`).bind(hash, Date.now()).first();
  if (!account || account.reset_version !== await digest(await accountCredential(env, account))) throw invalid();
  const encoded = await deriveNewCredential(env, account.project, body.newPassword);
  // The password update and trigger that consumes the token are one SQLite operation.
  const saved = await env.DB.prepare(`UPDATE project_accounts SET password_hash=? WHERE project=? AND password_hash IS ? AND email=?
    AND EXISTS(SELECT 1 FROM project_recovery WHERE project=? AND reset_hash=? AND reset_until>?) RETURNING project`)
    .bind(encoded, account.project, account.password_hash, account.email, account.project, hash, Date.now()).first();
  if (!saved) throw invalid();
  const notice = (async () => {
    const sender = await recoverySender(env);
    if (sender) await deliverRecoveryMail(env, sender, account.email, 'Treehouse Capital · Passwort geändert',
      'Dein Passwort wurde zurückgesetzt. Falls du das nicht warst, melde dich beim Betreiber von Treehouse Capital.', 'account-reset-confirmed-' + hash);
  })().catch(() => { console.warn('Account recovery notification unavailable'); });
  if (context?.waitUntil) context.waitUntil(notice);
  else await notice;
  return json({ reset: true }, 200, { 'Set-Cookie': sessionCookie(account.project, '') });
}

async function stateResponse(env, project) {
  const row = await env.DB.prepare('SELECT revision,settings FROM project_states WHERE project=?').bind(project).first();
  if (!row) throw new ApiError(503, 'Project storage is unavailable.');
  return json({ project, revision: row.revision, settings: JSON.parse(row.settings) }, 200, { ETag: '"' + row.revision + '"' });
}

const purchaseDecimal = new Intl.NumberFormat('de-DE', { useGrouping: false, maximumSignificantDigits: 21 });

function convertTransferPurchases(previous, trades, replacements) {
  const transfers = trades.filter(trade => trade.type === 'transfer').sort((a, b) => a.id - b.id);
  const transfersById = new Map(transfers.map(trade => [trade.id, trade]));
  const conversions = new Map();
  for (const replacement of replacements) {
    if (!plainObject(replacement)) inputError();
    const {id, date, amount} = replacement;
    const original = transfersById.get(id);
    if (!original || conversions.has(id) || typeof date !== 'string' || purchaseTools.parseDate(date) !== date ||
        date > new Date().toISOString().slice(0, 10) || !Number.isFinite(amount) || amount <= 0 ||
        original.amount !== null && amount !== original.amount) inputError();
    conversions.set(id, {date, amount});
  }
  let nextTransfer = 0;
  const buys = previous.buys.replace(/^[^\r\n]*;transfer[^\S\r\n]*$/gm, line => {
    const original = transfers[nextTransfer++];
    if (!original) inputError();
    const replacement = conversions.get(original.id);
    if (!replacement) return line;
    const [originalPrice, shares, originalAmount] = line.trim().split(';');
    const cost = original.amount === null ? purchaseDecimal.format(replacement.amount) : originalAmount;
    const price = original.price === null ? purchaseDecimal.format(replacement.amount / original.shares) : originalPrice;
    return [price, shares, cost, replacement.date, 'historical'].join(';');
  });
  if (nextTransfer !== transfers.length) inputError();
  let updated;
  try { updated = purchaseTools.reviewTrades(buys, { rows: [] }); }
  catch (_) { inputError(); }
  const byId = new Map(updated.map(trade => [trade.id, trade]));
  const purchaseIds = new Map(trades.map(trade => [trade.storageId, byId.get(trade.id).storageId]));
  const ratings = Object.fromEntries(Object.entries(previous.ratings).map(([id, value]) => [purchaseIds.get(id) ?? id, value]));
  const transferOrigins = (previous.transferOrigins ?? []).map(origin => ({
    ...origin, purchaseId: purchaseIds.get(origin.purchaseId) ?? origin.purchaseId
  }));
  for (const id of conversions.keys()) {
    const {date, shares, price, amount} = transfersById.get(id);
    transferOrigins.push({purchaseId: byId.get(id).storageId, date, shares, price, amount});
  }
  return {buys, ratings, transferOrigins};
}

async function handleProjectPurchases(request, db, project, ticker, depot) {
  const prefix=depot==='tech' ? '' : depot+':';
  if (request.method === 'GET') {
    const { results } = await db.prepare('SELECT ticker,revision,history FROM project_purchases WHERE project=?').bind(project).all();
    const scoped=results.filter(row=>prefix ? row.ticker.startsWith(prefix) : !row.ticker.includes(':'));
    return json({ histories: Object.fromEntries(scoped.map(row=>[row.ticker.slice(prefix.length),{ revision:row.revision,...JSON.parse(row.history) }])) });
  }
  const header = request.headers.get('If-Match') ?? '';
  const revision = Number(header);
  if (!/^\d+$/.test(header) || !Number.isSafeInteger(revision)) throw new ApiError(428, 'Please reload your purchase history.');
  const history = await readJson(request, MAX_SETTINGS_BODY_BYTES);
  if (!plainObject(history) || typeof history.buys !== 'string' || !plainObject(history.ratings)) inputError();
  const historyOnly = history.historyOnly === true;
  const changesHolding = history.depotRevision !== undefined;
  const convertsTransfers = history.transferPurchases !== undefined;
  if ((history.historyOnly !== undefined && !historyOnly) || (historyOnly && changesHolding)) inputError();
  if (convertsTransfers && (historyOnly || changesHolding || !Array.isArray(history.transferPurchases) ||
      !history.transferPurchases.length || history.transferPurchases.length > 10000)) inputError();
  let trades;
  try { trades = purchaseTools.reviewTrades(history.buys, { rows: [] }); }
  catch (_) { inputError(); }
  if (trades.length > 10000) inputError();
  const tradeIds = new Set(trades.filter(trade=>trade.type!=='transfer').map(trade=>trade.storageId));
  const ratings = Object.fromEntries(Object.entries(history.ratings).filter(([id, rating])=>
    tradeIds.has(id) && plainObject(rating) && purchaseTools.ratedKeys.includes(rating.key) &&
    typeof rating.comment === 'string' && rating.comment.length <= 1000
  ).map(([id,{ key, comment }])=>[id,{ key, comment }]));
  const key=prefix+ticker;
  const previous=await db.prepare('SELECT revision,history FROM project_purchases WHERE project=? AND ticker=?').bind(project,key).first();
  if((previous?.revision ?? 0)!==revision) throw new ApiError(409,'The purchase history has changed.');
  const previousHistory=previous ? JSON.parse(previous.history) : {buys:'',ratings:{}};
  const saved=previousHistory.buys.trim();
  let storedHistory={buys:history.buys,ratings:historyOnly ? previousHistory.ratings : ratings,
    ...(previousHistory.transferOrigins ? {transferOrigins:previousHistory.transferOrigins} : {})};

  if (historyOnly || changesHolding || convertsTransfers) {
    if (changesHolding && (!Number.isSafeInteger(history.depotRevision) || history.depotRevision<0)) inputError();
    const state=await db.prepare('SELECT revision,settings FROM project_states WHERE project=?').bind(project).first();
    if(!state || (changesHolding && state.revision!==history.depotRevision)) throw new ApiError(409,'This depot has changed. Please reload it.');
    const settings=JSON.parse(state.settings);
    const scenario=depot==='tech'||depot==='value'
      ? settings.depotMeta?.[depot]?.deleted ? null : settings[depot]
      : settings.customDepots?.find(item=>item.id===depot)?.settings;
    if(!scenario) throw new ApiError(404,'Depot not found.');
    let additions;
    if (convertsTransfers) {
      if (!previous || history.buys !== previousHistory.buys) throw new ApiError(409,'The purchase history has changed.');
      const currentShares=scenario.shares?.[ticker];
      const recordedShares=trades.reduce((sum,trade)=>sum+trade.shares,0);
      if (!(currentShares>0) || scenario.removed?.[ticker] || scenario.allocationMode!=='shares' ||
          trades.some(trade=>!trade.historical) ||
          Math.abs(recordedShares-currentShares)>Math.max(1e-8,currentShares*Number.EPSILON*trades.length)) {
        throw new ApiError(400,'Enter current shares matching this position’s entire imported history before converting transfers.');
      }
      storedHistory = convertTransferPurchases(previousHistory, trades, history.transferPurchases);
    } else {
      if(saved && !history.buys.startsWith(saved+'\n')) inputError();
      try { additions=purchaseTools.parseTrades(history.buys.slice(saved ? saved.length+1 : 0)); }
      catch (_) { inputError(); }
      if(!additions.length || additions.some(trade=>Boolean(trade.historical)!==historyOnly)) inputError();
    }
    const payload=JSON.stringify(storedHistory);
    const purchase=revision===0
      ? db.prepare('INSERT OR IGNORE INTO project_purchases(project,ticker,revision,history) SELECT ?,?,1,? FROM project_states WHERE project=? AND revision=?')
        .bind(project,key,payload,project,state.revision)
      : db.prepare('UPDATE project_purchases SET history=?,revision=revision+1 WHERE project=? AND ticker=? AND revision=? AND EXISTS(SELECT 1 FROM project_states WHERE project=? AND revision=?)')
        .bind(payload,project,key,revision,project,state.revision);
    if (convertsTransfers) {
      const written=await purchase.run();
      if(!written.meta.changes) throw new ApiError(409,'This depot or purchase history has changed. Please reload it.');
      return json({revision:revision+1,...storedHistory});
    }
    if (historyOnly) {
      const currentShares=scenario.shares?.[ticker];
      if(!(currentShares>0) || scenario.removed?.[ticker]) throw new ApiError(400,'Enter current shares for this position before importing its history.');
      // Only imported lots are guaranteed to use the current share basis.
      const recordedShares=trades.reduce((sum,trade)=>sum+(trade.historical ? trade.shares : 0),0);
      if(recordedShares-currentShares>Math.max(1e-8,currentShares*Number.EPSILON*trades.length)) {
        throw new ApiError(400,'The share count in the history exceeds the current position.');
      }
      const written=await purchase.run();
      if(!written.meta.changes) throw new ApiError(409,'This depot or purchase history has changed. Please reload it.');
      return json({revision:revision+1,...JSON.parse(payload)});
    }
    try {
      const initial=purchaseTools.parseTrades(saved).reduce((sum,trade)=>sum+trade.shares,0);
      purchaseTools.addHoldingShares(scenario,ticker,additions.reduce((sum,trade)=>sum+trade.shares,0),initial);
      sanitizeScenario(scenario);
    } catch { inputError(); }
    // Both statements run in the same D1 transaction. The state CAS guards
    // the purchase write, and the state changes only after that write succeeds.
    const [written,holding]=await db.batch([purchase,db.prepare('UPDATE project_states SET settings=?,revision=revision+1,updated_at=? WHERE project=? AND revision=? AND changes()=1')
      .bind(JSON.stringify(settings),Date.now(),project,state.revision)]);
    if(!written.meta.changes || !holding.meta.changes) throw new ApiError(409,'This depot has changed. Please reload it.');
    return json({ revision:revision+1,...JSON.parse(payload),state:{project,settings,revision:state.revision+1} });
  }
  // Rating updates and legacy imports must retain the existing historical rows.
  const historicalIds=rows=>rows.filter(trade=>trade.historical).map(trade=>trade.storageId).sort();
  if(JSON.stringify(historicalIds(trades))!==JSON.stringify(historicalIds(purchaseTools.reviewTrades(saved,{rows:[]})))) inputError();
  const payload=JSON.stringify(storedHistory);
  const result = revision === 0
    ? await db.prepare('INSERT OR IGNORE INTO project_purchases(project,ticker,revision,history) VALUES(?,?,1,?)').bind(project,key,payload).run()
    : await db.prepare('UPDATE project_purchases SET history=?,revision=revision+1 WHERE project=? AND ticker=? AND revision=?').bind(payload,project,key,revision).run();
  if (!result.meta.changes) throw new ApiError(409, 'The purchase history has changed.');
  return json({ revision:revision+1, ...JSON.parse(payload) });
}

const CONTACT_EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u;
const CONTACT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const CONTACT_WINDOW_MS = 86400000;

async function sendContactRequest(request, env) {
  const input = await readJson(request, 2048);
  const name = typeof input?.name === 'string' ? input.name.normalize('NFKC').trim() : '';
  const email = typeof input?.email === 'string' ? input.email.trim() : '';
  const id = input?.requestId;
  if (!plainObject(input) || !name || [...name].length > 100 || /[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(name)
      || email.length > 254 || !CONTACT_EMAIL.test(email) || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(email)
      || typeof id !== 'string' || !CONTACT_ID.test(id)) {
    throw new ApiError(400, 'Please check your name and email address.');
  }

  const unavailable = 'We could not send your request. Please try again.';
  const requestId = id.toLowerCase();
  const normalizedName = name.replace(/\s+/gu, ' ').toLowerCase();
  const [ipHash, nameKey, emailKey, payloadKey] = await Promise.all([
    attemptKey(request, env, 'contact-request'),
    privateFingerprint(env, 'contact-name', normalizedName),
    privateFingerprint(env, 'contact-email', email.toLowerCase()),
    privateFingerprint(env, 'contact-mail-payload', JSON.stringify([name, email]))
  ]).catch(() => { throw new ApiError(503, unavailable); });

  const db = env.DB;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS contact_mail_attempts (ip_hash TEXT NOT NULL, created_at INTEGER NOT NULL)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS contact_mail_receipts (
      id TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE, email_key TEXT NOT NULL UNIQUE,
      payload_key TEXT NOT NULL, created_at INTEGER NOT NULL, lease_until INTEGER NOT NULL, sent_at INTEGER
    )`)
  ]);
  const now = Date.now(), cutoff = now - CONTACT_WINDOW_MS, lease = now + 60000;
  const [, admitted] = await db.batch([
    db.prepare('DELETE FROM contact_mail_attempts WHERE created_at<=?').bind(cutoff),
    db.prepare(`INSERT INTO contact_mail_attempts(ip_hash,created_at)
      SELECT ?,? WHERE (SELECT COUNT(*) FROM contact_mail_attempts)<30
      AND (SELECT COUNT(*) FROM contact_mail_attempts WHERE ip_hash=?)<5`).bind(ipHash, now, ipHash)
  ]);
  if (!admitted.meta.changes) throw new ApiError(429, 'Too many requests. Please try again later.');

  // Unique fingerprints reserve both identities before sending. A retry of
  // the same request reuses the provider's idempotency key.
  const [, reserved] = await db.batch([
    db.prepare('DELETE FROM contact_mail_receipts WHERE sent_at IS NULL AND created_at<=? AND lease_until<=?').bind(cutoff, now),
    db.prepare(`INSERT INTO contact_mail_receipts(id,name_key,email_key,payload_key,created_at,lease_until)
      VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(requestId, nameKey, emailKey, payloadKey, now, lease)
  ]);
  let receiptId = requestId;
  if (!reserved.meta.changes) {
    const {results} = await db.prepare(`SELECT id,name_key,email_key,payload_key,sent_at FROM contact_mail_receipts
      WHERE id=? OR name_key=? OR email_key=?`).bind(requestId, nameKey, emailKey).all();
    const samePair = results.find(row=>row.name_key === nameKey && row.email_key === emailKey);
    if (samePair?.id === requestId && samePair.sent_at != null) return json({ sent: true });
    if (results.some(row=>row.sent_at != null && (row.name_key === nameKey || row.email_key === emailKey))) {
      return json({ duplicate: true });
    }
    // The mail provider requires the same payload when reusing an idempotency key.
    if (samePair?.payload_key !== payloadKey) throw new ApiError(503, unavailable);
    receiptId = samePair.id;
    const retry = await db.prepare(`UPDATE contact_mail_receipts SET lease_until=?
      WHERE id=? AND sent_at IS NULL AND lease_until<=?`).bind(lease, receiptId, now).run();
    if (!retry.meta.changes) throw new ApiError(503, unavailable);
  }

  try {
    const [sender, recipient] = await Promise.all([readSecret(env, 'STOCK_REQUEST_FROM'), readSecret(env, 'STOCK_REQUEST_TO')]);
    const from = sender.trim(), to = recipient.trim();
    if (from.length > 320 || /[\r\n]/.test(from) || !CONTACT_EMAIL.test(to)) throw new Error('configuration_unavailable');
    const delivery = await env.STOCK_REQUEST_EMAIL.send({
      from, to, replyTo: email,
      subject: 'Treehouse Capital · Get to Know Us',
      text: `Neue Kontaktanfrage über Treehouse Capital\n\nName: ${name}\nE-Mail-Adresse: ${email}`,
      idempotencyKey: 'contact-request-' + receiptId
    });
    if (delivery?.accepted !== true) throw new Error('provider_rejected');
  } catch {
    await db.prepare('UPDATE contact_mail_receipts SET lease_until=0 WHERE id=? AND lease_until=? AND sent_at IS NULL')
      .bind(receiptId, lease).run();
    throw new ApiError(503, unavailable);
  }
  await db.prepare('UPDATE contact_mail_receipts SET sent_at=?,lease_until=0 WHERE id=? AND sent_at IS NULL')
    .bind(Date.now(), receiptId).run();
  return json({ sent: true }, 201);
}

/** Return null for routes outside this API so the caller can serve assets. */
export const FAIR_VALUE_CRON = '0 20,21 * * *';

export async function scheduleProjectFairValue(env, now = Date.now()) {
  if (env.FAIR_VALUE_STORAGE_ALLOWED !== 'true') return { outcome: 'storage-not-enabled' };
  if (BERLIN_CLOCK.formatToParts(now).find(part=>part.type==='hour')?.value!=='22') return { outcome: 'outside-window' };
  const token = await readSecret(env, 'EULERPOOL_API_KEY').catch(()=>null);
  if (!token) return { outcome: 'not-configured' };
  await ensureSchema(env.DB);
  const [state, response] = await Promise.all([
    env.DB.prepare('SELECT settings FROM project_states WHERE project = ?').bind('floyd').first(),
    fetch('https://floydshot.github.io/research-studio/data.json', { signal: AbortSignal.timeout(8000) })
  ]);
  if (!response.ok || !state?.settings) return { outcome: 'shopping-data-unavailable' };
  const entries = buildFairValuePilotEntries(await response.json(), JSON.parse(state.settings), now);
  return runFairValueSchedule(env, {now,token,entries});
}

export async function handleProjectApi(request, env, context, researchIsins, shoppingListings = []) {
  const pathname = new URL(request.url).pathname;
  if (pathname !== '/api/projects' && !pathname.startsWith('/api/projects/')) return null;
  try {
    if (pathname === '/api/projects' || pathname === '/api/projects/') {
      if (request.method !== 'GET') throw new ApiError(405, 'This method is not allowed.', { Allow: 'GET' });
      return json({ projects: [] });
    }
    if (pathname === '/api/projects/news-market-refresh') return await handleNewsMarketRefresh(request, env);
    if (pathname === '/api/projects/news-issuer-refresh') return await handleNewsDepotRefresh(request, env);
    if (pathname === '/api/projects/stock-research') return await handleStockResearch(request, env);
    const newsRoute = /^\/api\/projects\/([a-z0-9-]+)\/news(?:\/(watchlist)|\/context\/([a-z-]+)|\/index\/([a-z0-9-]+)|\/(article))?$/.exec(pathname);
    if (newsRoute && (newsRoute[1] === DEMO_PROJECT || PRIVATE_PROJECTS.has(newsRoute[1]))) {
      const [,project,watchlist,section,index,article] = newsRoute;
      const method = watchlist || section ? 'POST' : 'GET';
      if (request.method !== method) throw new ApiError(405, 'This method is not allowed.', { Allow: method });
      if (method === 'POST') assertSameOrigin(request);
      if (project === DEMO_PROJECT) await requireDemoSession(request, env);
      else {
        await ensureSchema(env.DB);
        await requireSession(request, env, project);
      }
      try {
        if (method === 'POST') {
          if (watchlist) {
            const identifier = new URL(request.url).searchParams.get('identifier');
            if (!identifier) {
              const {holdings,language} = await readJson(request, 16384);
              return json(await readNewsDepotSnapshot(env.DB, { holdings, language }));
            }
            if (project === DEMO_PROJECT) throw new ApiError(403, 'This dataset requires a member project.');
            const token = await readSecret(env, 'EULERPOOL_API_KEY').catch(() => null);
            return json(await loadNewsWatchlist(env.DB, { token, identifier }));
          }
          if (section === 'market-public') return json(await readNewsMarketBoard(env.DB));
          const isPublicDataset = section === 'yield-curve';
          if (project === DEMO_PROJECT && !isPublicDataset) throw new ApiError(403, 'This dataset requires a member project.');
          const token = isPublicDataset ? null : await readSecret(env, 'EULERPOOL_API_KEY').catch(() => null);
          return json(await readNewsContext(env.DB, section, { token }));
        }
        if (index) return json(await readIndexHeatmap(env.DB,index));
        if (article) {
          const key = newsArticleKey(new URL(request.url).searchParams.get('url'));
          if (!key) throw new ApiError(400, 'Enter a valid article URL.');
          const entry = await readNewsWireArticle(env.DB, key) ?? await readNewsDepotArticle(env.DB, key);
          if (!entry) throw new ApiError(404, 'Article is no longer available.');
          return json(entry);
        }
        return json(await readNewsWire(env.DB, new URL(request.url).searchParams.get('language') ?? 'de'));
      } catch (error) {
        if (!(error instanceof NewsFeedError)) throw error;
        const headers = error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : undefined;
        throw new ApiError(error.status, error.message, headers);
      }
    }
    if (pathname === '/api/projects/floyd/shopping/eulerpool') {
      if (request.method !== 'GET') throw new ApiError(405, 'This method is not allowed.', { Allow: 'GET' });
      await ensureSchema(env.DB);
      await requireSession(request, env, 'floyd');
      return json(await readShoppingFairValues(env, shoppingListings));
    }
    const deepResearchRoute = /^\/api\/projects\/([a-z0-9-]+)\/deep-research\/([^/]+)(\/valuation)?$/.exec(pathname);
    if (deepResearchRoute && PRIVATE_PROJECTS.has(deepResearchRoute[1])) {
      const [,project,isin,valuation] = deepResearchRoute;
      if (!['GET','POST'].includes(request.method)) throw new ApiError(405, 'This method is not allowed.', { Allow: 'GET, POST' });
      if (request.method === 'POST') assertSameOrigin(request);
      await ensureSchema(env.DB);
      await requireSession(request, env, project);
      if (!validResearchIsin(isin)) throw new ApiError(400, 'Enter a valid ISIN.');
      const kind = valuation ? 'valuation' : 'rating';
      if (valuation ? !researchIsins?.has(isin) : !isDeepResearchPilotIsin(isin)) throw new ApiError(404, 'This security has no matching Eulerpool Research profile.');
      if (request.method === 'GET') return json(await readFairValue(env,isin,{kind}));
      const token = await readSecret(env, 'EULERPOOL_API_KEY').catch(() => null);
      return json(await refreshFairValue(env,isin,{token,kind}));
    }
    const demoRoute = /^\/api\/projects\/open\/(session|logout)$/.exec(pathname);
    if (demoRoute) return await handleDemoSession(request, env, demoRoute[1]);
    const stockRequestRoute = /^\/api\/projects\/(open|floyd|ts)\/stock-requests$/.exec(pathname);
    if (stockRequestRoute) {
      const project = stockRequestRoute[1];
      if (request.method==='POST') assertSameOrigin(request);
      else if (request.method!=='GET'||project==='open') throw new ApiError(405, 'This method is not allowed.', { Allow: project==='open'?'POST':'GET, POST' });
      if (project !== 'open') { await ensureSchema(env.DB); await requireSession(request, env, project); }
      return await handleStockRequests(request, env, { project, context });
    }
    if (pathname === '/api/projects/contact-requests') {
      if (request.method !== 'POST') throw new ApiError(405, 'This method is not allowed.', { Allow: 'POST' });
      assertSameOrigin(request);
      return await sendContactRequest(request, env);
    }
    if (pathname === '/api/projects/login') {
      if (request.method !== 'POST') throw new ApiError(405, 'This method is not allowed.', { Allow: 'POST' });
      assertSameOrigin(request);
      await ensureSchema(env.DB);
      return await login(request, env);
    }
    const recoveryRoute = /^\/api\/projects\/(request-reset|reset-password|verify-email)$/.exec(pathname);
    if (recoveryRoute) {
      if (request.method !== 'POST') throw new ApiError(405, 'This method is not allowed.', { Allow: 'POST' });
      assertSameOrigin(request);
      await ensureSchema(env.DB);
      const body = await readJson(request);
      if (!plainObject(body)) inputError();
      return recoveryRoute[1] === 'request-reset'
        ? await sendPasswordReset(request, env, context, body.username)
        : await completeRecovery(request, env, context, recoveryRoute[1], body);
    }
    const purchasesRoute = /^\/api\/projects\/(floyd|ts)\/purchases(?:\/([A-Z0-9][A-Z0-9.^=-]{0,29}))?$/.exec(pathname);
    if (purchasesRoute) {
      const [, project, ticker] = purchasesRoute;
      const depot=new URL(request.url).searchParams.get('depot') ?? 'tech';
      if(depot!=='tech' && depot!=='value' && !CUSTOM_DEPOT_ID.test(depot)) inputError();
      const allowed = ticker ? 'PUT' : 'GET';
      if (request.method !== allowed) throw new ApiError(405, 'This method is not allowed.', { Allow: allowed });
      if (ticker) assertSameOrigin(request);
      await ensureSchema(env.DB);
      await requireSession(request, env, project);
      return await handleProjectPurchases(request, env.DB, project, ticker,depot);
    }
    const route = /^\/api\/projects\/(floyd|ts)\/(login|session|state|logout|account|password|verify-email)$/.exec(pathname);
    if (!route || !PRIVATE_PROJECTS.has(route[1])) throw new ApiError(404, 'Project not found.');
    const [, project, action] = route;
    const allowed = action === 'account' ? ['GET', 'PUT', 'PATCH'] : action === 'state' ? ['GET', 'PUT'] : action === 'session' ? ['GET'] : ['POST'];
    if (!allowed.includes(request.method)) throw new ApiError(405, 'This method is not allowed.', { Allow: allowed.join(', ') });
    if (request.method !== 'GET') assertSameOrigin(request);
    await ensureSchema(env.DB);
    if (action === 'login') return await login(request, env, project);
    const session = await requireSession(request, env, project);
    if (action === 'account') {
      if (request.method === 'GET') return json({ account: await publicAccount(env, session.account) });
      return request.method === 'PATCH' ? await updateAccountTheme(request, env, session) : await updateAccount(request, env, session);
    }
    if (action === 'verify-email') return await requestEmailVerification(request, env, session);
    if (action === 'password') return await changeAccountPassword(request, env, session);
    if (action === 'session') {
      const headers = session.legacy ? { 'Set-Cookie': sessionCookie(project, readCookie(request, project)) } : undefined;
      const { expiresAt, serverTime } = session;
      return json({ authenticated: true, project, expiresAt, serverTime }, 200, headers);
    }
    if (action === 'logout') {
      await env.DB.prepare('DELETE FROM project_sessions WHERE session_hash=? AND project=?').bind(session.sessionHash, project).run();
      return json({ authenticated: false, project }, 200, { 'Set-Cookie': sessionCookie(project, '') });
    }
    await ensureProfileMembershipMigration(env.DB, project);
    if (request.method === 'GET') return await stateResponse(env, project);
    const match = /^(?:"(\d+)"|(\d+))$/.exec(request.headers.get('If-Match') || '');
    const expected = match ? Number(match[1] ?? match[2]) : NaN;
    if (!Number.isSafeInteger(expected) || expected < 0) throw new ApiError(428, 'Please reload the project.');
    const body = await readJson(request, MAX_SETTINGS_BODY_BYTES);
    if (!plainObject(body)) inputError();
    if (!plainObject(body.settings)) inputError();
    const depotMetaProvided = Object.prototype.hasOwnProperty.call(body.settings, 'depotMeta');
    const customDepotsProvided = Object.prototype.hasOwnProperty.call(body.settings, 'customDepots');
    let existingMetadata;
    if (!depotMetaProvided || !customDepotsProvided) {
      // Name validation needs only depot labels/flags, never shares, weights or
      // other saved scenario inputs. The final CAS still decides the write.
      const row = await env.DB.prepare(`SELECT json_extract(settings,'$.depotMeta') AS depot_meta,
        (SELECT json_group_object(json_extract(value,'$.id'),json_extract(value,'$.name')) FROM json_each(project_states.settings,'$.customDepots')) AS custom_depots
        FROM project_states WHERE project=? AND revision=?`).bind(project, expected).first();
      if (!row) throw new ApiError(409, 'This project has changed. Please reload it.');
      const customDepots = JSON.parse(row.custom_depots || '{}');
      existingMetadata = { depotMeta: JSON.parse(row.depot_meta || '{}'), customDepotNames: Object.values(customDepots), customDepotIds: Object.keys(customDepots) };
    }
    const settings = sanitizeProjectSettings(body.settings, existingMetadata);
    // Preserve optional settings omitted by older clients in the CAS UPDATE.
    // Explicitly supplied settings still replace their existing values.
    const depotTreesProvided = Object.hasOwn(settings, 'depotTrees');
    const defaultDepotProvided = Object.hasOwn(settings, 'defaultDepot');
    const techRemovedProvided = plainObject(body.settings.tech) && Object.prototype.hasOwnProperty.call(body.settings.tech, 'removed');
    const valueRemovedProvided = plainObject(body.settings.value) && Object.prototype.hasOwnProperty.call(body.settings.value, 'removed');
    const techReturnsProvided = plainObject(body.settings.tech) && Object.prototype.hasOwnProperty.call(body.settings.tech, 'returnOverrides');
    const valueReturnsProvided = plainObject(body.settings.value) && Object.prototype.hasOwnProperty.call(body.settings.value, 'returnOverrides');
    const techOverviewProvided = plainObject(body.settings.tech) && Object.prototype.hasOwnProperty.call(body.settings.tech, 'includeInOverview');
    const valueOverviewProvided = plainObject(body.settings.value) && Object.prototype.hasOwnProperty.call(body.settings.value, 'includeInOverview');
    const techProjectionProvided = settings.tech.dividendProjection !== undefined;
    const valueProjectionProvided = settings.value.dividendProjection !== undefined;
    const techGrowthProvided = settings.tech.dividendGrowthScenario !== undefined;
    const valueGrowthProvided = settings.value.dividendGrowthScenario !== undefined;
    const techDividendIncreaseProvided = Object.hasOwn(settings.tech, 'dividendGrowthPct');
    const valueDividendIncreaseProvided = Object.hasOwn(settings.value, 'dividendGrowthPct');
    const techDividendCalculationProvided = Object.hasOwn(settings.tech, 'dividendCalculation');
    const valueDividendCalculationProvided = Object.hasOwn(settings.value, 'dividendCalculation');
    const techDividendReturnBasisProvided = Object.hasOwn(settings.tech, 'dividendReturnBasis');
    const valueDividendReturnBasisProvided = Object.hasOwn(settings.value, 'dividendReturnBasis');
    const update = await env.DB.prepare(`UPDATE project_states SET settings=json_set(
      json_patch(?,CASE WHEN ? THEN '{}' WHEN json_type(settings,'$.depotMeta')='object' THEN json_object('depotMeta',json_extract(settings,'$.depotMeta')) ELSE '{}' END),
      CASE WHEN NOT ? AND json_type(settings,'$.depotTrees')='object' THEN '$.depotTrees' END,json_extract(settings,'$.depotTrees'),
      CASE WHEN NOT ? AND json_type(settings,'$.defaultDepot')='text' THEN '$.defaultDepot' END,json_extract(settings,'$.defaultDepot'),
      '$.tech.removed',json(CASE WHEN ? THEN ? ELSE COALESCE(json_extract(settings,'$.tech.removed'),'{}') END),
      '$.value.removed',json(CASE WHEN ? THEN ? ELSE COALESCE(json_extract(settings,'$.value.removed'),'{}') END),
      '$.tech.returnOverrides',json(CASE WHEN ? THEN ? ELSE COALESCE(json_extract(settings,'$.tech.returnOverrides'),'{}') END),
      '$.value.returnOverrides',json(CASE WHEN ? THEN ? ELSE COALESCE(json_extract(settings,'$.value.returnOverrides'),'{}') END),
      '$.tech.includeInOverview',json(CASE WHEN ? THEN ? WHEN json_type(settings,'$.tech.includeInOverview')='false' THEN 'false' ELSE 'true' END),
      '$.value.includeInOverview',json(CASE WHEN ? THEN ? WHEN json_type(settings,'$.value.includeInOverview')='false' THEN 'false' ELSE 'true' END),
      CASE WHEN NOT ? AND json_type(settings,'$.tech.dividendProjection')='object' THEN '$.tech.dividendProjection' END,json_extract(settings,'$.tech.dividendProjection'),
      CASE WHEN NOT ? AND json_type(settings,'$.value.dividendProjection')='object' THEN '$.value.dividendProjection' END,json_extract(settings,'$.value.dividendProjection'),
      CASE WHEN NOT ? AND json_type(settings,'$.tech.dividendGrowthScenario')='object' THEN '$.tech.dividendGrowthScenario' END,json_extract(settings,'$.tech.dividendGrowthScenario'),
      CASE WHEN NOT ? AND json_type(settings,'$.value.dividendGrowthScenario')='object' THEN '$.value.dividendGrowthScenario' END,json_extract(settings,'$.value.dividendGrowthScenario'),
      CASE WHEN NOT ? AND json_type(settings,'$.tech.dividendGrowthPct') IN ('integer','real','null') THEN '$.tech.dividendGrowthPct' END,json_extract(settings,'$.tech.dividendGrowthPct'),
      CASE WHEN NOT ? AND json_type(settings,'$.value.dividendGrowthPct') IN ('integer','real','null') THEN '$.value.dividendGrowthPct' END,json_extract(settings,'$.value.dividendGrowthPct'),
      CASE WHEN NOT ? AND json_extract(settings,'$.tech.dividendCalculation') IN ('finanzfluss','per-share') THEN '$.tech.dividendCalculation' END,json_extract(settings,'$.tech.dividendCalculation'),
      CASE WHEN NOT ? AND json_extract(settings,'$.value.dividendCalculation') IN ('finanzfluss','per-share') THEN '$.value.dividendCalculation' END,json_extract(settings,'$.value.dividendCalculation'),
      CASE WHEN NOT ? AND json_extract(settings,'$.tech.dividendReturnBasis') IN ('price','total') THEN '$.tech.dividendReturnBasis' END,json_extract(settings,'$.tech.dividendReturnBasis'),
      CASE WHEN NOT ? AND json_extract(settings,'$.value.dividendReturnBasis') IN ('price','total') THEN '$.value.dividendReturnBasis' END,json_extract(settings,'$.value.dividendReturnBasis'),
      '$.customDepots',json(CASE WHEN ? THEN ? ELSE COALESCE(json_extract(settings,'$.customDepots'),'[]') END)
      ),revision=revision+1,updated_at=? WHERE project=? AND revision=? RETURNING revision,settings`).bind(
      JSON.stringify(settings), depotMetaProvided ? 1 : 0, depotTreesProvided ? 1 : 0, defaultDepotProvided ? 1 : 0,
      techRemovedProvided ? 1 : 0, JSON.stringify(settings.tech.removed || {}),
      valueRemovedProvided ? 1 : 0, JSON.stringify(settings.value.removed || {}),
      techReturnsProvided ? 1 : 0, JSON.stringify(settings.tech.returnOverrides || {}),
      valueReturnsProvided ? 1 : 0, JSON.stringify(settings.value.returnOverrides || {}),
      techOverviewProvided ? 1 : 0, JSON.stringify(settings.tech.includeInOverview),
      valueOverviewProvided ? 1 : 0, JSON.stringify(settings.value.includeInOverview),
      techProjectionProvided ? 1 : 0, valueProjectionProvided ? 1 : 0,
      techGrowthProvided ? 1 : 0, valueGrowthProvided ? 1 : 0,
      techDividendIncreaseProvided ? 1 : 0, valueDividendIncreaseProvided ? 1 : 0,
      techDividendCalculationProvided ? 1 : 0, valueDividendCalculationProvided ? 1 : 0,
      techDividendReturnBasisProvided ? 1 : 0, valueDividendReturnBasisProvided ? 1 : 0,
      customDepotsProvided ? 1 : 0, JSON.stringify(settings.customDepots || []), Date.now(), project, expected).first();
    if (!update) throw new ApiError(409, 'This project has changed. Please reload it.');
    return json({ project, revision: update.revision, settings: JSON.parse(update.settings) }, 200, { ETag: '"' + update.revision + '"' });
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status, error.headers);
    // Do not send database errors, runtime secrets, passwords or session tokens.
    return json({ error: 'This project is temporarily unavailable. Please try again.' }, 503);
  }
}
