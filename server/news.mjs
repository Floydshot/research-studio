const API_ORIGIN = 'https://api.eulerpool.com';
const FEED_URL = API_ORIGIN + '/api/1/news/feed.xml';
const NEWS_ORIGINS = new Set(['https://eulerpool.com', 'https://www.eulerpool.com']);
const XML_ENTITIES = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };
const MAX_FEED_BYTES = 1_000_000;
const MAX_ITEMS = 100;
const activeLanguages = new Set();
const BERLIN_DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'
});

export class NewsFeedError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function decodeXml(value) {
  return value.replace(/&(amp|apos|gt|lt|quot|#x[0-9a-f]{1,6}|#\d{1,7});/gi, (entity, code) => {
    if (!code.startsWith('#')) return XML_ENTITIES[code] ?? entity;
    const hex = code[1].toLowerCase() === 'x';
    const point = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (!(point > 0 && point <= 0x10ffff) || (point >= 0xd800 && point <= 0xdfff)) return entity;
    return String.fromCodePoint(point);
  }).replace(/[\s\u0000-\u001f]+/g, ' ').trim();
}

function articleUrl(value) {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (!NEWS_ORIGINS.has(url.origin) || url.username || url.password || !url.pathname.startsWith('/news/')) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function parseNewsFeed(xml) {
  if (typeof xml !== 'string' || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)
      || !/<rss(?:\s[^>]*)?>\s*<channel(?:\s[^>]*)?>[\s\S]*<\/channel\s*>\s*<\/rss\s*>\s*$/i.test(xml)) {
    throw new NewsFeedError(502, 'Eulerpool returned an unreadable news feed.');
  }
  // Keep the RSS metadata only. CDATA in descriptions can contain HTML with
  // identical tag names, so remove descriptions before extracting item fields.
  const metadata = xml.replace(/<!--[\s\S]*?-->|<description(?:\s[^>]*)?>(?:\s*<!\[CDATA\[[\s\S]*?\]\]>\s*|[\s\S]*?)<\/description\s*>|<!\[CDATA\[([\s\S]*?)\]\]>/gi,
    (_, literal) => literal === undefined ? '' : literal.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]));
  const rows = new Map();
  for (const [, item] of metadata.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)) {
    const field = name => decodeXml(new RegExp('<' + name + '>([^<]*)</' + name + '\\s*>', 'i').exec(item)?.[1] ?? '');
    const title = field('title').slice(0, 320);
    const url = articleUrl(field('link'));
    const date = Date.parse(field('pubDate'));
    if (!title || !url || !Number.isFinite(date) || rows.has(url)) continue;
    rows.set(url, {
      title, url, source: 'Eulerpool', publishedAt: new Date(date).toISOString(),
      category: field('category').slice(0, 60), tickers: []
    });
  }
  if (!rows.size && /<item\b/i.test(metadata)) throw new NewsFeedError(502, 'Eulerpool returned unreadable news items.');
  return [...rows.values()].sort((first, second) => second.publishedAt.localeCompare(first.publishedAt)).slice(0, MAX_ITEMS);
}

async function readText(response, contentType) {
  if (!response.body || Number(response.headers.get('Content-Length')) > MAX_FEED_BYTES
      || !contentType.test(response.headers.get('Content-Type') ?? '')) {
    await response.body?.cancel().catch(() => {});
    throw new NewsFeedError(502, 'Eulerpool returned unreadable data.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let xml = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return xml + decoder.decode();
      length += value.byteLength;
      if (length > MAX_FEED_BYTES) throw new NewsFeedError(502, 'Eulerpool returned too much data.');
      xml += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof NewsFeedError) throw error;
    throw new NewsFeedError(502, 'Eulerpool returned unreadable data.');
  } finally {
    reader.releaseLock();
  }
}

async function requestProvider(url, { accept, token, fetcher }) {
  const headers = { Accept: accept };
  if (token) headers.Authorization = 'Bearer ' + token;
  const upstream = await fetcher(url.href, {
    headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000)
  }).catch(() => { throw new NewsFeedError(503, 'Eulerpool is temporarily unavailable.'); });
  if (upstream.ok) return upstream;
  await upstream.body?.cancel().catch(() => {});
  if (upstream.status === 429) throw new NewsFeedError(429, 'Eulerpool is temporarily rate limited.', 60);
  if (token && (upstream.status === 401 || upstream.status === 403)) {
    throw new NewsFeedError(503, 'Eulerpool did not authorize this dataset with the configured API key.');
  }
  throw new NewsFeedError(503, 'Eulerpool is temporarily unavailable.');
}

