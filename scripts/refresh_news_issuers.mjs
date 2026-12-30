import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { NEWS_ISSUER_AUDIENCE } from '../server/news-depot-snapshot.mjs';
import { newsExcerpt } from '../server/news.mjs';
import { issuerNewsLanguage, loadDepotNews, MAX_DEPOT_NEWS_HOLDINGS } from '../server/news-watchlist.mjs';

const UPLOAD_URL = 'https://research-studio.research-studio.workers.dev/api/projects/news-issuer-refresh';
const MAX_UPLOAD_BYTES = 330_000;

function publicCatalogue(snapshot) {
  const stocks = [...snapshot.portfolios.flatMap(portfolio => portfolio.stocks), ...snapshot.security_universe.stocks];
  const listings = new Map();
  for (const stock of stocks) {
    const ticker = typeof stock.ticker === 'string' ? stock.ticker.trim().toUpperCase() : '';
    if (!/^[A-Z0-9][A-Z0-9.-]{0,23}$/.test(ticker) || typeof stock.name !== 'string' || !stock.name.trim()) continue;
    const previous = listings.get(ticker);
    const aliases = [...new Set([...(previous?.aliases ?? []), ...(Array.isArray(stock.aliases) ? stock.aliases : []), stock.name])];
    listings.set(ticker, { ticker, name: previous?.name ?? stock.name, aliases: aliases.slice(0, 6) });
  }
  return [...listings.values()].sort((first, second) => first.ticker.localeCompare(second.ticker));
}

function headlineMetadata({ title, url, publishedAt, providerLogo, image, summary }) {
  const excerpt = newsExcerpt(summary, title);
  return { title, url, publishedAt, providerLogo, image, ...(excerpt ? { summary: excerpt } : {}) };
}

async function collectSnapshot(listings) {
  const feeds = [];
  let requested = 0;
  for (const language of ['en', 'de']) {
    const needsFeed = listings.filter(({ ticker }) => issuerNewsLanguage(ticker, language) === language);
    requested += needsFeed.length;
    for (let index = 0; index < needsFeed.length; index += MAX_DEPOT_NEWS_HOLDINGS) {
      const batch = needsFeed.slice(index, index + MAX_DEPOT_NEWS_HOLDINGS);
      const result = await loadDepotNews({ holdings: batch, language });
      const unavailable = new Set(result.unavailable);
      for (const { ticker } of batch) {
        if (unavailable.has(ticker)) continue;
        const items = result.items.filter(item => item.tickers.includes(ticker)).map(headlineMetadata);
        feeds.push({ ticker, language, items });
      }
    }
  }
  console.log(`Collected ${feeds.length}/${requested} public issuer feeds for ${listings.length} catalogue listings.`);
  return { generatedAt: new Date().toISOString(), feeds };
}

async function authorizedJson(url, token, body) {
  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + token };
  if (body) headers['Content-Type'] = 'application/json';
  const result = await fetch(url, { method: body ? 'POST' : 'GET', headers, body, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  if (!result.ok) {
    await result.body?.cancel().catch(() => {});
    throw new Error('News snapshot workflow request failed with HTTP ' + result.status + '.');
  }
  return result.json();
}

async function upload(snapshot) {
  const endpoint = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.actions.githubusercontent.com') || endpoint.username || endpoint.password) {
    throw new Error('GitHub Actions OIDC endpoint is invalid.');
  }
  endpoint.searchParams.set('audience', NEWS_ISSUER_AUDIENCE);
  const { value: identity } = await authorizedJson(endpoint, process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  if (typeof identity !== 'string' || !identity) throw new Error('GitHub Actions issued no workflow identity.');

  const header = JSON.stringify({ generatedAt: snapshot.generatedAt, feeds: [] }).slice(0, -2);
  let bytes = Buffer.byteLength(header) + 2;
  let rows = [];
  let updated = 0;
  for (const feed of snapshot.feeds) {
    const row = JSON.stringify(feed);
    const length = Buffer.byteLength(row) + 1;
    if (bytes + length > MAX_UPLOAD_BYTES) {
      const result = await authorizedJson(UPLOAD_URL, identity, header + rows.join(',') + ']}');
      updated += result.updated;
      bytes = Buffer.byteLength(header) + 2;
      rows = [];
    }
    rows.push(row);
    bytes += length;
  }
  if (rows.length) {
    const result = await authorizedJson(UPLOAD_URL, identity, header + rows.join(',') + ']}');
    updated += result.updated;
  }
  console.log(`Updated ${updated} private issuer-feed rows.`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const articles = snapshot.feeds.reduce((count, feed) => count + feed.items.length, 0);
    console.log(`::notice file=scripts/refresh_news_issuers.mjs,title=Treehouse News coverage::Updated ${updated} issuer feeds from ${articles} public headline entries`);
  }
}

const { values } = parseArgs({ options: { upload: { type: 'boolean' }, out: { type: 'string' } } });
const data = JSON.parse(await readFile(new URL('../data.json', import.meta.url), 'utf8'));
const listings = publicCatalogue(data);
const snapshot = await collectSnapshot(listings);
if (!snapshot.feeds.some(feed => feed.items.length)) throw new Error('No matching public company headlines. Existing snapshots were retained.');
if (values.out) await writeFile(values.out, JSON.stringify(snapshot) + '\n');
if (values.upload) await upload(snapshot);
