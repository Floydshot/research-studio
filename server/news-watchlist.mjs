import { API_ORIGIN, NewsFeedError, berlinDay, readText, requestProvider } from './news.mjs';

export { NewsFeedError as NewsWatchlistError } from './news.mjs';
export const MAX_DEPOT_NEWS_HOLDINGS = 12;

const IDENTIFIER = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
const YAHOO_RSS = 'https://feeds.finance.yahoo.com/rss/2.0/headline';
const RSS_CONTENT_TYPE = /^(?:text\/xml|application\/(?:rss\+xml|xml))(?:\s*;|$)/i;
const JSON_CONTENT_TYPE = /^application\/json(?:\s*;|$)/i;
const MAX_RSS_BYTES = 192_000;
const MAX_FEED_ITEMS = 30;
const MAX_ITEMS_PER_HOLDING = 8;
const MAX_COMPANY_ITEMS = 16;
const RSS_CONCURRENCY = 4;
const RSS_DEADLINE_MS = 8500;
const RSS_FETCH_MS = 2800;
const RSS_TTL_MS = 5 * 60_000;
const MAX_PUBLIC_FEEDS = 160;
const SEEN_WITHIN_MS = 60 * 86400_000;
const rssCache = new Map();
const XML_ENTITIES = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };
const PUBLISHERS = { bloomberg: 'Bloomberg', cnbc: 'CNBC', ft: 'Financial Times', wsj: 'The Wall Street Journal' };
const ISSUER_ALIASES = {
  GOOGL: ['Google'], GOOG: ['Google'], 'MUV2.DE': ['Münchener Rück', 'Munich Re'],
  'HNR1.DE': ['Hannover Re'], 'ZURN.SW': ['Zurich'], 'D05.SI': ['DBS', 'DBS Group'],
  '8725.T': ['MS&AD'], '8766.T': ['Tokio Marine'], 'DHL.DE': ['DHL']
};

function cleanText(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0020]+/g, ' ').trim().slice(0, limit) : '';
}

function decodeXml(value) {
  return value.replace(/&(amp|apos|gt|lt|quot|#x[0-9a-f]{1,6}|#\d{1,7});/gi, (entity, code) => {
    if (!code.startsWith('#')) return XML_ENTITIES[code] ?? entity;
    const hex = code[1].toLowerCase() === 'x';
    const point = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (!(point > 0 && point <= 0x10ffff) || (point >= 0xd800 && point <= 0xdfff)) return entity;
    return String.fromCodePoint(point);
  });
}

function rssField(element, name, limit) {
  const match = new RegExp('<' + name + '(?:\\s[^>]*)?>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*?))\\s*</' + name + '\\s*>', 'i')
    .exec(element);
  return cleanText(match?.[1] ?? decodeXml(match?.[2] ?? ''), limit);
}

function articleLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function newsArticleKey(value) {
  const url = articleLink(value);
  if (!url) return null;
  url.hash = '';
  url.searchParams.delete('.tsrc');
  return url.href;
}

function imageLink(value) {
  const url = articleLink(value);
  return url && (url.hostname === 'yimg.com' || url.hostname.endsWith('.yimg.com')) ? url.href : '';
}