export async function readNews(language, fetcher = fetch) {
  if (language !== 'de' && language !== 'en') throw new NewsFeedError(400, 'Choose German or English for the news feed.');
  if (activeLanguages.has(language)) throw new NewsFeedError(429, 'This news feed is already loading.', 3);
  activeLanguages.add(language);
  try {
    const url = new URL(FEED_URL);
    url.search = new URLSearchParams({ language, type: 'news,ticker' }).toString();
    const upstream = await requestProvider(url, { accept: 'application/rss+xml, text/xml', fetcher });
    const items = parseNewsFeed(await readText(upstream, /^(?:text\/xml|application\/(?:rss\+xml|xml))(?:\s*;|$)/i));
    return { language, fetchedAt: new Date().toISOString(), items };
  } finally {
    activeLanguages.delete(language);
  }
}

const text = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
function numeric(value) {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return Number.isFinite(number) ? number : null;
}

function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function reading(row, prefix) {
  const value = numeric(row[prefix + '_value']);
  return value === null ? null : {
    value, currency: text(row[prefix + '_currency'], 12), multiplier: numeric(row[prefix + '_multiplier'])
  };
}

function probability(value) {
  const number = numeric(value);
  return number !== null && number >= 0 && number <= 100 ? number : null;
}

function secUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.origin === 'https://www.sec.gov' && !url.username && !url.password && url.pathname.startsWith('/Archives/edgar/')) return url.href;
  } catch {
    return null;
  }
  return null;
}

