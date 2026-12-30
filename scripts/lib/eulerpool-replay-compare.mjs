import { validResearchIsin } from '../../server/deep-research.mjs';

const dayMs = 86_400_000;
const positive = value => Number.isFinite(value) && value > 0;
const currencyCode = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const valueOrNull = value => Number.isFinite(value) ? value : null;

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null;
  const date = value.slice(0, 10);
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : null;
}

function referenceDay(prediction, observation) {
  return [prediction, observation].map(row => parseDay(row?.observedAt ?? row?.asOf ?? row?.priceDate))
    .filter(Boolean).sort()[0] ?? null;
}

function ecbSource(source) {
  try {
    const url = new URL(source);
    return url.protocol === 'https:' && (url.hostname === 'ecb.europa.eu' || url.hostname.endsWith('.ecb.europa.eu'));
  } catch {
    return false;
  }
}

function euroRate(currency, day, fx) {
  if (currency === 'EUR') return {rate: 1, date: null};
  if (!currencyCode(currency) || !day) return null;
  const rateEntry = fx[currency] ?? (fx.base === 'EUR' && fx.rates?.EUR === 1 && ['live', 'previous'].includes(fx.status) ? {
    rate: fx.rates[currency], asOf: fx.as_of, source: fx.source_url, verified: true
  } : null);
  const date = parseDay(rateEntry?.asOf ?? rateEntry?.date);
  if (rateEntry?.verified !== true || !ecbSource(rateEntry.source) || !positive(rateEntry.rate) || !date
    || date > day || Date.parse(day) - Date.parse(date) > 7 * dayMs) return null;
  return {rate: rateEntry.rate, date};
}

function indexIsins(source) {
  const rows = new Map(), duplicates = new Set();
  let invalid = 0;
  for (const item of source) {
    if (!validResearchIsin(item?.isin)) { invalid++; continue; }
    if (rows.has(item.isin)) duplicates.add(item.isin);
    else rows.set(item.isin, item);
  }
  return {rows, duplicates, invalid};
}

function comparisonReasons({prediction, observation, duplicate, modelEur, referenceEur, modelFx, referenceFx}) {
  if (duplicate) return 'duplicate-identity';
  if (!prediction) return 'no-prediction';
  if (!observation) return 'no-observation';
  if (!positive(prediction.fairValue)) return 'no-model-value';
  if (!positive(observation.fairValue)) return 'no-reference-value';
  if (prediction.shareBasis && observation.shareBasis && prediction.shareBasis !== observation.shareBasis) return 'share-basis-mismatch';
  if (!currencyCode(prediction.currency) || !currencyCode(observation.currency)) return 'missing-currency';
  if (prediction.currency !== observation.currency && (!positive(modelEur) || !positive(referenceEur)
    || (modelFx.date && referenceFx.date && modelFx.date !== referenceFx.date))) return 'unverified-fx';
  return null;
}