function parseYahooFeed(xml, ticker, now) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)
      || !/<rss(?:\s[^>]*)?>\s*<channel(?:\s[^>]*)?>[\s\S]*<\/channel\s*>\s*<\/rss\s*>\s*$/i.test(xml)) {
    throw new NewsFeedError(502, 'Yahoo Finance returned an unreadable news feed.');
  }
  // Mask XML comments and CDATA before matching row boundaries or channel fields.
  const items = xml.replace(/<!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>/g, (_, cdata) => cdata === undefined ? ''
    : cdata.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]));
  const header = items.replace(/<(item|image)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi, '');
  const channelTitle = rssField(header, 'title', 120);
  if (!channelTitle.toUpperCase().endsWith(': ' + ticker + ' NEWS')) {
    throw new NewsFeedError(502, 'Yahoo Finance returned a feed for a different listing.');
  }
  const channelImage = /<image(?:\s[^>]*)?>([\s\S]*?)<\/image\s*>/i.exec(xml)?.[1] ?? '';
  const providerLogo = imageLink(rssField(channelImage, 'url', 2048));
  const sourceUrl = 'https://finance.yahoo.com/quote/' + encodeURIComponent(ticker) + '/news/';
  const rows = [];
  for (const [, item] of items.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)) {
    if (rows.length >= MAX_FEED_ITEMS) break;
    const title = rssField(item, 'title', 320);
    const url = articleLink(rssField(item, 'link', 2048));
    const date = Date.parse(rssField(item, 'pubDate', 100));
    if (!title || !url || !Number.isFinite(date) || date > now + 5 * 60_000 || date < now - SEEN_WITHIN_MS) continue;
    const summary = rssField(item, 'description', 600);
    const media = /<media:(?:content|thumbnail)\b[^>]*\burl=(['"])([^'"<>]+)\1/i.exec(item);
    rows.push({
      title, url: url.href, source: 'Yahoo Finance', sourceUrl, providerLogo,
      publisher: url.hostname.replace(/^www\./, ''), publishedAt: new Date(date).toISOString(), category: 'Companies',
      topics: ['Companies'], summary: /<\/?[a-z][^>]*>/i.test(summary) ? '' : summary, image: imageLink(decodeXml(media?.[2] ?? ''))
    });
  }
  return rows.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

function words(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function matcher(holding) {
  const rawAliases = Array.isArray(holding.aliases) ? holding.aliases.slice(0, 6) : [];
  const names = [holding.name, ...rawAliases, ...ISSUER_ALIASES[holding.ticker] ?? []]
    .map(value => cleanText(value, 96).replace(/\s*\([^)]*\)$/, ''))
    .flatMap(value => [words(value), words(value.replace(/(?:[\s,.]+(?:ag|se|sa|inc|llc|plc|corp(?:oration)?|nv|ltd|limited|co|company)\.?)+$/i, ''))]);
  const phrases = [...new Set(names)].filter(name => name.length >= 4 || /^[A-Z]{3}$/.test(name));
  return (title, summary) => {
    const unparsed = title + ' ' + summary;
    if ([...unparsed.matchAll(/\$([A-Z][A-Z0-9.-]*)\b|\b(?:NYSE|NASDAQ|XETRA|SIX|SGX|TSE):\s*([A-Z0-9][A-Z0-9.-]*)\b/g)]
      .some(([, cash, exchange]) => (cash || exchange) === holding.ticker)) return true;
    const matched = ' ' + words(unparsed) + ' ';
    const folded = matched.toLowerCase();
    return phrases.some(phrase => /^[A-Z]{3}$/.test(phrase) ? matched.includes(' ' + phrase + ' ')
      : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(phrase) ? folded.includes(phrase.toLowerCase())
        : folded.includes(' ' + phrase.toLowerCase() + ' '));
  };
}

export function collectArticles(items) {
  const articles = new Map();
  for (const item of items) {
    const key = newsArticleKey(item.url);
    if (!key) continue;
    const previous = articles.get(key);
    if (!previous) {
      articles.set(key, item);
      continue;
    }
    const newest = previous.publishedAt >= item.publishedAt ? previous : item;
    articles.set(key, { ...newest, tickers: [...new Set([...previous.tickers, ...item.tickers])],
      isins: [...new Set([...previous.isins, ...item.isins])] });
  }
  return [...articles.values()].sort((first, second) => second.publishedAt.localeCompare(first.publishedAt));
}

export function issuerNewsLanguage(ticker, language) {
  return language === 'de' && /\.(DE|SW|F)$/.test(ticker) ? 'de' : 'en';
}

async function yahooRows(ticker, language, options) {
  const { deadline, fetcher, now } = options;
  const german = issuerNewsLanguage(ticker, language) === 'de';
  const url = new URL(YAHOO_RSS);
  url.search = new URLSearchParams({ s: ticker, region: german ? 'DE' : 'US', lang: german ? 'de-DE' : 'en-US' });
  const key = url.href;
  const useCache = fetcher === fetch;
  if (useCache) {
    const cached = rssCache.get(key);
    if (cached?.expires > now) return cached.rows;
    rssCache.delete(key);
  }
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(RSS_FETCH_MS)]);
  const response = await fetcher(key, { headers: { Accept: 'application/rss+xml, application/xml, text/xml' }, redirect: 'manual', signal });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new NewsFeedError(503, 'Yahoo Finance news is temporarily unavailable.');
  }
  const rows = parseYahooFeed(await readText(response, RSS_CONTENT_TYPE, MAX_RSS_BYTES), ticker, now);
  if (useCache) {
    if (rssCache.size >= MAX_PUBLIC_FEEDS) rssCache.delete(rssCache.keys().next().value);
    // Cache only a public, single-symbol feed. Holdings and matches never enter this cache.
    rssCache.set(key, { rows, expires: now + RSS_TTL_MS });
  }
  return rows;
}

