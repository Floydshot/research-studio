export const QUALITY_SCORE_METHOD = Object.freeze({
  version: '1.0.0',
  fingerprint: '55009384bbe69e9c',
  source: 'https://eulerpool.com/financial-data-api/intelligence/methodology#quality',
  minimumWeight: 60,
  sectorMinimum: 30,
  investedCapital: 'Closing equity plus financial debt less cash and cash equivalents',
  effectiveTax: 'Reported tax expense divided by positive pretax income',
  tieRule: 'Average percentile for ties'
});

const measures = [
  ['gross_profitability', 15], ['return_on_capital', 15], ['cash_return', 10],
  ['margin_stability', 15, true], ['profitable_years', 10], ['low_debt', 10, true],
  ['interest_cover', 10], ['profit_growth', 15]
];

const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const average = values => values.reduce((total, value) => total + value, 0) / values.length;
const divide = (value, basis) => finite(value) && positive(basis) ? value / basis : null;

function datestring(input) {
  if (typeof input !== 'string') return null;
  const date = input.slice(0, 10);
  const timestamp = Date.parse(date);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(timestamp)
    && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null;
}

function fiscalRows(entry, asOf, allowUndatedFilings) {
  const rows = new Map();
  for (const row of entry.annual ?? []) {
    const periodEnd = datestring(row.periodEnd);
    const year = Number.isInteger(row.year) ? row.year : Number(periodEnd?.slice(0, 4));
    if (!Number.isInteger(year) || year < 1900 || year > 9999) continue;
    const end = periodEnd ?? `${year}-12-31`;
    const filed = datestring(row.reportedAt ?? row.filingDate);
    if (end > asOf || (filed ? filed < end || filed > asOf : !allowUndatedFilings)) continue;
    const old = rows.get(year);
    if (!old || (filed ?? '') > (old.filed ?? '')) {
      rows.set(year, { ...row, year, filed, currency: row.currency ?? entry.currency ?? null });
    }
  }
  return rows;
}

function grossProfit(row) {
  if (!row) return null;
  if (finite(row.grossProfit)) return row.grossProfit;
  return finite(row.revenue) && finite(row.costOfRevenue) ? row.revenue - Math.abs(row.costOfRevenue) : null;
}

function financialDebt(row) {
  if (finite(row.totalDebt) && row.totalDebt >= 0) return row.totalDebt;
  if ([row.shortTermDebt, row.longTermDebt].every(value => finite(value) && value >= 0)) {
    return row.shortTermDebt + row.longTermDebt;
  }
  return null;
}

function returnOnCapital(row) {
  if (!row || !positive(row.incomeBeforeTax)) return null;
  const debt = financialDebt(row);
  if (![row.operatingIncome, row.equity, row.cashAndEquivalents, row.taxProvision, debt].every(finite)) return null;
  const taxRate = row.taxProvision / row.incomeBeforeTax;
  if (taxRate < 0 || taxRate >= 1) return null;
  return divide(row.operatingIncome * (1 - taxRate), row.equity + debt - row.cashAndEquivalents);
}

function operatingMargin(row) {
  return divide(row?.operatingIncome, row?.revenue);
}

function consistentCurrency(periods) {
  return new Set(periods.map(period => period?.currency).filter(Boolean)).size <= 1;
}

function standardDeviation(values) {
  if (!values.every(finite)) return null;
  const shifted = values.map(value => value - values[0]);
  const mean = average(shifted);
  return Math.sqrt(average(shifted.map(value => (value - mean) ** 2)));
}

export function qualityScoreInputs(entry, { asOf = new Date().toISOString(), allowUndatedFilings = true } = {}) {
  const day = datestring(asOf);
  if (!day) throw new RangeError('Invalid Quality Score as-of date');
  const rows = fiscalRows(entry, day, allowUndatedFilings);
  if (!rows.size) return { values: {}, fiscalYear: null, usesUndatedFilings: false };
  const fiscalYear = Math.max(...rows.keys());
  const years = Array.from({ length: 5 }, (_, index) => rows.get(fiscalYear - index));
  const [last, prior, , start] = years;
  const gross = grossProfit(last), previousGross = grossProfit(start);
  const avgAssets = positive(last.totalAssets) && positive(prior?.totalAssets) && consistentCurrency([last, prior])
    ? average([last.totalAssets, prior.totalAssets]) : null;
  const capitalReturns = years.slice(0, 3).map(returnOnCapital);
  const profits = years.map(year => year?.netIncome);
  const cashFlow = [last.operatingCashFlow, last.capitalExpenditures].every(finite)
    ? last.operatingCashFlow - Math.abs(last.capitalExpenditures) : null;
  const expense = finite(last.interestExpense) ? Math.abs(last.interestExpense) : null;
  const cover = divide(last.operatingIncome, expense);
  return {
    fiscalYear,
    usesUndatedFilings: years.some(year => year && !year.filed),
    values: {
      gross_profitability: divide(gross, avgAssets),
      return_on_capital: capitalReturns.every(finite) ? average(capitalReturns) : null,
      cash_return: divide(cashFlow, avgAssets),
      margin_stability: standardDeviation(years.map(operatingMargin)),
      profitable_years: profits.every(finite) ? average(profits.map(profit => Number(profit > 0))) : null,
      low_debt: divide(financialDebt(last), last.totalAssets),
      interest_cover: cover === null ? null : Math.min(50, cover),
      profit_growth: finite(gross) && finite(previousGross) && consistentCurrency([last, start])
        ? divide(gross - previousGross, start.totalAssets) : null
    }
  };
}