function compareRow(isin, model, reference, fx, excluded) {
  const prediction = model.rows.get(isin), observation = reference.rows.get(isin);
  const day = referenceDay(prediction, observation);
  const modelFx = euroRate(prediction?.currency, day, fx);
  const referenceFx = euroRate(observation?.currency, day, fx);
  const modelFairValue = positive(prediction?.fairValue) ? prediction.fairValue : null;
  const referenceFairValue = positive(observation?.fairValue) ? observation.fairValue : null;
  const modelEur = modelFx && modelFairValue !== null ? valueOrNull(modelFairValue / modelFx.rate) : null;
  const referenceEur = referenceFx && referenceFairValue !== null ? valueOrNull(referenceFairValue / referenceFx.rate) : null;
  const duplicate = model.duplicates.has(isin) || reference.duplicates.has(isin);
  const reason = comparisonReasons({prediction, observation, duplicate, modelEur, referenceEur, modelFx, referenceFx});
  const currency = reason ? null : prediction.currency === observation.currency ? prediction.currency : 'EUR';
  const commonModel = currency === null ? null : currency === prediction.currency ? modelFairValue : modelEur;
  const commonReference = currency === null ? null : currency === observation.currency ? referenceFairValue : referenceEur;
  const signedErrorPct = currency === null ? null : valueOrNull((commonModel / commonReference - 1) * 100);
  const absoluteErrorPct = signedErrorPct === null ? null : Math.abs(signedErrorPct);
  const modelUpsidePct = valueOrNull(prediction?.upsidePct), referenceUpsidePct = valueOrNull(observation?.upsidePct);
  const upsideErrorPp = reason === null && modelUpsidePct !== null && referenceUpsidePct !== null
    ? valueOrNull(modelUpsidePct - referenceUpsidePct) : null;
  return {isin, ticker: prediction?.ticker ?? observation?.ticker ?? null, holdout: Boolean(prediction) && !excluded.has(isin),
    hasPrediction: Boolean(prediction), hasObservation: Boolean(observation), reason, comparisonCurrency: currency,
    modelFairValue, referenceFairValue, modelCurrency: prediction?.currency ?? null,
    referenceCurrency: observation?.currency ?? null, modelEur, referenceEur,
    fxDate: modelFx?.date ?? referenceFx?.date ?? null, signedErrorPct, absoluteErrorPct,
    exactCent: currency === null ? null : Math.round(commonModel * 100) === Math.round(commonReference * 100),
    modelUpsidePct, referenceUpsidePct, upsideErrorPp,
    sameUpsideDirection: upsideErrorPp === null ? null : Math.sign(modelUpsidePct) === Math.sign(referenceUpsidePct)};
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function stats(rows) {
  const compared = rows.filter(row => Number.isFinite(row.signedErrorPct));
  const signed = compared.map(row => row.signedErrorPct);
  const absolute = compared.map(row => row.absoluteErrorPct);
  const upsides = compared.filter(row => Number.isFinite(row.upsideErrorPp));
  const within = tolerance => absolute.filter(value => value <= tolerance + 1e-10).length;
  return {total: rows.length, compared: compared.length, notCompared: rows.length - compared.length,
    exactCent: compared.filter(row => row.exactCent).length, within5Pct: within(5), within10Pct: within(10),
    within20Pct: within(20), medianAbsoluteErrorPct: median(absolute), meanAbsoluteErrorPct: average(absolute),
    medianSignedErrorPct: median(signed), meanSignedErrorPct: average(signed),
    upsideCompared: upsides.length, sameUpsideDirection: upsides.filter(row => row.sameUpsideDirection).length,
    medianAbsoluteUpsideErrorPp: median(upsides.map(row => Math.abs(row.upsideErrorPp)))};
}

export function comparePredictions(predictions, observations, {excludeIsins = [], fx = {}} = {}) {
  const model = indexIsins(predictions), reference = indexIsins(observations);
  const isins = new Set([...model.rows.keys(), ...reference.rows.keys()]);
  const excluded = new Set(excludeIsins);
  const rows = [...isins].map(isin => compareRow(isin, model, reference, fx, excluded));
  return {
    counts: {predictionRows: predictions.length, observationRows: observations.length,
      predictionIsins: model.rows.size, observationIsins: reference.rows.size,
      invalidPredictions: model.invalid, invalidObservations: reference.invalid,
      duplicatePredictionIsins: model.duplicates.size, duplicateObservationIsins: reference.duplicates.size,
      predictionValues: rows.filter(row => row.modelFairValue !== null).length,
      observationValues: rows.filter(row => row.referenceFairValue !== null).length,
      pairedIsins: rows.filter(row => row.hasPrediction && row.hasObservation).length,
      comparable: rows.filter(row => Number.isFinite(row.signedErrorPct)).length},
    stats: stats(rows), holdoutStats: stats(rows.filter(row => row.holdout)), rows
  };
}
