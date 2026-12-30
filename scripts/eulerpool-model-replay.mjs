import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { computeQualityScores } from '../server/eulerpool-quality-score.mjs';
import { estimateFairValue } from '../server/eulerpool-valuation-model.mjs';
import { comparePredictions } from './lib/eulerpool-replay-compare.mjs';
import { downloadReplayQuotes, loadReplayInputs, replayTickerUniverse } from './lib/eulerpool-replay-inputs.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  market: { type: 'string' }, calibration: { type: 'string' }, holdings: { type: 'string' },
  asOf: { type: 'string' }, model: { type: 'string' }, benchmark: { type: 'string' }, out: { type: 'string' },
  quotes: { type: 'string' }, quality: { type: 'string' }, consensus: { type: 'string', multiple: true }
} });
const [step] = positionals;
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const write = async (file, value) => {
  const json = JSON.stringify(value, null, 2) + '\n';
  await writeFile(file, json, { mode: 0o600, flag: 'wx' });
  return createHash('sha256').update(json).digest('hex');
};

function fxRates(market, asOf) {
  const { rates, as_of: date, source_url: source, status, base } = market.fx_rates ?? {};
  if (base !== 'EUR' || status !== 'live' || typeof date !== 'string' || date > asOf.slice(0, 10)) return {};
  return Object.fromEntries(Object.entries(rates ?? {}).flatMap(([currency, value]) => {
    const rate = typeof value === 'number' ? value : value?.rate;
    return Number.isFinite(rate) && rate > 0 ? [[currency, { rate, asOf: date, source, verified: true }]] : [];
  }));
}

function financialConsensus(input, issuer, fx, asOf) {
  const year = input.latest?.year + 1;
  const entry = issuer?.years?.[year];
  const publishedAt = issuer?.publishedAt ?? issuer?.sourceSnapshotDate ?? null;
  if (!entry || !/^[A-Z]{3}$/.test(issuer.currency ?? '') || publishedAt > asOf.slice(0, 10)) return null;
  const rate = from => from === input.currency ? 1
    : (input.currency === 'EUR' ? 1 : fx[input.currency]?.rate) / (from === 'EUR' ? 1 : fx[from]?.rate);
  const epsFactor = rate(issuer.currency), salesFactor = rate(entry.revenueCurrency ?? issuer.revenueCurrency ?? issuer.currency);
  const shares = input.latest.sharesMillions ?? input.history.at(-1)?.sharesMillions;
  const eps = Number.isFinite(entry.eps) && Number.isFinite(epsFactor) ? entry.eps * epsFactor : null;
  const revenue = entry.revenueMillions ?? entry.revenue / 1e6;
  const salesPerShare = shares > 0 && revenue > 0 && Number.isFinite(salesFactor) ? revenue * salesFactor / shares : null;
  const operatingProfitPerShare = shares > 0 && entry.operatingProfitMillions > 0 && Number.isFinite(epsFactor)
    ? entry.operatingProfitMillions * epsFactor / shares : null;
  if (eps === null && salesPerShare === null && operatingProfitPerShare === null) return null;
  return { year, currency: input.currency, eps, salesPerShare, operatingProfitPerShare,
    source: issuer.source, basis: issuer.basis ?? 'displayed analyst consensus; exact adjustment basis unspecified',
    shareUnit: issuer.valuationUnit ?? null, publishedAt };
}

function estimate(holding, inputByTicker, qualityByTicker, options, fx, asOf, consensus) {
  const source = inputByTicker.get(holding.ticker);
  const identity = typeof holding.isin === 'string' && holding.isin === source?.isin;
  const fairInput = identity ? source.fairInput : null;
  const annual = fairInput?.history.at(-1);
  const inputs = fairInput && { ...fairInput, latest:options.reportedBasis === 'annual-only' ? annual : fairInput.latest };
  const estimates = inputs ? financialConsensus(inputs, consensus[holding.ticker], fx, asOf) : null;
  const progress = (Date.parse(asOf) - Date.parse(annual?.periodEnd)) / (365.25 * 86_400_000);
  const analystWeight = options.analystWeight === 'time-weighted'
    ? Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0 : options.analystWeight;
  const value = inputs ? estimateFairValue({ ...inputs, estimates }, { ...options, analystWeight }) : null;
  const rate = value?.currency === 'EUR' ? 1 : fx[value?.currency]?.rate;
  const quality = qualityByTicker.get(holding.ticker);
  return { ticker: holding.ticker, isin: holding.isin, name: holding.name ?? source?.name ?? holding.ticker, asOf,
    fairValue: value?.fairValue ?? null, currency: value?.currency ?? inputs?.currency ?? null,
    fairValueEur: Number.isFinite(value?.fairValue) && rate > 0 ? value.fairValue / rate : null,
    quote: inputs?.quote ?? null, upsidePct: value?.upsidePct ?? null, method: value?.method ?? null,
    qualityScore: quality?.score ?? null, qualityStatus: quality?.status ?? 'not-available',
    qualityPeerCount: quality?.universeSize ?? null, qualityMeasuredWeight: quality?.measuredWeight ?? null,
    estimatesUsed: Object.values(value?.components ?? {}).some(component => (component?.weight ?? 0) > 0),
    fiscalYears: value?.fiscalYears ?? [], reason: identity ? value?.reason ?? null : 'verified-isin-missing',
    source: source?.provenance ?? null, consensus: estimates };
}

