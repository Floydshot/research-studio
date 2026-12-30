import { verifyDashboardWorkflow } from './stock-research.mjs';
import { newsExcerpt } from './news.mjs';
import { collectArticles, issuerNewsLanguage, newsArticleKey, validateNewsHoldings } from './news-watchlist.mjs';

export const NEWS_ISSUER_AUDIENCE = 'research-studio-news-issuers';
const WORKFLOW_EVENTS = ['schedule', 'workflow_dispatch', 'push'];
const MAX_SNAPSHOT_BYTES = 400_000;
const MAX_SNAPSHOT_FEEDS = 240;
const MAX_ARTICLES_PER_FEED = 8;
const MAX_UPLOAD_AGE_MS = 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 60_000;
const MAX_NEWS_AGE_MS = 60 * 86_400_000;
const DEFAULT_TTL_MINUTES = 240;
const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function ensureIssuerTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS news_issuer_headlines (
    ticker TEXT NOT NULL, language TEXT NOT NULL, generated_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL, items TEXT NOT NULL, PRIMARY KEY (ticker, language)
  )`).run();
}

function isoInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? timestamp : null;
}

function publicLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function providerImage(value) {
  const url = publicLink(value);
  return url && (url.hostname === 'yimg.com' || url.hostname.endsWith('.yimg.com')) ? url.href : '';
}

function issuerAttribution(url) {
  return { source: 'Yahoo Finance', publisher: new URL(url).hostname.replace(/^www\./, ''), category: 'Companies' };
}

function normalizeFeed(feed, generatedAt) {
  const { ticker, language, items } = feed ?? {};
  if (typeof ticker !== 'string' || !TICKER.test(ticker) || !['de', 'en'].includes(language)
      || issuerNewsLanguage(ticker, language) !== language || !Array.isArray(items) || items.length > MAX_ARTICLES_PER_FEED) return null;
  const headlines = items.map(raw => {
    const publishedAt = isoInstant(raw?.publishedAt);
    const url = publicLink(raw?.url);
    if (typeof raw?.title !== 'string' || !raw.title.trim() || raw.title.length > 320 || !url
        || publishedAt === null || publishedAt > generatedAt + 5 * MAX_CLOCK_SKEW_MS || generatedAt - publishedAt > MAX_NEWS_AGE_MS) return null;
    const summary = newsExcerpt(raw.summary, raw.title);
    return { title: raw.title, url: url.href, publishedAt: raw.publishedAt,
      providerLogo: providerImage(raw.providerLogo), image: providerImage(raw.image), ...(summary ? { summary } : {}) };
  });
  return headlines.some(item => !item) ? null : { ticker, language, items: headlines };
}

function snapshotTtl(value) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes > 0 && minutes <= DEFAULT_TTL_MINUTES ? minutes : DEFAULT_TTL_MINUTES;
}

export async function storeNewsDepotSnapshot(db, payload, { now = Date.now(), ttlMinutes } = {}) {
  const generatedAt = isoInstant(payload?.generatedAt);
  if (generatedAt === null || generatedAt > now + MAX_CLOCK_SKEW_MS || now - generatedAt > MAX_UPLOAD_AGE_MS
      || !Array.isArray(payload.feeds) || !payload.feeds.length || payload.feeds.length > MAX_SNAPSHOT_FEEDS) return null;
  const feeds = payload.feeds.map(feed => normalizeFeed(feed, generatedAt));
  if (feeds.some(feed => !feed) || new Set(feeds.map(feed => feed.ticker + ':' + feed.language)).size !== feeds.length) return null;
  const expiresAt = Math.min(generatedAt, now) + snapshotTtl(ttlMinutes) * 60_000;
  if (expiresAt <= now) return null;
  await ensureIssuerTable(db);
  const [, stored] = await db.batch([
    db.prepare('DELETE FROM news_issuer_headlines WHERE expires_at <= ?').bind(now),
    db.prepare(`INSERT INTO news_issuer_headlines(ticker,language,generated_at,expires_at,items)
      SELECT json_extract(value,'$.ticker'),json_extract(value,'$.language'),?,?,json_extract(value,'$.items') FROM json_each(?) WHERE true
      ON CONFLICT(ticker,language) DO UPDATE SET generated_at=excluded.generated_at,expires_at=excluded.expires_at,items=excluded.items
      WHERE excluded.generated_at > news_issuer_headlines.generated_at`).bind(generatedAt, expiresAt, JSON.stringify(feeds))
  ]);
  return { received: feeds.length, updated: stored.meta.changes };
}

export async function readNewsDepotSnapshot(db, { holdings, language = 'de', now = Date.now() } = {}) {
  const listings = validateNewsHoldings(holdings, language);
  await ensureIssuerTable(db);
  const symbols = listings.map(({ticker}) => ticker);
  const slots = symbols.map(() => '?').join(',');
  const { results } = await db.prepare(`SELECT ticker,language,generated_at,items FROM news_issuer_headlines
    WHERE ticker IN (${slots}) AND language IN ('en', ?) AND expires_at > ? AND generated_at <= ?`)
    .bind(...symbols, language, now, now + MAX_CLOCK_SKEW_MS).all();
  const feeds = new Map(results.map(row => [row.ticker + ':' + row.language, row]));
  const items = [];
  const unavailable = [];
  const withoutMatches = [];
  let latest = 0;
  for (const { ticker, isin } of listings) {
    const english = feeds.get(ticker + ':en');
    const preferred = feeds.get(ticker + ':' + issuerNewsLanguage(ticker, language));
    const chosen = [...new Set([preferred, english].filter(Boolean))];
    if (!chosen.length) {
      unavailable.push(ticker);
      continue;
    }
    latest = Math.max(latest, ...chosen.map(row => row.generated_at));
    const headlines = chosen.flatMap(row => JSON.parse(row.items));
    if (!headlines.length) withoutMatches.push(ticker);
    const articles = headlines.map(article => ({ ...article, ...issuerAttribution(article.url),
      sourceUrl: 'https://finance.yahoo.com/quote/' + encodeURIComponent(ticker) + '/news/', topics: ['Companies'],
      tickers: [ticker], isins: isin ? [isin] : [] }));
    items.push(...collectArticles(articles).slice(0, MAX_ARTICLES_PER_FEED));
  }
  return { fetchedAt: latest ? new Date(latest).toISOString() : null, items: collectArticles(items), attempted: listings.length,
    available: listings.length - unavailable.length, unavailable: unavailable.sort(), withoutMatches: withoutMatches.sort() };
}

export async function readNewsDepotArticle(db, key, { now = Date.now() } = {}) {
  await ensureIssuerTable(db);
  const { origin, pathname } = new URL(key);
  const { results } = await db.prepare(`SELECT item.value AS article FROM news_issuer_headlines AS feed
    CROSS JOIN json_each(feed.items) AS item
    WHERE feed.language = 'en' AND feed.expires_at > ? AND feed.generated_at <= ?
      AND instr(json_extract(item.value, '$.url'), ?) = 1
    ORDER BY json_extract(item.value, '$.publishedAt') DESC, feed.generated_at DESC`)
    .bind(now, now + MAX_CLOCK_SKEW_MS, origin + pathname).all();
  for (const { article } of results) {
    const { title, url, publishedAt, summary } = JSON.parse(article);
    if (newsArticleKey(url) === key) {
      return { title, url, publishedAt, ...issuerAttribution(url), ...(summary ? { summary } : {}) };
    }
  }
  return null;
}

async function readUpload(request) {
  const length = Number(request.headers.get('Content-Length'));
  if (!request.body || length > MAX_SNAPSHOT_BYTES) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let output = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return output + decoder.decode();
      size += value.byteLength;
      if (size > MAX_SNAPSHOT_BYTES) {
        await reader.cancel();
        return null;
      }
      output += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function handleNewsDepotRefresh(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'private, no-store' } });
  const run = await verifyDashboardWorkflow(request, { audience: NEWS_ISSUER_AUDIENCE, events: WORKFLOW_EVENTS }).catch(() => null);
  if (!run) return json({ error: 'Unauthorized' }, 401);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) return json({ error: 'Expected JSON' }, 415);
  let body;
  try { body = await readUpload(request); } catch { return json({ error: 'Invalid payload' }, 400); }
  if (body === null) return json({ error: 'Payload too large' }, 413);
  let payload;
  try { payload = JSON.parse(body); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const result = await storeNewsDepotSnapshot(env.DB, payload, { ttlMinutes: env.NEWS_ISSUER_TTL_MINUTES });
  return result ? json(result) : json({ error: 'Invalid news snapshot' }, 400);
}