function percentiles(sample) {
  const result = new Map();
  if (sample.length < 2) return result;
  const sorted = sample.toSorted((a, b) => a[1] - b[1]);
  for (let start = 0, end; start < sorted.length; start = end) {
    end = start + 1;
    while (end < sorted.length && sorted[end][1] === sorted[start][1]) end++;
    const percentile = 100 * (start + end - 1) / (2 * (sorted.length - 1));
    for (let cursor = start; cursor < end; cursor++) result.set(sorted[cursor][0], percentile);
  }
  return result;
}

function rankedInputs(sample, measure) {
  const [id, weight, lowerBetter] = measure;
  const ranked = sample.filter(row => finite(row.inputValues[id]));
  const sectors = new Map();
  const pairs = rows => rows.map(row => [row.ticker, row.inputValues[id] * (lowerBetter ? -1 : 1)]);
  for (const row of ranked) {
    if (!row.sector) continue;
    if (!sectors.has(row.sector)) sectors.set(row.sector, []);
    sectors.get(row.sector).push(row);
  }
  const marketRanks = percentiles(pairs(ranked));
  const sectorRanks = new Map([...sectors]
    .filter(([, rows]) => rows.length >= QUALITY_SCORE_METHOD.sectorMinimum)
    .map(([sector, rows]) => [sector, percentiles(pairs(rows))]));
  for (const row of ranked) {
    const sector = sectorRanks.get(row.sector);
    const percentile = (sector ?? marketRanks).get(row.ticker);
    if (!finite(percentile)) continue;
    row.inputRanks[id] = { percentile, weight, peerCount: sector?.size ?? marketRanks.size, peerScope: sector ? 'sector' : 'market' };
  }
}

export function computeQualityScores(entries, options = {}) {
  const assessmentDate = options.asOf ?? new Date().toISOString();
  const result = new Map();
  for (const entry of entries) {
    const ticker = String(entry.ticker ?? '').trim();
    if (!ticker || result.has(ticker)) continue;
    const sector = typeof entry.sector === 'string' ? entry.sector.trim().toLowerCase() : null;
    const market = ['us', 'international'].includes(entry.market) ? entry.market : null;
    const financial = entry.financial || /^(financials?|financial services)$/.test(sector ?? '');
    const status = entry.fund ? 'excluded-fund' : financial ? 'excluded-financial' : !market ? 'unclassified-market' : 'candidate';
    const inputs = status === 'candidate' ? qualityScoreInputs(entry, { ...options, asOf: assessmentDate }) : {};
    const inputValues = inputs.values ?? {};
    const availableWeight = measures.reduce((sum, [id, weight]) => sum + (finite(inputValues[id]) ? weight : 0), 0);
    result.set(ticker, {
      ticker, sector, market, status, score: null, measuredWeight: 0, availableWeight, universeSize: 0,
      inputValues, inputRanks: {}, fiscalYear: inputs.fiscalYear ?? null,
      usesUndatedFilings: inputs.usesUndatedFilings ?? false
    });
  }
  for (const market of ['us', 'international']) {
    const sample = [...result.values()].filter(row => row.market === market && row.status === 'candidate');
    for (const measure of measures) rankedInputs(sample, measure);
    const composites = [];
    for (const row of sample) {
      const inputs = Object.values(row.inputRanks);
      row.measuredWeight = inputs.reduce((sum, input) => sum + input.weight, 0);
      if (row.measuredWeight < QUALITY_SCORE_METHOD.minimumWeight) {
        row.status = row.availableWeight < QUALITY_SCORE_METHOD.minimumWeight ? 'insufficient-weight' : 'insufficient-peers';
        continue;
      }
      const composite = inputs.reduce((sum, input) => sum + input.percentile * input.weight, 0) / row.measuredWeight;
      composites.push([row.ticker, composite]);
    }
    const overallRanks = percentiles(composites);
    for (const row of sample) {
      row.universeSize = composites.length;
      if (row.status !== 'candidate') continue;
      const score = overallRanks.get(row.ticker);
      row.score = finite(score) ? score : null;
      row.status = finite(score) ? 'proxy' : 'insufficient-peers';
    }
  }
  return [...result.values()];
}
