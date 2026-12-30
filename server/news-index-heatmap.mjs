import { NewsFeedError, readText } from './news.mjs';

const origin = 'https://www.ishares.com';
const funds = Object.freeze({
  sp500: { portfolioId: '239726', fund: 'IVV', currency: 'USD', slug: 'ishares-core-s-p-500-etf', minimum: 450, us: true },
  world: { portfolioId: '239696', fund: 'URTH', currency: 'USD', slug: 'ishares-msci-world-etf', minimum: 900, us: true },
  dax: { portfolioId: '251464', fund: 'DAXEX', currency: 'EUR', slug: 'ishares-core-dax-ucits-etf-de', minimum: 35, us: false },
  eurostoxx: { portfolioId: '253712', fund: 'CSSX5E', currency: 'EUR', slug: 'ishares-core-euro-stoxx-50-ucits-etf', minimum: 45, us: false },
  nasdaq: { portfolioId: '253741', fund: 'CNDX', currency: 'USD', slug: 'ishares-nasdaq-100-ucits-etf', minimum: 90, us: false }
});
const isoDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
const oneDay = 86_400_000;
const staleAfter = 10 * oneDay;
const cacheTtl = 60 * 60_000;
const retryTtl = 5 * 60_000;
const maxBytes = 2_000_000;
const code = /^[A-Z0-9][A-Z0-9 .&/-]{0,20}$/;
const security = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const active = new Map();

function requestUrl(fund, date) {
  const section = fund.us ? 'blk-one01' : 'uk-retail01';
  const url = new URL('/varnish-api/' + section + '-product-data/product-data/api/v2/get-product-data', origin);
  url.search = new URLSearchParams({
    appSubType: 'ISHARES', appType: 'PRODUCT_PAGE', component: 'holdings.all',
    locale: fund.us ? 'en_US' : 'en_GB', portfolioId: fund.portfolioId,
    targetSite: fund.us ? 'us-ishares' : 'ishares-uk', userType: 'individual', excludeContent: 'true', includeConfig: 'true'
  });
  if (date) url.searchParams.set('asOfDate', date.replaceAll('-', ''));
  return url.href;
}

function sourceUrl(fund) {
  const path = fund.us ? '/us/products/' : '/uk/individual/en/products/';
  return origin + path + fund.portfolioId + '/' + fund.slug + '#holdings';
}

function fundDay(value) {
  const day = String(value).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const timestamp = Date.parse(day);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === day ? day : '';
}

function parseHoldings(data, fund, expectedDay, today) {
  const container = data?.componentsByNameMap?.holdings?.containersByNameMap?.all;
  const points = container?.dataPointsByNameMap;
  const asOf = fundDay(points?.asOfDate?.value);
  if (String(data?.productId) !== fund.portfolioId || data.currencyCode !== fund.currency
      || !asOf || asOf > today || (expectedDay && asOf !== expectedDay)) return null;
  const ticker = points?.ticker?.value;
  const fields = {
    name: points?.issueName?.value, isin: points?.isin?.value, exchange: points?.exchange?.value,
    asset: points?.assetClass?.value, price: points?.unitPrice?.value,
    weight: points?.marketWeight?.value ?? points?.holdingPercent?.value
  };
  if (!Array.isArray(ticker) || ticker.length <= 0 || ticker.length > 2000
      || Object.values(fields).some(values => !Array.isArray(values) || values.length !== ticker.length)) return null;
  const rows = new Map();
  for (const [index, rawTicker] of ticker.entries()) {
    if (fields.asset[index] !== 'Equity') continue;
    const isin = fields.isin[index];
    const name = fields.name[index];
    const exchange = fields.exchange[index];
    const price = fields.price[index];
    const weight = fields.weight[index];
    if (typeof rawTicker !== 'string' || !code.test(rawTicker) || typeof name !== 'string'
        || !name.trim() || name.length > 160 || !security.test(String(isin))
        || typeof exchange !== 'string' || !exchange.trim() || !Number.isFinite(price) || price <= 0
        || !Number.isFinite(weight) || weight < 0 || weight > 100) continue;
    const key = isin + ':' + exchange;
    if (!rows.has(key)) rows.set(key, { ticker: rawTicker, name: name.trim(), isin, price, weight: weight / 100 });
  }
  return rows.size >= fund.minimum ? { asOf, rows } : null;
}

