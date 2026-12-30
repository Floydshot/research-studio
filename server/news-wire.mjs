import { newsExcerpt, readNews } from './news.mjs';
import { newsArticleKey } from './news-watchlist.mjs';

const REFRESH_MS = 30 * 60_000;
const RETENTION_MS = 72 * 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 60_000;
const MAX_HEADLINES = 700;
const schemas = new WeakMap();
const refreshes = new WeakMap();

async function ensureSchema(db) {
  if (!schemas.has(db)) {
    const schema = db.prepare(`CREATE TABLE IF NOT EXISTS news_wire (
      id INTEGER PRIMARY KEY CHECK(id=1), fetched_at INTEGER NOT NULL, items TEXT NOT NULL
    )`).run().catch(error => {
      schemas.delete(db);
      throw error;
    });
    schemas.set(db, schema);
  }
  await schemas.get(db);
}

function recentItems(items, now) {
  return items.filter(({ publishedAt }) => {
    const stamp = Date.parse(publishedAt);
    return stamp >= now - RETENTION_MS && stamp <= now + MAX_CLOCK_SKEW_MS;
  });
}

function response(fetchedAt, items, now, stale = false) {
  return {
    language: 'en',
    fetchedAt: new Date(fetchedAt).toISOString(),
    items: recentItems(items, now).map(item => ({ ...item, source: 'Eulerpool', tickers: [] })),
    ...(stale ? { stale: true } : {})
  };
}

async function storedWire(db) {
  const row = await db.prepare('SELECT fetched_at, items FROM news_wire WHERE id=1').first();
  return row ? { fetchedAt: row.fetched_at, items: JSON.parse(row.items) } : null;
}

export async function readNewsWireArticle(db, key, { now = Date.now() } = {}) {
  await ensureSchema(db);
  const cached = await storedWire(db);
  const article = cached && recentItems(cached.items, now).find(item => newsArticleKey(item.url) === key);
  return article ? { ...article, source: 'Eulerpool' } : null;
}

function merge(old, incoming, now) {
  const byLink = new Map(old.map(item => [item.url, item]));
  for (const { title, url, category, publishedAt, summary } of incoming) {
    const excerpt = newsExcerpt(summary, title) || byLink.get(url)?.summary;
    byLink.set(url, { title, url, category, publishedAt, ...(excerpt ? { summary: excerpt } : {}) });
  }
  return recentItems([...byLink.values()], now)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, MAX_HEADLINES);
}

async function collect(db, options) {
  const { fetcher = fetch, now = Date.now } = options;
  const { items: incoming } = await readNews('en', fetcher);
  const fetchedAt = now();
  // Merge against the latest committed version so concurrent requests cannot remove articles.
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await storedWire(db);
    if (current?.fetchedAt >= fetchedAt) return response(current.fetchedAt, current.items, fetchedAt);
    const items = merge(current?.items ?? [], incoming, fetchedAt);
    const saved = await db.prepare(`
      INSERT INTO news_wire(id, fetched_at, items) VALUES(1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET fetched_at=excluded.fetched_at, items=excluded.items
      WHERE news_wire.fetched_at = ?
      RETURNING fetched_at
    `).bind(fetchedAt, JSON.stringify(items), current?.fetchedAt ?? 0).first();
    if (saved) return response(fetchedAt, items, fetchedAt);
  }
  const current = await storedWire(db);
  return current ? response(current.fetchedAt, current.items, fetchedAt) : response(fetchedAt, merge([], incoming, fetchedAt), fetchedAt);
}

export async function refreshNewsWire(db, options = {}) {
  await ensureSchema(db);
  if (!refreshes.has(db)) {
    const pending = collect(db, options).finally(() => refreshes.delete(db));
    refreshes.set(db, pending);
  }
  return refreshes.get(db);
}

export async function readNewsWire(db, language, options = {}) {
  if (language !== 'en') return readNews(language, options.fetcher);
  await ensureSchema(db);
  const now = (options.now ?? Date.now)();
  const cached = await storedWire(db);
  if (cached && cached.fetchedAt >= now - REFRESH_MS && cached.fetchedAt <= now + MAX_CLOCK_SKEW_MS) {
    return response(cached.fetchedAt, cached.items, now);
  }
  try {
    return await refreshNewsWire(db, options);
  } catch (error) {
    if (cached && cached.fetchedAt >= now - RETENTION_MS && cached.fetchedAt <= now + MAX_CLOCK_SKEW_MS) {
      return response(cached.fetchedAt, cached.items, now, true);
    }
    throw error;
  }
}
