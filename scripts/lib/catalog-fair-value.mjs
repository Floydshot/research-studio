import { estimateFairValue, estimateListedSalesFairValue } from '../../server/eulerpool-valuation-model.mjs';

export const calculationBasis = 'treehouse-fair-value-v2';

const dayMs = 86_400_000;
const freshnessDays = { forecast: 90, annual: 455, interim: 200 };
const positive = value => Number.isFinite(value) && value > 0;
const fields = { earnings: 'eps', sales: 'salesPerShare', operatingProfit: 'operatingProfitPerShare' };
const labels = {
  earnings: 'Earnings multiple', sales: 'Sales multiple', operatingProfit: 'Operating profit multiple',
  'operating-profit': 'Operating profit multiple', distributions: 'Historical distribution yield'
};

function datesWithin(date, asOf, limit) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return false;
  const age = (Date.parse(asOf) - Date.parse(date)) / dayMs;
  return age >= 0 && age <= limit;
}

function sourceDay(value) {
  return typeof value === 'string' ? value.slice(0, 10) : null;
}

function sourceUrl(value) {
  return typeof value === 'string' && /^https:\/\/[^\s]+$/.test(value) ? value : null;
}

function average(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function middle(values) {
  const sorted = values.slice().sort((left, right) => left - right);
  const index = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[index] : (sorted[index - 1] + sorted[index]) / 2;
}

function auditedRecipe(input, recipe, filing, date, asOf) {
  if (recipe?.isin !== input.isin || recipe.referenceTradingCurrency !== input.currency
    || !/^[A-Z]{3}$/.test(recipe.currency ?? '') || !Object.hasOwn(labels, recipe.metric)) return null;
  const current = recipe.current;
  const filingSource = current?.basis === 'reported' && current.period === filing?.periodEnd ? filing : null;
  const knownAt = current?.publishedAt ?? current?.observedAt ?? current?.asOf ?? filingSource?.publishedAt ?? recipe.asOf;
  const inputAsOf = sourceDay(knownAt);
  const forecast = current?.basis === 'forecast';
  const dayLimit = forecast ? freshnessDays.forecast
    : current?.period === input.latestAnnual?.periodEnd ? freshnessDays.annual : freshnessDays.interim;
  if (!positive(current?.value) || !sourceUrl(current.source) || !datesWithin(inputAsOf, date, dayLimit)
    || Date.parse(knownAt) > Date.parse(asOf ?? date)) return null;
  const history = recipe.history ?? [];
  const years = history.map(row => row.year).sort((a, b) => b - a);
  const oldest = years.at(-1), newest = years[0];
  const shortHistory = recipe.metric === 'sales' && input.listingHistory && years.length === 2;
  if ((!shortHistory && ![3, 5, 10].includes(years.length)) || !Number.isInteger(oldest)
    || !years.every((year, index) => year === newest - index)
    || !history.every(row => positive(row.multiple)) || !['mean', 'median', 'inverse-mean'].includes(recipe.aggregation)) return null;
  if ((recipe.aggregation === 'inverse-mean') !== (recipe.metric === 'distributions')) return null;
  const fiscalYear = input.latestAnnual?.year;
  const anchorFiscalYear = recipe.anchorFiscalYear ?? newest;
  if (!Number.isInteger(fiscalYear) || fiscalYear > anchorFiscalYear) return null;
  const forecastYear = current.fiscalYear;
  if (forecast && (!Number.isInteger(forecastYear) || forecastYear <= fiscalYear || forecastYear > anchorFiscalYear + 2)) return null;
  if (!forecast && current.basis !== 'reported' && current.basis !== 'distribution') return null;
  if (!forecast && !datesWithin(current.period, date, dayLimit)) return null;
  const field = fields[recipe.metric === 'operating-profit' ? 'operatingProfit' : recipe.metric];
  const newer = input.latestTtm;
  if (!forecast && field && newer?.periodEnd > current.period && newer.basisByMeasure?.[field] !== 'last-annual'
    && positive(newer[field])) return null;

  const observations = [...history].sort((a, b) => b.year - a.year).map(row => row.multiple);
  const reference = recipe.aggregation === 'median' ? middle(observations) : average(observations);
  const multiple = recipe.aggregation === 'inverse-mean' ? 1 / reference : reference;
  const fairValue = multiple * current.value;
  if (!positive(fairValue)) return null;
  const componentKey = recipe.metric === 'operating-profit' ? 'operatingProfit' : recipe.metric;
  const headlinePeriodEnd = forecast ? null : current.period;
  const inputBasis = recipe.metric === 'distributions' ? 'distribution' : current.basis;
  const method = shortHistory ? 'limited-history-sales' : `audit-${recipe.metric}`;
  const methodLabel = shortHistory ? 'Listed-history sales multiple' : labels[recipe.metric];
  return { fairValue, currency: recipe.currency, method, methodLabel, reason: null, fiscalYears: years,
    inputBasis, inputAsOf, headlinePeriodEnd, forecastFiscalYear: forecast ? forecastYear : null,
    signalEligible: true,
    sources: [current.source, filingSource?.source, ...(recipe.sources ?? [])].filter(sourceUrl),
    components: { [componentKey]: { value: fairValue, multiple, historicalMultiples: observations,
      perShare: current.value, basis: recipe.aggregation, inputBasis, periodEnd: headlinePeriodEnd } } };
}

function comparableForecast(input, forecast, date) {
  const asOf = sourceDay(forecast?.publishedAt ?? forecast?.sourceSnapshotDate);
  const year = input.latestAnnual?.year + 1;
  const eps = forecast?.years?.[year]?.eps;
  const shareUnit = forecast?.valuationUnit;
  const adr = /(?:ADR|ADS)/i.test(input.provenance.shareBasis ?? '') || ['TSM', 'RIO'].includes(input.ticker);
  if (!datesWithin(asOf, date, freshnessDays.forecast) || !sourceUrl(forecast?.source)
    || forecast.currency !== input.currency || !positive(eps)
    || shareUnit !== (adr ? 'ADS' : 'ordinary share')) return null;
  return { eps, year, currency: input.currency, asOf, source: forecast.source };
}

function reportedDate(input, key, annual, filing) {
  const parent = input.fairInput.latest;
  const observations = annual ? [input.latestAnnual] : parent?.quarterSources ?? parent?.interimSources ?? [];
  return observations.flatMap(row => {
    const raw = key === 'earnings' ? row?.supplementReportedAt ?? row?.reportedAt : row?.reportedAt;
    const observed = sourceDay(raw ?? (annual ? filing?.publishedAt : null) ?? row?.knownBy);
    return observed ? [observed] : [];
  }).sort().at(-1) ?? null;
}

function modelComponents(value, input, estimate) {
  const { latest, history } = input.fairInput;
  return Object.fromEntries(Object.entries(value.components ?? {}).filter(([, component]) => component)
    .map(([metric, component]) => {
      const field = fields[component.basis === 'sales-fallback' ? 'sales' : metric];
      const inputBasis = component.weight ? 'forecast' : latest?.basisByMeasure?.[field] ?? 'last-annual';
      const periodEnd = component.weight ? null : inputBasis === 'last-annual' ? history.at(-1)?.periodEnd : latest?.periodEnd;
      return [metric, { value: component.value, multiple: component.multiple, historicalMultiples: component.multiples,
        dispersion: component.dispersion, ...(component.originalDispersion && { originalDispersion: component.originalDispersion }),
        perShare: component.weight ? estimate.eps : component.actual, basis: component.basis, inputBasis, periodEnd }];
    }));
}

export function estimateCatalogFairValue(input, { recipe, forecast, annualFiling, date, asOf }) {
  const empty = { fairValue: null, currency: input.currency, method: null, methodLabel: null, components: {}, fiscalYears: [],
    inputBasis: null, inputAsOf: null, headlinePeriodEnd: null, forecastFiscalYear: null, signalEligible: false, sources: [] };
  if (!input.isin) return { ...empty, reason: 'verified-isin-missing' };

  const filing = annualFiling?.isin === input.isin && annualFiling?.periodEnd === input.latestAnnual?.periodEnd
    && sourceUrl(annualFiling?.source) ? annualFiling : null;
  const audited = auditedRecipe(input, recipe, filing, date, asOf);
  if (audited) return audited;

  const estimate = comparableForecast(input, forecast, date);
  const result = estimateFairValue({ ...input.fairInput, estimates: estimate }, { analystWeight: estimate ? 1 : 0 });
  if (!positive(result.fairValue)) {
    const listed = input.listingHistory;
    const estimateFromListing = listed && estimateListedSalesFairValue({ ...listed, history: listed.rows }, { analystWeight: 0 });
    if (!estimateFromListing) return { ...empty, reason: result.reason };
    const sales = estimateFromListing.components.sales;
    const latest = listed.rows.at(-1);
    const inputAsOf = reportedDate(input, 'sales', true, filing);
    return { ...empty, fairValue: estimateFromListing.fairValue, currency: estimateFromListing.currency, reason: null,
      method: estimateFromListing.method, methodLabel: 'Listed-history sales multiple', fiscalYears: estimateFromListing.fiscalYears,
      inputBasis: 'reported', inputAsOf, headlinePeriodEnd: latest.periodEnd, sources: [listed.source, filing?.source].filter(sourceUrl),
      signalEligible: datesWithin(inputAsOf, date, freshnessDays.annual) && datesWithin(latest.periodEnd, date, freshnessDays.annual),
      components: { sales: { value: sales.value, multiple: sales.multiple, historicalMultiples: sales.multiples,
        perShare: sales.actual, basis: sales.basis, inputBasis: 'last-annual', periodEnd: latest.periodEnd } } };
  }

  const components = modelComponents(result, input, estimate);
  const metric = result.method.includes('sales') ? 'sales' : result.method === 'operating-profit' ? 'operatingProfit' : 'earnings';
  const headline = components[metric];
  const forward = headline.inputBasis === 'forecast';
  const annual = headline.inputBasis === 'last-annual';
  const inputAsOf = forward ? estimate.asOf : reportedDate(input, metric, annual, filing);
  const ageLimit = annual ? freshnessDays.annual : freshnessDays.interim;
  const dated = forward || (datesWithin(inputAsOf, date, ageLimit) && datesWithin(headline.periodEnd, date, ageLimit));
  return { ...empty, fairValue: result.fairValue, currency: result.currency, reason: null, method: result.method,
    methodLabel: labels[metric], fiscalYears: result.fiscalYears, components, inputBasis: forward ? 'forecast' : 'reported', inputAsOf,
    headlinePeriodEnd: headline.periodEnd, forecastFiscalYear: forward ? estimate.year : null, signalEligible: dated,
    sources: [forward ? estimate.source : annual ? filing?.source : null].filter(sourceUrl) };
}