function shiftDate(value, offset) {
  return new Date(Date.parse(value + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
}

const MARKET_INDICATORS = [
  ['sp500','S&P 500','points'], ['nasdaq','Nasdaq Composite','points'], ['djia','Dow Jones','points'],
  ['russell2000','Russell 2000','points'], ['vix','VIX','points'],
  ['irx_13w','US Treasury 13W','percent'], ['fvx_5y','US Treasury 5Y','percent'],
  ['tnx_10y','US Treasury 10Y','percent'], ['tyx_30y','US Treasury 30Y','percent']
];

function indicatorRows(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || !MARKET_INDICATORS.some(([symbol])=>Array.isArray(payload[symbol]))) return null;
  return MARKET_INDICATORS.flatMap(([symbol, name, unit]) => {
    if (!Array.isArray(payload[symbol])) return [];
    const observations = new Map(payload[symbol].filter(row=>dateOnly(row?.date) && numeric(row.value)!==null)
      .map(row=>[row.date,numeric(row.value)]));
    const [latest, previous] = [...observations].sort(([a],[b])=>b.localeCompare(a));
    if (!latest) return [];
    const [date, value] = latest;
    return [{ name, date, value, unit, previous:previous?.[1] ?? null }];
  });
}

const CONTEXT = {
  indicators: {
    path: '/api/1/market/indicators', limit: 9,
    params: () => ({days:'7'}),
    rows: indicatorRows
  },
  commodities: {
    path: '/api/1/commodity/prices', limit: 30,
    params: () => ({}),
    row(data) {
      const symbol = text(data.symbol, 16), date = dateOnly(data.date), price = numeric(data.price);
      return symbol && date && price!==null ? {symbol, date, price, unit:text(data.unit, 24), currency:text(data.currency, 8)} : null;
    }
  },
  economic: {
    path: '/api/1/macro/calendar', limit: 180,
    params: day => ({ language: 'de', start: shiftDate(day, -2), end: shiftDate(day, 5), countries: 'us,de,eu,gb,ch,jp' }),
    row(data) {
      const name = text(data.name), timestamp = numeric(data.timestamp);
      if (!name || timestamp === null || timestamp < 0 || timestamp > 253402300799999) return null;
      return {
        name, countryCode: text(data.country_code, 6).toUpperCase(), scheduledAt: new Date(timestamp).toISOString(),
        fullDay: data.full_day === true || data.full_day === 'true',
        actual: reading(data, 'actual'), previous: reading(data, 'previous'),
        consensus: reading(data, 'consensus'), forecast: reading(data, 'forecast')
      };
    }
  },
  earnings: {
    path: '/api/1/analytics/earnings-calendar', limit: 200,
    params(day) {
      const weekday = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
      return {start_date: shiftDate(day, -weekday), end_date: shiftDate(day, 13 - weekday), limit:'200'};
    },
    row(data) {
      const ticker = text(data.ticker, 24), reportDate = dateOnly(data.report_date);
      return ticker && reportDate ? {
        ticker, reportDate, companyName: text(data.company_name), timeOfDay: text(data.time_of_day, 32),
        epsEstimate: numeric(data.eps_estimate), epsActual: numeric(data.eps_actual)
      } : null;
    }
  },
  'yield-curve': {
    path: '/api/1/bonds/yield-curve', limit: 24,
    params: () => ({ country: 'US', days: '1' }),
    row(data) {
      const tenor = text(data.code, 12), date = dateOnly(data.date), yieldValue = numeric(data.yield);
      return tenor && date && yieldValue !== null ? { tenor, date, yield: yieldValue } : null;
    }
  },
  rates: {
    path: '/api/1/macro/rate-probabilities', limit: 20,
    params: () => ({ limit: '20' }),
    row(data) {
      const bank = text(data.bank, 90), date = dateOnly(data.date), meetingDate = dateOnly(data.meeting_date);
      return bank && date && meetingDate ? {
        bank, date, meetingDate, policyRate: numeric(data.policy_rate), expectedChangeBp: numeric(data.expected_change_bp),
        probabilityCut: probability(data.probability_cut), probabilityHold: probability(data.probability_hold),
        probabilityHike: probability(data.probability_hike)
      } : null;
    }
  },
  deals: {
    path: '/api/1/deals/merger-terms', limit: 10,
    params: () => ({ status: 'pending', limit: '10' }),
    row(data) {
      const target = text(data.target), acquirer = text(data.acquirer), announced = dateOnly(data.announced);
      return target && acquirer && announced ? {
        target, acquirer, announced, expectedClosing: text(data.expected_closing, 80),
        spreadPct: numeric(data.spread_pct), url: secUrl(data.url)
      } : null;
    }
  },
  insiders: {
    path: '/api/1/ownership/us/insider-filings', limit: 12,
    params: day => ({ from: shiftDate(day, -7), to: day, limit: '12' }),
    row(data) {
      const company = text(data.company), ticker = text(data.symbol, 24), filingDate = dateOnly(data.filing_date);
      return company && ticker && filingDate ? {
        company, ticker, filingDate, form: text(data.form, 8), owner: text(data.owner, 100), relationship: text(data.relationship, 50)
      } : null;
    }
  }
};

function berlinDay(now) {
  const { year, month, day } = Object.fromEntries(BERLIN_DATE.formatToParts(now).map(({ type, value }) => [type, value]));
  return year + '-' + month + '-' + day;
}

export async function readNewsContext(db, section, { token, now = Date.now(), fetcher = fetch } = {}) {
  if (!Object.hasOwn(CONTEXT, section)) throw new NewsFeedError(400, 'This news dataset is not supported.');
  if (!token?.trim()) throw new NewsFeedError(503, 'The Eulerpool API key has not been configured.');
  const config = CONTEXT[section], day = berlinDay(now);
  // Store the day's request claim only. Responses are private and never persisted.
  await db.prepare('CREATE TABLE IF NOT EXISTS news_context_claims (section TEXT PRIMARY KEY, day TEXT NOT NULL)').run();
  const claim = await db.prepare(`INSERT INTO news_context_claims(section,day) VALUES(?,?)
    ON CONFLICT(section) DO UPDATE SET day=excluded.day WHERE news_context_claims.day < excluded.day RETURNING day`)
    .bind(section, day).first();
  if (!claim) throw new NewsFeedError(429, 'This dataset was already requested today. Try again tomorrow (Berlin time).');
  const url = new URL(config.path, API_ORIGIN);
  url.search = new URLSearchParams(config.params(day)).toString();
  const upstream = await requestProvider(url, { accept: 'application/json', token: token.trim(), fetcher });
  const payload = await readText(upstream, /^application\/json(?:\s*;|$)/i);
  let rows;
  try { rows = JSON.parse(payload); } catch { throw new NewsFeedError(502, 'Eulerpool returned unreadable data.'); }
  if (config.rows) rows = config.rows(rows);
  if (!Array.isArray(rows)) throw new NewsFeedError(502, 'Eulerpool returned an unexpected dataset.');
  const items = rows.filter(row => row && typeof row === 'object' && !Array.isArray(row))
    .map(config.row ?? (row=>row)).filter(Boolean).slice(0, config.limit);
  if (rows.length && !items.length) throw new NewsFeedError(502, 'Eulerpool returned an unexpected dataset.');
  return { section, fetchedAt: new Date().toISOString(), items };
}