if (step === 'prices') {
  const market = await read(values.market);
  const tickers = await replayTickerUniverse(market);
  const quotes = await downloadReplayQuotes({ asOf: values.asOf.slice(0, 10), tickers });
  const hash = await write(values.out, quotes);
  console.log(JSON.stringify({ hash, received:Object.keys(quotes.quotesByTicker).length, unavailable:Object.keys(quotes.unavailable).length }));
} else if (step === 'freeze') {
  const [market, calibration, holdings, quotes, quality] = await Promise.all([read(values.market), read(values.calibration),
    values.holdings ? read(values.holdings) : null, read(values.quotes), values.quality ? read(values.quality) : null]);
  const asOf = values.asOf;
  if (!asOf || !Number.isFinite(Date.parse(asOf))) throw new Error('A fixed --asOf timestamp is required.');
  const calibrationRows = calibration.rows;
  if (!Array.isArray(calibrationRows) || (holdings !== null && !Array.isArray(holdings))) throw new Error('Expected calibration rows and a holdings array.');
  const fx = fxRates(market, asOf);
  const { inputByTicker, qualityEntries } = await loadReplayInputs({ asOf: asOf.slice(0, 10), market, quotesByTicker: quotes.quotesByTicker });
  const universe = holdings ?? [...inputByTicker.values()].filter(row => row.isin && row.fairInput);
  const qualityInputs = qualityEntries.map(entry => {
    const annual = quality?.issuers?.[entry.ticker]?.annual;
    return Array.isArray(annual) && annual.length >= entry.annual.length ? { ...entry, annual } : entry;
  });
  const qualityByTicker = new Map(computeQualityScores(qualityInputs, { asOf }).map(row => [row.ticker, row]));
  const consensus = Object.assign({}, ...(await Promise.all((values.consensus ?? []).map(read)))
    .filter(snapshot => snapshot.asOf <= asOf.slice(0, 10)).map(snapshot => snapshot.issuers));
  const candidates = [];
  for (const reportedBasis of ['latest-available', 'annual-only']) {
    for (const headline of ['earnings-first', 'mean-of-components']) {
      for (const analystWeight of [0, 0.25, 0.5, 0.75, 1, 'time-weighted']) {
        const options = { headline, analystWeight, reportedBasis };
        const rows = calibrationRows.map(row => estimate(row, inputByTicker, qualityByTicker, options, fx, asOf, consensus));
        const comparison = comparePredictions(rows, calibrationRows, { fx });
        candidates.push({ options, comparison, loss: comparison.stats.medianAbsoluteErrorPct ?? Infinity });
      }
    }
  }
  const weightPriority = option => option === 'time-weighted' ? 0 : Math.abs(option - 0.5);
  const maxCoverage = Math.max(...candidates.map(candidate => candidate.comparison.stats.compared));
  candidates.sort((a, b) => a.loss - b.loss || weightPriority(a.options.analystWeight) - weightPriority(b.options.analystWeight));
  const best = candidates.find(candidate => candidate.comparison.stats.compared === maxCoverage);
  const frozen = {
    asOf, frozenAt:new Date().toISOString(), selected: best.options, fx, excludedIsins: calibrationRows.map(row => row.isin),
    calibration: best.comparison,
    sensitivity: candidates.map(({ options, loss, comparison }) => ({ options, medianAbsoluteErrorPct: Number.isFinite(loss) ? loss : null, stats: comparison.stats })),
    calibrationEstimates: calibrationRows.map(row => estimate(row, inputByTicker, qualityByTicker, best.options, fx, asOf, consensus)),
    predictions: universe.map(row => estimate(row, inputByTicker, qualityByTicker, best.options, fx, asOf, consensus))
  };
  const hash = await write(values.out, frozen);
  console.log(JSON.stringify({ asOf, hash, selected: frozen.selected, calibration: best.comparison.counts,
    predictions: frozen.predictions.length, estimated: frozen.predictions.filter(row => Number.isFinite(row.fairValue)).length }));
} else if (step === 'compare') {
  const [model, benchmark, holdings] = await Promise.all([read(values.model), read(values.benchmark), values.holdings ? read(values.holdings) : null]);
  const modelByIsin = new Map(model.predictions.map(row => [row.isin, row]));
  const predictions = holdings ? holdings.map(row => modelByIsin.get(row.isin) ?? row) : model.predictions;
  const comparison = comparePredictions(predictions, benchmark.rows, { excludeIsins: model.excludedIsins, fx: model.fx });
  const result = { frozenAsOf: model.asOf, comparedAt: benchmark.observedAt, selected: model.selected, ...comparison };
  await write(values.out, result);
  console.log(JSON.stringify({ counts: result.counts, all: result.stats, blind: result.holdoutStats }));
} else {
  throw new Error('Use prices --asOf --market --out, freeze --asOf --market --calibration --quotes --out [--holdings] [--quality] [--consensus], or compare --model --benchmark --out [--holdings].');
}
