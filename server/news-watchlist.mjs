import { API_ORIGIN, NewsFeedError, berlinDay, readText, requestProvider, shiftDate } from './news.mjs';

export { NewsFeedError as NewsWatchlistError } from './news.mjs';

const MAX_ARCHIVE_ITEMS = 2000;
const MAX_COMPANY_ITEMS = 16;
const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_ARTICLE_TAGS = 40;
const IDENTIFIER = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
const PUBLISHERS = { bloomberg: 'Bloomberg', cnbc: 'CNBC', ft: 'Financial Times', wsj: 'The Wall Street Journal' };

function cleanText(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0020]+/g, ' ').trim().slice(0, limit) : '';
}

function articleLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

function articleFrom(row, identifier) {
  if (!row || typeof row !== 'object') return null;
  const title = cleanText(row.title, 320);
  const url = articleLink(identifier ? row.url : row.link);
  const timestamp = identifier ? row.publishedAt : row.ts;
  const date = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  if (!title || !url || !Number.isFinite(date)) return null;

  const publisher = cleanText(row.source, 80).toLowerCase();
  const symbols = identifier ? [identifier] : Array.isArray(row.symbols) ? row.symbols : [];
  const tags = !identifier && Array.isArray(row.tags) ? row.tags : [];
  const securityIds = [...new Set(symbols.slice(0, MAX_ARTICLE_TAGS).map(symbol => cleanText(symbol, 25).toUpperCase()))]
    .filter(symbol => IDENTIFIER.test(symbol));
  const topics = [...new Set(tags.slice(0, MAX_ARTICLE_TAGS).map(tag => cleanText(tag, 60)).filter(Boolean))];
  return {
    title, url: url.href,
    source: Object.hasOwn(PUBLISHERS, publisher) ? PUBLISHERS[publisher] : url.hostname.replace(/^www\./, ''),
    publishedAt: new Date(date).toISOString(), category: topics[0] ?? '',
    tickers: securityIds.filter(symbol => !ISIN.test(symbol)), isins: securityIds.filter(symbol => ISIN.test(symbol)),
    topics
  };
}

function normalizeArticles(rows, identifier) {
  const limit = identifier ? MAX_COMPANY_ITEMS : MAX_ARCHIVE_ITEMS;
  const articles = new Map();
  for (const row of rows.slice(0, limit)) {
    const article = articleFrom(row, identifier);
    if (!article || (!article.tickers.length && !article.isins.length)) continue;
    const previous = articles.get(article.url);
    if (!previous) {
      articles.set(article.url, article);
      continue;
    }
    const newest = previous.publishedAt >= article.publishedAt ? previous : article;
    const oldest = newest === previous ? article : previous;
    newest.tickers = [...new Set([...newest.tickers, ...oldest.tickers])].slice(0, MAX_ARTICLE_TAGS);
    newest.isins = [...new Set([...newest.isins, ...oldest.isins])].slice(0, MAX_ARTICLE_TAGS);
    newest.topics = [...new Set([...newest.topics, ...oldest.topics])].slice(0, MAX_ARTICLE_TAGS);
    newest.category = newest.topics[0] ?? '';
    articles.set(article.url, newest);
  }
  return [...articles.values()].sort((first, second) => second.publishedAt.localeCompare(first.publishedAt));
}

export async function loadNewsWatchlist(db, { token, identifier = null, now = Date.now(), fetcher = fetch } = {}) {
  if (identifier !== null) {
    identifier = typeof identifier === 'string' ? identifier.trim().toUpperCase() : '';
    if (!IDENTIFIER.test(identifier)) throw new NewsFeedError(400, 'Enter a stock ticker or ISIN.');
  }
  if (!token?.trim()) throw new NewsFeedError(503, 'The Eulerpool API key has not been configured.');

  const day = berlinDay(now);
  const scope = identifier ? 'company' : 'archive';
  // Retain only the quota claim. Headlines and requested company identifiers are not stored.
  await db.prepare('CREATE TABLE IF NOT EXISTS news_watchlist_claims (scope TEXT PRIMARY KEY, day TEXT NOT NULL)').run();
  const claim = await db.prepare(`INSERT INTO news_watchlist_claims(scope, day) VALUES(?, ?)
    ON CONFLICT(scope) DO UPDATE SET day=excluded.day WHERE news_watchlist_claims.day < excluded.day RETURNING day`)
    .bind(scope, day).first();
  if (!claim) throw new NewsFeedError(429, 'This watchlist request was already made today. Try again tomorrow (Berlin time).');

  const path = identifier ? '/api/1/news/headlines/' + encodeURIComponent(identifier) : '/api/1/news/archive';
  const url = new URL(path, API_ORIGIN);
  url.search = new URLSearchParams(identifier
    ? { limit: String(MAX_COMPANY_ITEMS), per_source: '4' }
    : { from: shiftDate(day, -3), to: day, limit: String(MAX_ARCHIVE_ITEMS) }).toString();
  const response = await requestProvider(url, { accept: 'application/json', token: token.trim(), fetcher });
  const content = await readText(response, /^application\/json(?:\s*;|$)/i, MAX_RESPONSE_BYTES);
  let rows;
  try {
    rows = JSON.parse(content);
  } catch {
    throw new NewsFeedError(502, 'Eulerpool returned unreadable watchlist data.');
  }
  if (!Array.isArray(rows)) throw new NewsFeedError(502, 'Eulerpool returned an unexpected watchlist dataset.');
  return { fetchedAt: new Date().toISOString(), items: normalizeArticles(rows, identifier) };
}
