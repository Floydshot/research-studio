import { randomUUID } from 'node:crypto';
import { readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { computeQualityScores, QUALITY_SCORE_METHOD } from '../server/eulerpool-quality-score.mjs';
import { estimateFairValue } from '../server/eulerpool-valuation-model.mjs';
import { downloadReplayQuotes, loadReplayInputs, replayTickerUniverse } from './lib/eulerpool-replay-inputs.mjs';

const snapshotsDirectory = new URL('./data/', import.meta.url);
const dayMs = 86_400_000;
const calculationBasis = 'reported-financials-v1';
const positive = value => Number.isFinite(value) && value > 0;
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return new Date(Date.parse(value)).toISOString().slice(0, 10) === value ? value : null;
}

function httpsUrl(value) {
  if (typeof value !== 'string' || !/^https:\/\//.test(value)) return null;
  try {
    const parsed = new URL(value);
    return parsed.hostname && !parsed.username && !parsed.password ? parsed.href : null;
  } catch {
    return null;
  }
}

function referenceFx(market, date) {
  const feed = market.fx_rates;
  const source = httpsUrl(feed?.source_url);
  const sourceHost = source && new URL(source).hostname;
  const fxDate = calendarDay(feed?.as_of);
  const age = Date.parse(date) - Date.parse(fxDate);
  if (!fxDate || age < 0 || age > dayMs * 7 || feed.base !== 'EUR' || feed.rates?.EUR !== 1 || feed.status !== 'live'
    || !sourceHost || !(sourceHost === 'ecb.europa.eu' || sourceHost.endsWith('.ecb.europa.eu'))) return null;
  return { rates: feed.rates, date: fxDate, source };
}

async function loadQualitySnapshots(date) {
  const files = (await readdir(snapshotsDirectory)).filter(file => /^eulerpool-quality-[\w-]+\.json$/.test(file));
  const snapshots = await Promise.all(files.map(async file => ({ file, ...await readJson(new URL(file, snapshotsDirectory)) })));
  const quality = new Map();
  for (const snapshot of snapshots.filter(item => calendarDay(item.asOf) && item.asOf <= date)
    .sort((left, right) => left.asOf.localeCompare(right.asOf) || left.file.localeCompare(right.file))) {
    for (const [ticker, issuer] of Object.entries(snapshot.issuers ?? {})) {
      if (!quality.has(ticker)) quality.set(ticker, []);
      quality.get(ticker).push(issuer);
    }
  }
  return quality;
}

function uniqueLinks(values) {
  return [...new Set(values.map(httpsUrl).filter(Boolean))];
}

function bestQualityEntry(entry, snapshots = [], asOf) {
  if (entry.financial || entry.fund || !snapshots.length) return entry;
  const candidates = [entry, ...snapshots.filter(snapshot => Array.isArray(snapshot.annual))
    .map(snapshot => ({ ...entry, annual: snapshot.annual, currency: snapshot.currency ?? entry.currency }))];
  const evaluated = candidates.map(candidate => {
    const { fiscalYear, availableWeight } = computeQualityScores([candidate], { asOf })[0];
    return { candidate, fiscalYear: fiscalYear ?? 0, availableWeight };
  });
  evaluated.sort((left, right) => right.fiscalYear - left.fiscalYear || right.availableWeight - left.availableWeight
    || right.candidate.annual.length - left.candidate.annual.length);
  return evaluated[0].candidate;
}

const componentFields = {earnings:'eps', sales:'salesPerShare', operatingProfit:'operatingProfitPerShare'};

function estimateCatalogEntry(input, quality, qualityInput, fx) {
  const { ticker, isin, currency, fairInput, latestAnnual, provenance } = input;
  const {latest} = fairInput;
  // This is the reported-figures form in Eulerpool's validation methodology.
  // The provider does not publish its live forecast weighting or headline rule.
  const valuation = isin ? estimateFairValue(fairInput, {analystWeight:0, headline:'earnings-first'}) : null;
  const conversionRate = currency === 'EUR' ? 1 : fx?.rates?.[currency];
  const fairValue = valuation?.fairValue ?? null;
  const fairValueEur = positive(fairValue) && positive(conversionRate) ? fairValue / conversionRate : null;
  const components = Object.fromEntries(Object.entries(valuation?.components ?? {}).filter(([, component]) => component)
    .map(([metric, component]) => {
      const field = componentFields[component.basis === 'sales-fallback' ? 'sales' : metric];
      const inputBasis = latest?.basisByMeasure?.[field] ?? 'last-annual';
      const periodEnd = inputBasis === 'last-annual' ? latestAnnual?.periodEnd : latest?.periodEnd;
      return [metric, {value:component.value, multiple:component.multiple, historicalMultiples:component.multiples,
        dispersion:component.dispersion, ...(component.originalDispersion && {originalDispersion:component.originalDispersion}),
        perShare:component.actual, basis:component.basis, inputBasis, periodEnd}];
    }));
  const method = valuation?.method ?? null;
  const headline = method?.includes('sales') ? components.sales : method === 'operating-profit' ? components.operatingProfit : components.earnings;
  const currentSources = latest?.quarterSources ?? latest?.interimSources ?? [];
  const filingSources = uniqueLinks([...fairInput.history, ...currentSources]
    .flatMap(row => [row.sourceUrl, row.epsSourceUrl, row.revenueSourceUrl, row.sharesSourceUrl, row.splitSourceUrl]));
  return {
    ticker, isin, currency, fairValue, fairValueEur,
    fxDate: fairValueEur !== null && currency !== 'EUR' ? fx.date : null,
    fxRate: fairValueEur !== null ? conversionRate : null,
    method, reason: isin ? valuation?.reason ?? null : 'verified-isin-missing', components,
    fiscalYears: valuation?.fiscalYears ?? [], fiscalPeriodEnd: latestAnnual?.periodEnd ?? null,
    headlinePeriodEnd: headline?.periodEnd ?? null,
    qualityScore: isin ? quality?.score ?? null : null, qualityPeerCount: isin ? quality?.universeSize ?? null : null,
    qualityMeasuredWeight: isin ? quality?.measuredWeight ?? null : null,
    qualityStatus: isin ? quality?.status ?? 'not-available' : 'verified-isin-missing',
    qualityFiscalYear: quality?.fiscalYear ?? null,
    provenance: {
      filingSources,
      qualitySources: uniqueLinks((qualityInput?.annual ?? []).filter(row => row.year <= quality?.fiscalYear
        && row.year > quality.fiscalYear - 5).map(row => row.sourceUrl)),
      priceSource: httpsUrl(provenance.priceSource), fxSource: fairValueEur !== null && currency !== 'EUR' ? fx.source : null,
      reportingCurrency: provenance.reportingCurrency, shareBasis: provenance.shareBasis,
      salesBasis: latestAnnual?.salesBasis ?? null,
      ...(latest?.notes?.length && {filingNotes: latest.notes})
    }
  };
}

export async function buildCatalogValuations({ market, quotesByTicker, asOf }) {
  const date = calendarDay(asOf?.slice(0, 10));
  const time = Date.parse(asOf);
  if (!date || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date || !Array.isArray(market?.portfolios)) {
    throw new Error('Expected a market snapshot and a valid UTC valuation timestamp.');
  }
  const [{ inputByTicker, qualityEntries }, qualitySnapshots] = await Promise.all([
    loadReplayInputs({ market, quotesByTicker, asOf: date }), loadQualitySnapshots(date)
  ]);
  const qualityInputs = qualityEntries.map(entry => bestQualityEntry(entry, qualitySnapshots.get(entry.ticker), asOf));
  const inputsByTicker = new Map(qualityInputs.map(entry => [entry.ticker, entry]));
  const qualityByTicker = new Map(computeQualityScores(qualityInputs, { asOf }).map(row => [row.ticker, row]));
  const fx = referenceFx(market, date);
  const items = [...inputByTicker.values()].map(input => estimateCatalogEntry(input, qualityByTicker.get(input.ticker),
    inputsByTicker.get(input.ticker), fx));
  items.sort((left, right) => left.ticker.localeCompare(right.ticker));
  return { asOf: new Date(time).toISOString(), methodologyVersion: QUALITY_SCORE_METHOD.version, calculationBasis,
    methodologyUrl: 'https://eulerpool.com/financial-data-api/intelligence/methodology', items };
}

async function main() {
  const { values } = parseArgs({ options: {
    market: { type: 'string', default: 'data.json' }, quotes: { type: 'string' }, asOf: { type: 'string' },
    out: { type: 'string' }, 'fetch-prices': { type: 'boolean' }
  } });
  if (!values.out || Boolean(values.quotes) === Boolean(values['fetch-prices'])) {
    throw new Error('Use --out PATH and either --quotes PATH or --fetch-prices. Optional flags are --market PATH and --asOf ISO.');
  }
  const market = await readJson(values.market);
  const quotes = values.quotes ? await readJson(values.quotes) : null;
  const asOf = values.asOf ?? (quotes ? `${quotes.asOf}T12:00:00Z` : new Date().toISOString());
  const date = calendarDay(asOf?.slice(0, 10));
  if (!date || (quotes && (!calendarDay(quotes.asOf) || quotes.asOf > date || !quotes.quotesByTicker))) {
    throw new Error('The valuation and price snapshot need compatible ISO dates.');
  }
  const { quotesByTicker, unavailable = {} } = quotes ?? await downloadReplayQuotes({ asOf: date,
    tickers: await replayTickerUniverse(market) });
  const snapshot = await buildCatalogValuations({ asOf, market, quotesByTicker });
  if (values['fetch-prices'] && Object.keys(unavailable).length) {
    const previous = await readJson(values.out).catch(error => { if (error.code !== 'ENOENT') throw error; });
    const valued = new Set((previous?.items ?? []).filter(row => positive(row.fairValue)).map(row => `${row.ticker}/${row.isin}`));
    const lost = snapshot.items.filter(row => unavailable[row.ticker] && row.fairValue === null && valued.has(`${row.ticker}/${row.isin}`));
    if (lost.length) throw new Error(`Price acquisition failed for ${lost.map(row => row.ticker).join(', ')}. The previous snapshot was kept.`);
  }
  const temporary = `${values.out}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, values.out);
  } finally {
    await rm(temporary, { force: true });
  }
  const { items } = snapshot;
  console.log(JSON.stringify({ asOf: snapshot.asOf, equities: items.length, fairValues: items.filter(row => positive(row.fairValue)).length,
    euroValues: items.filter(row => positive(row.fairValueEur)).length, qualityScores: items.filter(row => Number.isFinite(row.qualityScore)).length }));
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  await main();
}
