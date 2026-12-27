import shoppingRecommendations from '../client/shopping-recommendations.js';
import { isDeepResearchPilotIsin } from './deep-research.mjs';

// The original HP Bazooka symbols without an ISIN in the public market feed.
const pilotIsins = new Map([
  ['GOOGL','US02079K3059'], ['META','US30303M1027'], ['AMZN','US0231351067'],
  ['NVDA','US67066G1040'], ['MSFT','US5949181045'], ['NOW','US81762P1021'],
  ['AAPL','US0378331005'], ['AMD','US0079031078'], ['ANET','US0404132054'],
  ['PANW','US6974351057'], ['CRWD','US22788C1053'], ['NET','US18915M1071']
]);
const DAYS = 86_400_000;

function normalizedName(value) {
  return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
    .toLocaleLowerCase('de-DE').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Derive candidates from the same saved membership, market snapshot, and rating as Shopping. */
export function buildFairValuePilotEntries(payload, settings, now = Date.now()) {
  if (payload?.schema_version !== 1 || !Array.isArray(payload.portfolios) || !settings) return [];
  const groups = payload.portfolios;
  const builtins = ['tech','value'].flatMap(id => {
    const group = groups.find(item => item?.id === id);
    const meta = settings.depotMeta?.[id];
    return group && meta?.deleted !== true ? [{
      name: meta?.name || group.name,
      settings: settings[id],
      stocks: group.stocks,
      dividends: id === 'value' && meta?.retirement !== true,
      individualOnly: group.tranche_policy === 'individual_only'
    }] : [];
  });
  const custom = Array.isArray(settings.customDepots) ? settings.customDepots : [];
  const depot = [...builtins, ...custom].find(item => normalizedName(item?.name) === 'hp bazooka');
  if (!depot) return [];

  const catalog = new Map();
  for (const group of [...groups, payload.security_universe]) {
    for (const stock of Array.isArray(group?.stocks) ? group.stocks : []) {
      if (typeof stock?.ticker === 'string' && typeof stock.name === 'string' && !catalog.has(stock.ticker)) catalog.set(stock.ticker, stock);
    }
  }
  const initial = Array.isArray(depot.stocks) ? depot.stocks : [];
  const extra = Array.isArray(depot.settings?.extraTickers) ? depot.settings.extraTickers : [];
  const members = new Map(initial.map(stock => [stock?.ticker, stock]));
  for (const ticker of extra) if (!members.has(ticker) && catalog.has(ticker)) members.set(ticker, catalog.get(ticker));

  const context = {
    individualOnly: depot.individualOnly === true,
    dividends: depot.dividends === true && depot.retirement !== true
  };
  const entries = [];
  for (const [ticker, stock] of members) {
    if (!stock?.name || depot.settings?.removed?.[ticker] === true) continue;
    const fallbackIsin = pilotIsins.get(ticker);
    const identity = shoppingRecommendations.listingIdentity(stock);
    const isin = identity.isin || fallbackIsin;
    if (!isDeepResearchPilotIsin(isin) || fallbackIsin && isin !== fallbackIsin) continue;
    const buy = shoppingRecommendations.display({ ...stock, ...identity }, payload, context, now).key === 'buy';
    entries.push({ isin, buy, ticker });
  }
  return entries;
}

/** History contains the latest successful refresh per ISIN, in Berlin calendar days. */
export function selectFairValueCandidate(entries, history, day) {
  const today = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(today) || new Date(today).toISOString().slice(0,10) !== day) throw new RangeError('Invalid refresh day.');
  const cutoff = new Date(today - 7 * DAYS).toISOString().slice(0,10);
  let oldest = null;
  let oldestDay;
  for (const entry of entries) {
    const refreshed = history.get(entry.isin) ?? '';
    if (entry.buy && refreshed <= cutoff) return entry;
    if (!oldest || refreshed < oldestDay) {
      oldest = entry;
      oldestDay = refreshed;
    }
  }
  return oldest;
}