export function validateNewsHoldings(holdings, language) {
  if (!Array.isArray(holdings) || !holdings.length || holdings.length > MAX_DEPOT_NEWS_HOLDINGS || !['de', 'en'].includes(language)) {
    throw new NewsFeedError(400, 'Send 1–12 listings and choose German or English for the news feed.');
  }
  const unique = new Map();
  for (const holding of holdings) {
    const ticker = cleanText(holding?.ticker, 25).toUpperCase();
    const isin = cleanText(holding?.isin, 13).toUpperCase();
    if (!IDENTIFIER.test(ticker) || (isin && !ISIN.test(isin))) throw new NewsFeedError(400, 'Enter a valid ticker and ISIN.');
    unique.set(ticker, { ticker, isin, name: holding.name, aliases: holding.aliases });
  }
  return [...unique.values()];
}

export async function loadDepotNews({ holdings, language = 'de', now = Date.now(), fetcher = fetch } = {}) {
  const listings = validateNewsHoldings(holdings, language);
  const items = [];
  const unavailable = [];
  const withoutMatches = [];
  const deadline = AbortSignal.timeout(RSS_DEADLINE_MS);
  for (let index = 0; index < listings.length; index += RSS_CONCURRENCY) {
    const group = listings.slice(index, index + RSS_CONCURRENCY);
    await Promise.all(group.map(async holding => {
      try {
        if (deadline.aborted) throw deadline.reason;
        const rows = await yahooRows(holding.ticker, language, { deadline, fetcher, now });
        const matches = matcher(holding);
        const scored = rows.filter(row => matches(row.title, row.summary)).slice(0, MAX_ITEMS_PER_HOLDING);
        if (!scored.length) withoutMatches.push(holding.ticker);
        for (const row of scored) items.push({ ...row, tickers: [holding.ticker], isins: holding.isin ? [holding.isin] : [] });
      } catch {
        unavailable.push(holding.ticker);
      }
    }));
  }
  return { fetchedAt: new Date(now).toISOString(), items: collectArticles(items), attempted: listings.length,
    available: listings.length - unavailable.length, unavailable: unavailable.sort(), withoutMatches: withoutMatches.sort() };
}

export async function loadNewsWatchlist(db, { token, identifier, now = Date.now(), fetcher = fetch } = {}) {
  identifier = cleanText(identifier, 25).toUpperCase();
  if (!IDENTIFIER.test(identifier)) throw new NewsFeedError(400, 'Enter a stock ticker or ISIN.');
  if (!token?.trim()) throw new NewsFeedError(503, 'The Eulerpool API key has not been configured.');

  const day = berlinDay(now);
  // Retain only the quota claim. Headlines and requested company identifiers are not stored.
  await db.prepare('CREATE TABLE IF NOT EXISTS news_watchlist_claims (scope TEXT PRIMARY KEY, day TEXT NOT NULL)').run();
  const claim = await db.prepare(`INSERT INTO news_watchlist_claims(scope, day) VALUES(?, ?)
    ON CONFLICT(scope) DO UPDATE SET day=excluded.day WHERE news_watchlist_claims.day < excluded.day RETURNING day`)
    .bind('company', day).first();
  if (!claim) throw new NewsFeedError(429, 'This watchlist request was already made today. Try again tomorrow (Berlin time).');

  const url = new URL('/api/1/news/headlines/' + encodeURIComponent(identifier), API_ORIGIN);
  url.search = new URLSearchParams({ limit: String(MAX_COMPANY_ITEMS), per_source: '4' }).toString();
  const response = await requestProvider(url, { accept: 'application/json', token: token.trim(), fetcher });
  let rows;
  try {
    rows = JSON.parse(await readText(response, JSON_CONTENT_TYPE, 192_000));
  } catch {
    throw new NewsFeedError(502, 'Eulerpool returned unreadable watchlist data.');
  }
  if (!Array.isArray(rows)) throw new NewsFeedError(502, 'Eulerpool returned an unexpected watchlist dataset.');
  const isins = ISIN.test(identifier) ? [identifier] : [];
  const tickers = isins.length ? [] : [identifier];
  const items = rows.slice(0, MAX_COMPANY_ITEMS).flatMap(row => {
    const title = cleanText(row?.title, 320);
    const href = articleLink(row?.url);
    const date = typeof row?.publishedAt === 'string' ? Date.parse(row.publishedAt) : NaN;
    if (!title || !href || !Number.isFinite(date)) return [];
    const publisher = cleanText(row.source, 80).toLowerCase();
    return [{ title, url: href.href, source: Object.hasOwn(PUBLISHERS, publisher) ? PUBLISHERS[publisher] : href.hostname,
      publishedAt: new Date(date).toISOString(), category: 'Companies', topics: ['Companies'], tickers, isins }];
  });
  return { fetchedAt: new Date(now).toISOString(), items: collectArticles(items) };
}
