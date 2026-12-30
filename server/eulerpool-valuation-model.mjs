const methodology = 'https://eulerpool.com/financial-data-api/intelligence/methodology';
const version = '1.0.0';
const dispersionThreshold = 2.5;
const metrics = {
  earnings: 'eps',
  sales: 'salesPerShare',
  operatingProfit: 'operatingProfitPerShare'
};

const positive = value => Number.isFinite(value) && value > 0;
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

function fiscalHistory(history, latest) {
  if (!Array.isArray(history) || history.length < 3) return null;
  const rows = history.slice().sort((a, b) => b?.year - a?.year).slice(0, 3);
  const mostRecent = rows[0]?.year;
  if (!Number.isInteger(mostRecent) || (latest?.year != null && (!Number.isInteger(latest.year) || latest.year < mostRecent))
    || !rows.every((row, index) => row?.year === mostRecent - index && positive(row.meanPrice))) return null;
  return rows;
}

function rawComponent(rows, latest, estimates, metric, weight) {
  const field = metrics[metric];
  const actual = latest[field];
  if (!positive(actual) || rows.some(row => !positive(row[field]))) return null;
  const multiples = rows.map(row => row.meanPrice / row[field]);
  const multiple = mean(multiples);
  const dispersion = Math.max(...multiples) / Math.min(...multiples);
  const forward = weight > 0 && positive(estimates?.[field]) ? estimates[field] : null;
  const perShare = forward === null ? actual : actual + (forward - actual) * weight;
  const value = multiple * perShare;
  if (!positive(value) || !positive(dispersion)) return null;
  return {value, multiple, multiples, dispersion, actual, forward, weight: forward === null ? 0 : weight};
}

function component(raw, sales, mayUseSales) {
  if (raw && raw.dispersion <= dispersionThreshold) return {...raw, basis: 'own-multiple'};
  if (sales && mayUseSales) return {...sales, basis: 'sales-fallback', originalDispersion: raw?.dispersion ?? null};
  return null;
}

function selectHeadline(components, financial, recovered, headline) {
  const {earnings, sales, operatingProfit} = components;
  if (financial) return {value: earnings?.value, method: earnings?.basis === 'sales-fallback'
    ? 'financial-insurance-sales-fallback' : 'financial-earnings'};
  if (recovered) return {value: sales?.value, method: 'loss-recovery-sales'};
  if (headline === 'mean-of-components') {
    const observations = [earnings, sales, operatingProfit].filter(Boolean);
    if (observations.length) return {value: mean(observations.map(row => row.value)), method: headline};
  }
  if (earnings) return {value: earnings.value, method: earnings.basis === 'sales-fallback' ? 'earnings-sales-fallback' : 'earnings'};
  if (sales) return {value: sales.value, method: 'sales'};
  return {value: operatingProfit?.value, method: 'operating-profit'};
}

// Price means, per-share amounts and quotes must already share currency and security basis.
// The provider describes the individual measures but does not publish the headline
// aggregation, the analyst blend weight or the uncertainty classifier. The choices
// below apply to this approximation and remain explicit in each result.
export function estimateFairValue({history, latest, estimates, quote, currency, financial = false, insuranceSales = false} = {}, {
  analystWeight = 0.5,
  headline = 'earnings-first'
} = {}) {
  if (!Number.isFinite(analystWeight) || analystWeight < 0 || analystWeight > 1) throw new RangeError('Analyst weight must be between zero and one.');
  if (headline !== 'earnings-first' && headline !== 'mean-of-components') throw new RangeError('Unknown headline rule.');
  const assumptions = {headline, analystWeight, dispersionThreshold, financialUsesEarnings: financial === true,
    insuranceRevenueFallback: financial === true && insuranceSales === true, methodology, methodologyVersion: version};
  const empty = {fairValue: null, upsidePct: null, currency: /^[A-Z]{3}$/.test(currency ?? '') ? currency : null,
    method: null, components: null, fiscalYears: [], assumptions};
  if (!empty.currency) return {...empty, reason: 'missing-currency'};
  const rows = fiscalHistory(history, latest);
  if (!rows) return {...empty, reason: 'three-consecutive-fiscal-year-price-means-required'};
  const fiscalYears = rows.map(row => row.year);
  const current = latest ?? rows[0];
  const comparable = [current, ...rows];
  if (comparable.some(row => row.currency != null && row.currency !== currency)
    || new Set(comparable.map(row => row.shareBasis).filter(Boolean)).size > 1) {
    return {...empty, fiscalYears, reason: 'currency-or-share-basis-mismatch'};
  }
  const currentYear = current.year ?? rows[0].year;
  const forecast = estimates?.year === currentYear + 1
    && (estimates.currency == null || estimates.currency === currency)
    && (estimates.shareBasis == null || comparable.every(row => row.shareBasis == null || row.shareBasis === estimates.shareBasis))
    ? estimates : null;
  const recovered = !financial && positive(current.eps)
    && rows.some(row => Number.isFinite(row.eps) && row.eps <= 0);
  const rawSales = !financial || insuranceSales ? rawComponent(rows, current, forecast, 'sales', analystWeight) : null;
  const sales = financial && rawSales?.dispersion > dispersionThreshold ? null : rawSales;
  const components = {
    earnings: component(rawComponent(rows, current, forecast, 'earnings', analystWeight), sales, !financial || insuranceSales),
    sales: sales && {...sales, basis: 'own-multiple'},
    operatingProfit: financial ? null : component(rawComponent(rows, current, forecast, 'operatingProfit', analystWeight), sales, true)
  };
  const selected = selectHeadline(components, financial, recovered, headline);
  if (!positive(selected.value)) return {...empty, fiscalYears, components, reason: financial
    ? 'no-comparable-financial-earnings-multiple' : 'no-comparable-valuation-multiple'};
  const upside = positive(quote) ? 100 * (selected.value / quote - 1) : null;
  return {...empty, fairValue: selected.value, upsidePct: Number.isFinite(upside) ? upside : null,
    method: selected.method, components, fiscalYears, reason: null};
}

// Shares outstanding and each price series have already been verified against the listing.
// The listing year can be partial. At least one consecutive full fiscal year is required.
export function estimateListedSalesFairValue({history, listedOn, estimates, currency}, {analystWeight}) {
  if (!Array.isArray(history) || history.length < 2 || history.length > 3
    || !/^[A-Z]{3}$/.test(currency ?? '') || !Number.isFinite(analystWeight) || analystWeight < 0 || analystWeight > 1) return null;
  const firstYear = Number(listedOn?.slice(0, 4));
  if (history[0]?.start !== listedOn || history[0]?.year !== firstYear || history.some((row, index) =>
    row?.year !== firstYear + index || row.currency !== currency || !Number.isInteger(row.priceDays)
    || row.priceDays < 190 || !positive(row.meanPrice))) return null;
  const latest = history.at(-1);
  const forecast = estimates?.year === latest.year + 1 && estimates.currency === currency ? estimates : null;
  const sales = rawComponent(history, latest, forecast, 'sales', analystWeight);
  if (!sales || sales.dispersion > dispersionThreshold) return null;
  return {fairValue: sales.value, method: 'limited-history-sales', components: {sales}, fiscalYears: history.map(row => row.year).reverse()};
}
