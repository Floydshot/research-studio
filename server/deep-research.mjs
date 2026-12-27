const SOURCE_URL = 'https://eulerpool.com/';
const API_ORIGIN = 'https://api.eulerpool.com';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_YEARS = 15;
const MAX_SEGMENTS = 30;

// HP Bazooka, the first personal Research pilot.
const PILOT_ISINS = new Set([
  'US02079K3059', 'US30303M1027', 'US0231351067', 'US67066G1040',
  'US5949181045', 'US81762P1021', 'US0378331005', 'US0079031078',
  'US0404132054', 'US6974351057', 'US22788C1053', 'US18915M1071'
]);

const financialFields = {
  revenue: ['revenue'],
  grossProfit: ['grossProfit', 'grossIncome'],
  operatingIncome: ['operatingIncome', 'ebit'],
  netIncome: ['netIncome'],
  operatingCashFlow: ['operatingCashFlow', 'netOperatingCashFlow'],
  freeCashFlow: ['freeCashFlow', 'fcf'],
  eps: ['eps'],
  dilutedEps: ['dilutedEps', 'diluted_eps']
};
const overviewNumbers = [
  'employees', 'price', 'week52High', 'week52Low', 'pe', 'ps', 'dividendYield',
  'fairValueIncome', 'fairValueRevenue'
];
const overviewText = ['ticker', 'name', 'country', 'sector', 'industry'];

export function validResearchIsin(value) {
  if (typeof value !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value)) return false;
  const digits = [...value].map(character => parseInt(character, 36)).join('');
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const weighted = Number(digit) * (index % 2 + 1);
    return total + Math.floor(weighted / 10) + weighted % 10;
  }, 0);
  return sum % 10 === 0;
}

export function isDeepResearchPilotIsin(value) { return PILOT_ISINS.has(value); }

function number(value) { return Number.isFinite(value) ? value : null; }
function text(value, maximum = 160) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximum) : null;
}
function currency(value) { return typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : null; }
function date(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function normalizeOverview(raw, isin) {
  // An ISIN check also prevents using prices resolved to a different share class.
  if (raw?.isin !== isin || !text(raw.name)) return null;
  return {
    isin,
    currency: currency(raw.currency),
    description: text(raw.description, 2500),
    ...Object.fromEntries(overviewText.map(field => [field, text(raw[field])])),
    ...Object.fromEntries(overviewNumbers.map(field => [field, number(raw[field])]))
  };
}

function normalizeRating(raw) {
  const rating = raw?.rating;
  if (!Number.isInteger(rating?.stars) || rating.stars < 1 || rating.stars > 5) return null;
  return {
    stars: rating.stars,
    uncertainty: ['low', 'medium', 'high', 'veryHigh'].includes(rating.uncertainty) ? rating.uncertainty : null,
    date: date(rating.date)
  };
}

function normalizeFinancials(raw, isin) {
  const reportingCurrency = currency(raw?.currency);
  if (raw?.isin !== isin || !reportingCurrency || raw.perYear !== 1 || !Array.isArray(raw.periods)
      || !Number.isInteger(raw.reported) || raw.reported < 1 || raw.reported > raw.periods.length) return null;

  const first = Math.max(0, raw.reported - MAX_YEARS);
  const years = [];
  const indices = [];
  for (let index = first; index < raw.reported; index++) {
    const period = date(raw.periods[index]);
    if (!period) continue;
    const data = Object.fromEntries(Object.entries(financialFields).map(([field, alternatives]) => [
      field, alternatives.map(key => number(raw.lines?.[key]?.[index])).find(value => value !== null) ?? null
    ]));
    indices.push(index);
    years.push({ date: period, label: text(raw.names?.[index], 24) ?? period.slice(0, 4), ...data });
  }
  if (!years.length) return null;

  const segments = [];
  for (const segment of Array.isArray(raw.segments) ? raw.segments.slice(0, MAX_SEGMENTS) : []) {
    const name = text(segment?.label);
    const group = text(segment?.basis, 40);
    if (!name || !group || !Array.isArray(segment.data)) continue;
    segments.push({ name, group, values: indices.map(index => number(segment.data[index])) });
  }
  if (!segments.length && years.every(({date: period, label, ...data}) => Object.values(data).every(value => value === null))) return null;
  // The OpenAPI describes the currency, but gives no monetary scale for the
  // general statement lines. Return the vendor values without converting them.
  return { currency: reportingCurrency, monetaryScale: null, years, segments };
}

const modules = {
  overview: { path: isin => '/api/1/equity/overview/' + isin, normalize: normalizeOverview },
  rating: { path: isin => '/api/1/desk/rating/' + isin, normalize: normalizeRating },
  financials: { path: isin => '/api/1/desk/financials/series/' + isin + '?period=annual', normalize: normalizeFinancials }
};

async function loadModule(module, isin, token, fetcher) {
  try {
    const response = await fetcher(API_ORIGIN + module.path(isin), {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000)
    });
    const remaining = name => {
      const value = response.headers.get(name);
      return /^\d{1,9}$/.test(value ?? '') ? Number(value) : null;
    };
    const quota = {
      remaining: remaining('X-RateLimit-Remaining'),
      remainingToday: remaining('X-RateLimit-Remaining-Day')
    };
    if (!response.ok || Number(response.headers.get('Content-Length')) > MAX_RESPONSE_BYTES) {
      await response.body?.cancel();
      return { status: response.status === 429 ? 'rate-limited' : 'unavailable', data: null, quota };
    }
    const raw = await response.text();
    const data = raw.length <= MAX_RESPONSE_BYTES ? module.normalize(JSON.parse(raw), isin) : null;
    return { status: data ? 'available' : 'unavailable', data, quota };
  } catch (_) {
    return { status: 'unavailable', data: null };
  }
}

// Each selected security uses at most three calls. Keep provider data out of
// persistent storage and never pass provider error bodies or headers onward.
export async function loadDeepResearch(isin, token, fetcher = fetch) {
  if (!validResearchIsin(isin)) throw new TypeError('Invalid research security.');
  const entries = Object.entries(modules);
  const results = token
    ? await Promise.all(entries.map(([, module]) => loadModule(module, isin, token, fetcher)))
    : entries.map(() => ({ status: 'not-configured', data: null }));
  const availableCount = results.filter(result => result.data !== null).length;
  let status = 'unavailable';
  if (!token) status = 'not-configured';
  else if (availableCount === results.length) status = 'ready';
  else if (availableCount) status = 'partial';
  else if (results.some(result => result.status === 'rate-limited')) status = 'rate-limited';
  const quota = Object.fromEntries(['remaining','remainingToday'].map(key => {
    const values = results.map(result => result.quota?.[key]).filter(Number.isInteger);
    return [key, values.length ? Math.min(...values) : null];
  }));
  return {
    source: 'Eulerpool',
    sourceUrl: SOURCE_URL,
    status,
    quota,
    sections: Object.fromEntries(entries.map(([name], index) => [name, results[index].status])),
    ...Object.fromEntries(entries.map(([name], index) => [name, results[index].data]))
  };
}