async function fetchHoldings(fund, date, today, fetcher, deadline) {
  try {
    const response = await fetcher(requestUrl(fund, date), {
      headers: { Accept: 'application/json' }, redirect: 'manual',
      signal: AbortSignal.any([deadline, AbortSignal.timeout(4500)])
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const result = JSON.parse(await readText(response, /^application\/json\b/i, maxBytes));
    return parseHoldings(result, fund, date, today);
  } catch {
    return null;
  }
}

async function previousHoldings(fund, start, attempts, today, fetcher, deadline) {
  let day = Date.parse(start);
  for (let checked = 0; checked < attempts && !deadline.aborted; day -= oneDay) {
    const date = new Date(day);
    if ([0, 6].includes(date.getUTCDay())) continue;
    checked++;
    const snapshot = await fetchHoldings(fund, date.toISOString().slice(0, 10), today, fetcher, deadline);
    if (snapshot) return snapshot;
  }
  return null;
}

async function cacheEntry(db, id) {
  if (!db) return null;
  await db.prepare(`CREATE TABLE IF NOT EXISTS news_index_heatmap (
    id TEXT PRIMARY KEY, refreshed_at INTEGER NOT NULL, payload TEXT NOT NULL
  )`).run();
  const entry = await db.prepare('SELECT refreshed_at, payload FROM news_index_heatmap WHERE id = ?').bind(id).first();
  return entry ? { refreshedAt: entry.refreshed_at, data: JSON.parse(entry.payload) } : null;
}

function isRecent(asOf, today) {
  return asOf <= today && Date.parse(today) - Date.parse(asOf) <= staleAfter;
}

async function refreshIndex(db, id, today, now, fetcher) {
  const fund = funds[id];
  const cached = await cacheEntry(db, id).catch(() => null);
  const known = cached?.data?.holdings?.length && isRecent(cached.data.asOf, today) ? cached.data : null;
  if (known && now - cached.refreshedAt < (known.complete ? cacheTtl : retryTtl)) return known;
  const deadline = AbortSignal.timeout(9500);
  const latest = await fetchHoldings(fund, null, today, fetcher, deadline);
  if (!latest || !isRecent(latest.asOf, today) || (known && latest.asOf < known.asOf)) {
    if (known) return { ...known, stale: true };
    throw new NewsFeedError(503, 'Index holdings are currently unavailable.');
  }
  const targetDay = offset => new Date(Date.parse(latest.asOf) - offset * oneDay).toISOString().slice(0, 10);
  const baselines = await Promise.all([
    previousHoldings(fund, targetDay(1), 4, today, fetcher, deadline),
    previousHoldings(fund, targetDay(7), 3, today, fetcher, deadline)
  ]);
  if (known?.complete && !baselines.every(Boolean) && known.asOf === latest.asOf) return { ...known, stale: true };
  const holdings = [...latest.rows].map(([key, { ticker, name, isin, price, weight }]) => {
    const returns = {};
    for (const [index, baseline] of baselines.entries()) {
      const earlier = baseline?.rows.get(key);
      const change = earlier ? price / earlier.price - 1 : null;
      if (Number.isFinite(change)) returns[index === 0 ? '1d' : '1w'] = { start: baseline.asOf, change };
    }
    return { ticker, name, isin, weight, returns };
  }).sort((a, b) => b.weight - a.weight);
  const data = {
    id, asOf: latest.asOf, sourceUrl: sourceUrl(fund), fund: fund.fund, currency: fund.currency,
    complete: baselines.every(Boolean), holdings
  };
  if (db) await db.prepare(`INSERT INTO news_index_heatmap(id, refreshed_at, payload)
    VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET refreshed_at=excluded.refreshed_at, payload=excluded.payload
    WHERE excluded.refreshed_at >= news_index_heatmap.refreshed_at`)
    .bind(id, now, JSON.stringify(data)).run().catch(() => {});
  return data;
}

export async function readIndexHeatmap(db, id, { now = Date.now(), fetcher = fetch } = {}) {
  if (!Object.hasOwn(funds, id)) throw new NewsFeedError(400, 'Unknown benchmark index.');
  if (fetcher !== fetch) return refreshIndex(db, id, isoDay.format(now), now, fetcher);
  if (!active.has(id)) {
    active.set(id, refreshIndex(db, id, isoDay.format(now), now, fetcher).finally(() => active.delete(id)));
  }
  return active.get(id);
}
