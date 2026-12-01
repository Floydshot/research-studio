const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Run the real application functions and pure projection model without loading
// a browser, making HTTP requests, or touching any user's saved project state.
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const overview = fs.readFileSync(path.join(root, 'client/overview-model.js'), 'utf8');
function declaration(name) {
  const marker = '    function ' + name + '(';
  const start = html.indexOf(marker);
  assert.ok(start >= 0, 'actual application function exists: ' + name);
  const remainder = html.slice(start + marker.length);
  const end = /\n    (?:(?:async )?function |(?:const|let) [A-Za-z_$])/.exec(remainder);
  assert.ok(end, 'stable source boundary exists: ' + name);
  return html.slice(start, start + marker.length + end.index);
}
function constant(name) {
  const match = html.match(new RegExp('^    const ' + name + ' = [^\\n]+', 'm'));
  assert.ok(match, 'actual application constant exists: ' + name);
  return match[0];
}
const modelStart = html.indexOf('const FutureModel = (() => {');
const modelEnd = html.indexOf('\nconst PortfolioInput = ', modelStart);
assert.ok(modelStart >= 0 && modelEnd > modelStart);
const functions = [
  'projectDepotIds', 'futureRetirementDepotId', 'futureIsRetirementDepot', 'basePortfolio', 'portfolio', 'httpsSource',
  'futureUsesDividends', 'futureModelsDividends', 'futureValidInput',
  'futureDpsGrowthRate', 'futureCurrentDividendYield', 'futureAnnualNetPayout', 'futureSummary', 'futureYearTable',
  'overviewSummary', 'el',
  'futureInputIssues', 'futureInputMessage', 'futureDefaults', 'futureSettings',
  'projectSettingsSnapshot', 'saveFutureSettings', 'setFutureHorizon',
  'loadFutureSettings', 'createCustomDepot', 'futureCatalog', 'futureScenarioStocks',
  'futureFx', 'futureStockAssumptions', 'futureStartingValue', 'projectRetirementDepot', 'projectOutlookDepot',
  'emptyProjectDepot', 'calculateProjectDepot',
  'resetProjectView'
];

function historicalReturns(ticker, priceRate) {
  const history = {
    version: 1, source_status: 'live', currency: 'EUR', as_of: '2025-11-26', since: '2005-11-26',
    retrieved_at: '2025-11-27T08:00:00+01:00', source_url: 'https://finance.yahoo.com/quote/' + ticker + '/history/'
  };
  const periods = (first, second, third) => ({
    '5y': { value: first, start: '2020-11-26', end: history.as_of, annualized: true },
    '10y': { value: second, start: '2015-11-26', end: history.as_of, annualized: true },
    all: { value: third, start: history.since, end: history.as_of, annualized: true }
  });
  return {
    price_returns: { ...history, basis: 'price_return', periods: periods(priceRate, priceRate + 1, priceRate + 2) },
    returns: { ...history, basis: 'total_return', periods: periods(65, 66, 67) }
  };
}

const templateData = {
  portfolios: [
    { id: 'tech', name: 'Tech Stonks', cluster_order: ['Big Tech'], stocks: [
      { ticker: 'MSFT', name: 'Microsoft', cluster: 'Big Tech', price: 120, currency: 'USD' },
      { ticker: 'AAPL', name: 'Apple', cluster: 'Big Tech', price: 80, currency: 'USD' }
    ] },
    { id: 'value', name: 'Value Stonks', cluster_order: ['Versicherer'], stocks: [
      { ticker: 'ALV.DE', name: 'Allianz', cluster: 'Versicherer', price: 200, currency: 'EUR',
        dividend_annual: 10, dividend_growth: { status: 'confirmed', currency: 'EUR', projection_rate_pct: 8 },
        field_sources: { div_yield: 'live' }, div_yield: 5, ...historicalReturns('ALV.DE', 3) }
    ] },
    { id: 'classic', name: 'A24', cluster_order: ['Classic'], stocks: [] }
  ],
  security_universe: { stocks: [
    { ticker: 'TTE.PA', name: 'TotalEnergies', cluster: 'Energy', price: 60, currency: 'EUR',
      dividend_annual: 4, dividend_growth: { status: 'confirmed', currency: 'EUR', projection_rate_pct: 4.5 },
      field_sources: { div_yield: 'live' }, div_yield: 4 / 60 * 100, ...historicalReturns('TTE.PA', 9) }
  ] },
  fx_rates: { base: 'EUR', rates: { USD: 1.2 }, source_url: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
    as_of: '2026-11-25', status: 'live' }
};
const growthId = 'depot-11111111-1234-4567-89ab-0123456789ab';
const dividendId = 'depot-22222222-1234-4567-89ab-0123456789ab';
const emptyId = 'depot-33333333-1234-4567-89ab-0123456789ab';
const baseScenario = { schemaVersion: 2, allocationMode: 'weights', initial: 10000, monthly: 50,
  source: 'manual', manual: 7, years: 5, extend: true, reinvest: true, migrated: true,
  includeInOverview: true, excluded: {}, removed: {}, weights: {}, shares: {}, returnOverrides: {}, extraTickers: [] };
const saved = {
  tech: { ...baseScenario, allocationMode: 'shares', includeInOverview: false, years: 5,
    shares: { MSFT: 10, AAPL: 5 }, returnOverrides: { MSFT: 11.5 }, removed: { AAPL: true } },
  value: { ...baseScenario, years: 20, weights: { 'ALV.DE': 100 }, initial: 25000 },
  overview: { years: 15 },
  customDepots: [
    { id: growthId, name: 'Private Growth', dividends: false,
      settings: { ...baseScenario, allocationMode: 'shares', includeInOverview: false,
        shares: { MSFT: 2.5, 'TTE.PA': 10 }, returnOverrides: { MSFT: 12, 'TTE.PA': 14 },
        extraTickers: ['MSFT', 'TTE.PA'], years: 10 } },
    { id: dividendId, name: 'A20 Dividends', dividends: true,
      settings: { ...baseScenario, initial: 12000, monthly: 100, reinvest: false,
        weights: { 'TTE.PA': 100 }, extraTickers: ['TTE.PA'], dividendReturnBasis: 'total' } }
  ]
};

let checks = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const near = (actual, expected, message) => { assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8, message); checks++; };
const nodes = new Map();
const removedTabs = [], closedDialogs = [], destroyedCharts = [], resetModules = [];
function node(id) {
  if (!nodes.has(id)) nodes.set(id, { id, hidden: false, value: 'old private input', ...element(),
    remove() { removedTabs.push(id); }, close() { closedDialogs.push(id); } });
  return nodes.get(id);
}
function element() {
  return { children: [], textContent: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; this.cleared = true; } };
}
const writes = [], openWrites = [], storage = new Map();
let generated = 0;
const context = vm.createContext({
  console, URL, Intl, structuredClone,
  crypto: { randomUUID: () => (++generated).toString(16).padStart(8, '0') + '-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  document: { createElement: element, querySelectorAll(selector) {
    if (selector === '[data-custom-depot]') return [node('old-custom-tab')];
    if (selector.startsWith('dialog[open]')) return [node('old-modal')];
    return [];
  } },
  $: node,
  localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value); openWrites.push({ key, value }); } },
  window: { ProjectWorkspaces: { id: 'floyd', private: true, unlocked: true,
    save(value) { writes.push({ project: context.window.ProjectWorkspaces.id, settings: structuredClone(value) }); },
    flush: () => Promise.resolve() },
    StockRequests: { reset: () => resetModules.push('requests') }, ProjectImport: { reset: () => resetModules.push('import') },
    ProjectRemoval: { reset: () => resetModules.push('removal') }, CustomDepots: { reset: () => resetModules.push('depots') } },
  syncStudioView() {}, syncProjectPanels() {}, renderFilters() {}, render() {},
  fixture: structuredClone(templateData), supplied: structuredClone(saved)
});
const declarations = ['number', 'positive', 'fmt', 'futureNumber', 'futureMoney', 'futurePercent', 'FUTURE_STORAGE', 'futureStudio'].map(constant).join('\n');
vm.runInContext(`
const state={data:fixture,projectReady:true,portfolio:'tech',view:'future',overview:false,cluster:'Alle',search:'',selected:null,chart:null};
const returnsSort={tech:{key:'category'},value:{key:'category'}};
const overviewState={charts:[],request:0};
${declarations}
${html.slice(modelStart, modelEnd)}
${overview}
${functions.map(declaration).join('\n')}
`, context);
const run = source => vm.runInContext(source, context);
const json = source => JSON.parse(run('JSON.stringify(' + source + ')'));
const beforePublic = json('state.data');

run('loadFutureSettings(supplied)');
eq(json('projectDepotIds()'), ['tech', growthId, 'value', dividendId], 'Growth depots precede dividend depots');
eq(json('futureStudio.customDepots'), saved.customDepots.map(({ settings, ...metadata }) => metadata));
eq(run('futureSettings("tech").includeInOverview'), false);
eq(run(`futureSettings('${growthId}').includeInOverview`), false);
eq(json(`futureSettings('${growthId}').shares`), saved.customDepots[0].settings.shares);
eq(json(`futureSettings('${growthId}').returnOverrides`), saved.customDepots[0].settings.returnOverrides);
eq(run(`futureSettings('${dividendId}').reinvest`), false);
eq(run(`futureModelsDividends('${growthId}')`), false);
eq(run(`futureModelsDividends('${dividendId}')`), true);
for (const id of ['tech', 'value', growthId, dividendId]) eq(run(`futureSettings('${id}').years`), 15, 'shared restored horizon');
const snapshot = json('projectSettingsSnapshot()');
eq(snapshot.tech.shares, saved.tech.shares, 'base shares preserved');
eq(snapshot.tech.returnOverrides, saved.tech.returnOverrides, 'base overrides preserved');
eq(snapshot.customDepots[0].settings.shares, saved.customDepots[0].settings.shares);
eq(snapshot.customDepots[0].settings.includeInOverview, false);
eq(snapshot.customDepots[1].settings.reinvest, false);
eq(snapshot.customDepots[0].name, 'Private Growth');
// Use the original serialized snapshot for an actual fresh-session round trip.
context.roundTrip = structuredClone(snapshot);
run('futureStudio.settings={};loadFutureSettings(roundTrip)');
eq(json('projectSettingsSnapshot()'), snapshot, 'save/load snapshot round-trip is lossless');
run(`futureSettings('${growthId}').shares.MSFT=99`);
eq(snapshot.customDepots[0].settings.shares.MSFT, 2.5, 'snapshot is detached from mutable inputs');
run('futureStudio.settings={};loadFutureSettings(roundTrip)');
run('setFutureHorizon(30)');
for (const id of ['tech', 'value', growthId, dividendId]) eq(run(`futureSettings('${id}').years`), 30, 'horizon updates every depot');
eq(writes.at(-1).project, 'floyd');
eq(writes.at(-1).settings.overview.years, 30);
eq(writes.at(-1).settings.customDepots.length, 2);
eq(run('setFutureHorizon(13)'), false);

const canonical = run(`futureScenarioStocks(futureSettings('${growthId}'),'${growthId}')[0]===futureCatalog().find(stock=>stock.ticker==='MSFT')`);
eq(canonical, true, 'custom positions resolve canonical catalog objects');
eq(json(`futureScenarioStocks(futureSettings('${growthId}'),'${growthId}').map(stock=>stock.ticker)`), ['MSFT', 'TTE.PA']);
run(`futureSettings('${growthId}').removed.MSFT=true`);
eq(json(`futureScenarioStocks(futureSettings('${growthId}'),'${growthId}').map(stock=>stock.ticker)`), ['TTE.PA']);
eq(json('futureScenarioStocks(futureSettings("tech"),"tech").map(stock=>stock.ticker)'), ['MSFT'], 'base membership removal still applies');
eq(json('state.data'), beforePublic, 'scenario metadata never mutates public market feed');
run(`delete futureSettings('${growthId}').removed.MSFT`);
const growthAssumption = json(`futureStockAssumptions(futureCatalog().find(stock=>stock.ticker==='TTE.PA'),futureSettings('${growthId}'),'${growthId}')`);
eq(growthAssumption.totalReturnPct, 14, 'card override wins over manual base');
eq(growthAssumption.dividendYieldPct, 0, 'growth depot excludes dividend yield');
eq(run(`futureDpsGrowthRate(futureSettings('${growthId}'),'${growthId}')`), undefined, 'growth depot excludes the dividend increase input');
eq(growthAssumption.problem, null);
near(growthAssumption.valueEUR, 600);
near(growthAssumption.weight, 600);
run(`futureSettings('${growthId}').shares['TTE.PA']=null`);
const unfinishedQuantity = json(`futureStockAssumptions(futureCatalog().find(stock=>stock.ticker==='TTE.PA'),futureSettings('${growthId}'),'${growthId}')`);
eq(unfinishedQuantity.weight, null, 'unfinished shares never become a finite capital weight');
eq(unfinishedQuantity.problemField, 'quantity');
assert.match(run(`calculateProjectDepot('${growthId}',15).result.error`), /Shares/); checks++;
run(`futureSettings('${growthId}').shares['TTE.PA']=10`);
const dividendAssumption = json(`futureStockAssumptions(futureCatalog().find(stock=>stock.ticker==='TTE.PA'),futureSettings('${dividendId}'),'${dividendId}')`);
near(dividendAssumption.dividendYieldPct, 4 / 60 * 100);
near(dividendAssumption.growth.projection_rate_pct, 4.5, 'the source dividend-growth observation stays available');
eq(dividendAssumption.problem, null);
const growthEntry = json(`calculateProjectDepot('${growthId}',15)`);
eq(growthEntry.dividends, false);
eq(growthEntry.includeInOverview, false);
eq(growthEntry.result.error, undefined);
near(growthEntry.result.initial, 850);
near(growthEntry.result.final.cash, 0);
near(growthEntry.result.final.dividendsCumulative, 0);
const dividendEntry = json(`calculateProjectDepot('${dividendId}',15)`);
eq(dividendEntry.dividends, true);
eq(dividendEntry.result.error, undefined);
assert.ok(dividendEntry.result.final.last12MonthsDividendsNet > 0); checks++;
const annualNetPayout = run('futureAnnualNetPayout');
const payoutSeries = dividendEntry.result.series;
const reinvestedResult = json("calculateProjectDepot('value',15).result");
const mixedResult = json(`window.aggregateOverview([calculateProjectDepot('value',15),calculateProjectDepot('${dividendId}',15)],15)`);
for (const year of [1, 2, 15]) {
  const month = year * 12;
  const paid = payoutSeries[month];
  const reinvested = reinvestedResult.series[month];
  assert.ok(reinvested.last12MonthsDividends > 0, 'reinvestment still generates gross dividends'); checks++;
  near(annualNetPayout(dividendEntry.result, year), paid.last12MonthsDividendsNet,
    'yearly payout excludes amounts paid in previous years');
  near(annualNetPayout(reinvestedResult, year), 0, 'reinvestment yields no cash payout');
  near(annualNetPayout(mixedResult, year), paid.last12MonthsDividendsNet, 'mixed Overview counts only dividends paid out');
  near(mixedResult.series[month].last12MonthsDividends, paid.last12MonthsDividends + reinvested.last12MonthsDividends,
    'mixed Overview still reports gross dividends from both depots');
}
eq(annualNetPayout(dividendEntry.result, 0), null, 'the starting point has no previous-year window');
eq(annualNetPayout(dividendEntry.result, 16), null, 'a window beyond the projection is unavailable');
const incompletePayout = { series: [...payoutSeries] };
incompletePayout.series[12] = { ...payoutSeries[12], cash: null };
eq(annualNetPayout(incompletePayout, 2), null, 'a missing starting cash balance is unavailable rather than a zero payout');
const cellText = element => element.children.map(row => row.children.map(cell => cell.textContent));
const annualTableBody = node('future-year-body');
const annualTableParts = { thead: element(), caption: element() };
annualTableBody.closest = () => ({ querySelector: section => annualTableParts[section] });
const displayCustomDividend = () => {
  run(`{
    const id = '${dividendId}', entry = calculateProjectDepot(id, 15);
    state.portfolio = id;
    futureSummary(entry.rows, entry.settings, entry.result, entry.result.initial, false);
    futureYearTable(entry.result, entry.settings, false);
    state.portfolio = 'tech';
  }`);
  return { summary: cellText(node('summary')), annual: cellText(annualTableBody), modeHidden: node('future-year-mode').hidden };
};
const payoutDisplay = displayCustomDividend();
const payoutInFinalYear = payoutSeries[180].last12MonthsDividendsNet;
const finalYearPayout = run(`futureMoney(${payoutInFinalYear}, false)`);
const finalYearMonthlyPayout = run(`futureMoney(${payoutInFinalYear / 12}, false)`);
const zeroEuros = run('futureMoney(0, false)');
eq(payoutDisplay.summary[1][0], 'Netto-Dividenden heute', 'the current dividend estimate is labelled separately from cash paid out');
eq(payoutDisplay.summary[3], ['Auszahlung netto Jahr 15', finalYearPayout],
  'the end-year KPI displays the actual annual payout');
eq(cellText(annualTableParts.thead)[0].slice(-2), ['Auszahlung im Jahr (netto)', 'Ø Auszahlung pro Monat (netto)'],
  'the annual table labels both payout amounts');
eq(payoutDisplay.annual[14].slice(-2), [finalYearPayout, finalYearMonthlyPayout], 'the table shows annual and average monthly actual cash payouts');
eq(payoutDisplay.modeHidden, true, 'the reinvestment status is hidden when cash is paid out');
run(`futureSettings('${dividendId}').reinvest=true`);
const reinvestedDisplay = displayCustomDividend();
eq(reinvestedDisplay.summary[1], payoutDisplay.summary[1], 'the current dividend estimate survives switching to reinvestment');
eq(reinvestedDisplay.summary[3], ['Auszahlung netto Jahr 15', zeroEuros],
  'the end-year cash payout KPI reads zero when reinvesting');
eq(reinvestedDisplay.modeHidden, false, 'the reinvestment status is visible while reinvesting');
assert.ok(reinvestedDisplay.annual.every(row => row[2] !== zeroEuros && row[3] === zeroEuros && row[4] === zeroEuros),
  'all annual rows pair positive gross dividends with zero annual and monthly cash while reinvesting'); checks++;
run(`futureSettings('${dividendId}').reinvest=false`);
run(`overviewSummary(window.aggregateOverview([calculateProjectDepot('value',15),calculateProjectDepot('${dividendId}',15)],15),15)`);
eq(cellText(node('overview-summary'))[3], ['Auszahlung netto Jahr 15', finalYearPayout],
  'the mixed Overview KPI excludes reinvested dividends from actual payouts');
eq(run(`futureDpsGrowthRate(futureSettings('${dividendId}'),'${dividendId}')`), 0, 'existing dividend depots get the annual dividend input');
eq(run(`futureSettings('${dividendId}').dividendReturnBasis`), 'price', 'existing dividend depots replace the legacy total-return marker');
eq(run(`futureSettings('${dividendId}').manual`), 7, 'an existing depot retains its entered percentage');
near(dividendEntry.result.weightedPriceReturnPct, 7, 'the saved percentage now applies solely to the stock price');
run(`futureSettings('${dividendId}').monthly=0`);
const legacyZeroGrowth = json(`calculateProjectDepot('${dividendId}',5).result`);
near(legacyZeroGrowth.final.portfolio, 12000 * 1.07 ** 5, 'the old marker cannot subtract dividends from the stock price path');
near(legacyZeroGrowth.final.last12MonthsDividendsNet, legacyZeroGrowth.series[12].last12MonthsDividendsNet, 'the default per-share dividend remains flat');
run(`futureSettings('${dividendId}').dividendGrowthPct=5`);
const legacyDividendGrowth = json(`calculateProjectDepot('${dividendId}',5).result`);
near(legacyDividendGrowth.final.portfolio, legacyZeroGrowth.final.portfolio, 'cash dividend growth stays separate from the legacy price path');
near(legacyDividendGrowth.final.last12MonthsDividendsNet, legacyZeroGrowth.series[12].last12MonthsDividendsNet * 1.05 ** 4, 'an existing depot compounds the dividend per share');
run(`futureSettings('${dividendId}').returnOverrides['TTE.PA']=11`);
near(run(`calculateProjectDepot('${dividendId}',5).result.final.portfolio`), 12000 * 1.11 ** 5, 'an individual override on an existing depot also applies only to the price');
run(`delete futureSettings('${dividendId}').returnOverrides['TTE.PA']`);
for (const [source, rate] of [['5y', 9], ['10y', 10], ['all', 11]]) {
  run(`futureSettings('${dividendId}').source='${source}'`);
  near(run(`calculateProjectDepot('${dividendId}',5).result.weightedPriceReturnPct`), rate, 'existing custom depots use price-only historical returns just like HP Dividends');
}
run(`futureSettings('${dividendId}').source='manual'`);
run(`futureSettings('${dividendId}').monthly=100; delete futureSettings('${dividendId}').dividendGrowthPct`);

run(`futureStudio.customDepots.push({id:'${emptyId}',name:'Empty new',dividends:true});
futureStudio.settings['${emptyId}']={...futureDefaults(),initial:0,monthly:0,years:15,migrated:true};`);
const empty = json(`calculateProjectDepot('${emptyId}',15)`);
eq(empty.result.error, undefined, 'empty zero-value custom depot is valid');
near(empty.result.initial, 0);
near(empty.result.final.portfolio, 0);
near(empty.result.final.last12MonthsDividendsNet, 0);
eq(empty.result.series.length, 181);
eq(run(`window.aggregateOverview([calculateProjectDepot('${dividendId}',15),calculateProjectDepot('${emptyId}',15)],15).error`), undefined, 'empty custom depot does not block Overview');
const withEmpty = json(`window.aggregateOverview([calculateProjectDepot('${dividendId}',15),calculateProjectDepot('${emptyId}',15)],15)`);
near(withEmpty.final.portfolio, dividendEntry.result.final.portfolio);
run(`futureSettings('${emptyId}').initial=1000`);
assert.match(run(`calculateProjectDepot('${emptyId}',15).result.error`), /Positionen/); checks++;
run(`futureSettings('${emptyId}').initial=0;futureSettings('${emptyId}').monthly=100`);
assert.match(run(`calculateProjectDepot('${emptyId}',15).result.error`), /Positionen/); checks++;
run(`futureSettings('${emptyId}').monthly=0`);

run(`const originalExistingDepots=projectSettingsSnapshot();
const withLegacySplit=structuredClone(originalExistingDepots);
const splitSettings=withLegacySplit.customDepots.find(item=>item.id==='${dividendId}').settings;
delete splitSettings.dividendReturnBasis;
splitSettings.dividendProjection={mode:'separate',priceGrowthPct:4,dividendGrowthPct:6};
splitSettings.source='10y';
splitSettings.returnOverrides['TTE.PA']=90;
loadFutureSettings(withLegacySplit);`);
eq(run(`futureSettings('${dividendId}').dividendReturnBasis`), 'price', 'an older split model in a non-HP depot retains its price basis');
eq(run(`futureSettings('${dividendId}').source`), 'manual', 'the previously selected split inputs remain active');
near(run(`calculateProjectDepot('${dividendId}',5).result.weightedPriceReturnPct`), 4, 'the original separately-entered price rate survives migration without reactivating dormant total-return overrides');
eq(run(`futureDpsGrowthRate(futureSettings('${dividendId}'),'${dividendId}')`), 6, 'the original separately-entered dividend growth survives migration');
run(`withLegacySplit.customDepots.find(item=>item.id==='${dividendId}').retirement=true; loadFutureSettings(withLegacySplit)`);
eq(run(`futureDpsGrowthRate(futureSettings('${dividendId}'),'${dividendId}')`), undefined, 'a retirement plan stays outside the dividend inputs');
run('loadFutureSettings(originalExistingDepots)');

const beforeCreateSaves = writes.length;
run(`createCustomDepot({name:' Neues Wachstum ',dividends:false},{projectId:'floyd',isCurrent:()=>true})`);
const newId = run('state.portfolio');
assert.match(newId, /^depot-[0-9a-f-]+$/); checks++;
eq(run(`futureScenarioStocks(futureSettings('${newId}'),'${newId}').length`), 0, 'new depot starts empty');
eq(run(`futureSettings('${newId}').initial`), 0, 'new depot never invents starting capital');
eq(run(`futureSettings('${newId}').monthly`), 0);
eq(run('state.view'), 'future');
eq(run(`futureModelsDividends('${newId}')`), false);
eq(run(`futureSettings('${newId}').years`), 30);
eq(writes.length, beforeCreateSaves + 1);
eq(writes.at(-1).project, 'floyd');
eq(writes.at(-1).settings.customDepots.at(-1).name, 'Neues Wachstum');
run("createCustomDepot({name:'Neue Dividenden',dividends:true},{projectId:'floyd',isCurrent:()=>true})");
const newDividendId = run('state.portfolio');
eq(run(`futureSettings('${newDividendId}').dividendReturnBasis`), 'price', 'new dividend depots start with a price-return assumption');
eq(run(`futureDpsGrowthRate(futureSettings('${newDividendId}'),'${newDividendId}')`), 0, 'new dividend depots start with zero per-share growth');
eq(writes.at(-1).settings.customDepots.at(-1).settings.dividendReturnBasis, 'price', 'the new basis is persisted from creation');
run(`const newIncomeSettings=projectSettingsSnapshot(); loadFutureSettings(newIncomeSettings)`);
eq(run(`futureSettings('${newDividendId}').dividendReturnBasis`), 'price', 'the new price basis survives reload');
const createdCount = run('futureStudio.customDepots.length');
for (const expression of [
  `createCustomDepot({name:'Bad',dividends:true},{projectId:'ts',isCurrent:()=>true})`,
  `createCustomDepot({name:'Bad',dividends:true},{projectId:'floyd',isCurrent:()=>false})`,
  `createCustomDepot({name:'Neues Wachstum',dividends:true},{projectId:'floyd',isCurrent:()=>true})`
]) { assert.throws(() => run(expression)); checks++; }
eq(run('futureStudio.customDepots.length'), createdCount, 'invalid create never changes collection');

run(`returnsSort['${growthId}']={key:'name'};state.chart={destroy:()=>destroyedCharts.push('research')};`);
// A host-side spy is needed only for this reset callback; all reset logic is real.
context.destroyedCharts = destroyedCharts;
run('resetProjectView()');
eq(json('futureStudio.customDepots'), []);
eq(json('futureStudio.settings'), {});
eq(run('state.projectReady'), false);
eq(run('state.portfolio'), 'tech');
eq(run(`returnsSort['${growthId}']`), undefined);
eq(destroyedCharts, ['research']);
eq(removedTabs.includes('old-custom-tab'), true);
eq(closedDialogs.includes('old-modal'), true);
eq(resetModules.includes('depots'), true);

context.window.ProjectWorkspaces.id = 'ts';
run('loadFutureSettings({tech:{schemaVersion:2},value:{schemaVersion:2},overview:{years:10}})');
eq(json('projectDepotIds()'), ['tech', 'value'], 'another private project does not inherit Floyd depots');
eq(json('projectSettingsSnapshot().customDepots'), []);
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"), 0, 'TS dividend depots have the dividend increase input');
eq(run("futureDpsGrowthRate(futureSettings('tech'),'tech')"), undefined, 'TS growth depots stay free of dividend controls');
eq(run("calculateProjectDepot('value',5).result.error"), undefined, 'a TS dividend depot projects with the unified inputs');
run('state.projectReady=true;saveFutureSettings()');
eq(writes.at(-1).project, 'ts');
eq(writes.at(-1).settings.customDepots.length, 0);

run('resetProjectView()');
context.window.ProjectWorkspaces.id = 'open'; context.window.ProjectWorkspaces.private = false;
storage.set('research-studio-open-v1', JSON.stringify(saved));
run('loadFutureSettings()');
eq(json('projectDepotIds()'), ['tech', 'value'], 'Open never hydrates private custom metadata');
eq(json('projectSettingsSnapshot().customDepots'), []);
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"), 0, 'Open dividend depots share the same default growth input');
eq(run("calculateProjectDepot('value',5).result.error"), undefined, 'an Open dividend depot projects with the unified inputs');
const privateWritesBeforeOpen = writes.length;
run('state.projectReady=true;saveFutureSettings()');
eq(writes.length, privateWritesBeforeOpen, 'Open does not call private state save');
eq(openWrites.length, 1);
eq(JSON.parse(openWrites[0].value).customDepots.length, 0);
assert.throws(() => run(`createCustomDepot({name:'Public attempt',dividends:true},{projectId:'open',isCurrent:()=>true})`)); checks++;
eq(json('state.data'), beforePublic, 'public catalog is unchanged after all create/reset/scenario operations');

Object.assign(context.window.ProjectWorkspaces,{id:'floyd',private:true,unlocked:true});
run(`
  loadFutureSettings({
    depotMeta:{value:{name:'HP Dividends'}},
    value:{schemaVersion:2,migrated:true,initial:250000,manual:7,monthly:0,
      weights:{'ALV.DE':25,'TTE.PA':75},extraTickers:['TTE.PA'],
      reinvest:false,
      dividendGrowthScenario:{total:{source:'manual',manualRatePct:5},separate:{source:'10y',manualRatePct:3}}},
    overview:{years:5}
  });
`);
eq(run("futureSettings('value').dividendReturnBasis"),'price');
eq(run("futureSettings('tech').dividendReturnBasis"),undefined);
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),0,'legacy yield growth is never migrated as dividend growth');
const zeroGrowthResult = json("calculateProjectDepot('value',5).result");
eq(zeroGrowthResult.error, undefined, 'zero-growth default calculates the projection');
near(zeroGrowthResult.final.portfolio,250000 * 1.07 ** 5,'with payout, zero dividend growth preserves the pure price path');
assert.ok(zeroGrowthResult.series[12].last12MonthsDividendsNet > 0,'zero growth still pays the existing dividend'); checks++;
for (const year of [2,3,4,5]) {
  near(zeroGrowthResult.series[year * 12].last12MonthsDividendsNet,zeroGrowthResult.series[12].last12MonthsDividendsNet,'without new shares, dividend payouts stay flat');
}
run("futureSettings('value').dividendGrowthPct=null; loadFutureSettings(projectSettingsSnapshot())");
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),0,'saved blank defaults to zero');
eq(json("calculateProjectDepot('value',5).result.series"),zeroGrowthResult.series,'saved blank produces the same chart data');
run("futureSettings('value').dividendGrowthPct=0");
eq(json("calculateProjectDepot('value',5).result.series"),zeroGrowthResult.series,'explicit zero produces the same chart data');
run("futureSettings('value').reinvest=true");
assert.ok(run("calculateProjectDepot('value',5).result.final.last12MonthsDividendsNet") > zeroGrowthResult.final.last12MonthsDividendsNet,'reinvestment adds dividend-paying shares at zero per-share growth'); checks++;
run("futureSettings('value').reinvest=false; delete futureSettings('value').dividendGrowthPct");
run("futureSettings('value').dividendGrowthScenario.separate.source='manual'");
run("futureSettings('value').dividendGrowthScenario.separate.manualRatePct=null");
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),0,'legacy blank per-share input defaults to zero');
run("futureSettings('value').dividendGrowthScenario.separate.manualRatePct=3");
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),3,'reuse legacy separate-model per-share input');
run("futureSettings('value').dividendGrowthPct=5");
eq(run("calculateProjectDepot('value',30).result.weightedPriceReturnPct"),7,'manual scenario is an annual price assumption');
near(run("calculateProjectDepot('value',30).result.final.portfolio"),250000 * 1.07 ** 30,'30-year price valuation stays independent of dividend payouts');
near(run("calculateProjectDepot('value',5).result.series[24].last12MonthsDividends / calculateProjectDepot('value',5).result.series[12].last12MonthsDividends"),1.05,'payout with fixed shares follows annual DPS growth');
run("futureSettings('value').returnOverrides['ALV.DE']=9");
near(run("calculateProjectDepot('value',5).result.weightedPriceReturnPct"),7.5,'individual price assumption overrides the scenario rate');
run("delete futureSettings('value').returnOverrides['ALV.DE']");
for (const [source,rate] of [['5y',7.5],['10y',8.5],['all',9.5]]) {
  run(`futureSettings('value').source='${source}'`);
  near(run("calculateProjectDepot('value',5).result.weightedPriceReturnPct"),rate,'historical scenario uses only historical closing prices');
}
run("futureSettings('value').source='5y'; state.data.portfolios[1].stocks[0].price_returns=null");
eq(run("calculateProjectDepot('value',5).result.error"),'Bitte Renditebasis anpassen','missing historical prices never fall back to a total return');
run(`
  delete futureSettings('value').dividendReturnBasis;
  futureSettings('value').dividendProjection={mode:'separate',priceGrowthPct:3,dividendGrowthPct:null};
  const legacyHpSplit=projectSettingsSnapshot(), loadedMarketData=state.data;
  state.data=null;
  loadFutureSettings(legacyHpSplit);
  state.data=loadedMarketData;
`);
eq(run("futureSettings('value').source"),'manual','legacy split model uses the unified price control');
eq(run("futureSettings('value').manual"),3,'legacy separately-entered price is retained');
eq(json("calculateProjectDepot('value',5).result.final.positions.map(row=>row.dividendGrowthPct)"),[5,5],'independent model applies the same common per-share growth');
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),5,'new shared input survives reload');
context.window.ProjectWorkspaces.id = 'ts';
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),5,'a dividend depot retains its explicit dividend increase in any workspace');
context.window.ProjectWorkspaces.id = 'floyd';
run("futureSettings('value').dividendGrowthPct=5; futureSettings('value').source='manual'; futureSettings('value').manual=7; delete futureSettings('value').dividendCalculation");
const defaultProjection = json("calculateProjectDepot('value',30).result");
eq(defaultProjection.error,undefined,'HP Dividends projects with no dividend calculation setting');
near(defaultProjection.series[24].last12MonthsDividends / defaultProjection.series[12].last12MonthsDividends,1.05,'the default growth input applies to the cash dividend per share');
run("const legacyDividendSettings=projectSettingsSnapshot(); legacyDividendSettings.value.dividendCalculation='finanzfluss'; loadFutureSettings(legacyDividendSettings)");
eq(run("futureDpsGrowthRate(futureSettings('value'),'value')"),5,'the existing percentage survives loading an older dividend calculation setting');
const legacyProjection = json("calculateProjectDepot('value',30).result");
eq(legacyProjection.series,defaultProjection.series,'the removed calculation choice has no effect on the projection');
near(legacyProjection.final.portfolio,250000 * 1.07 ** 30,'the legacy setting does not alter the pure price path');
near(run("futureCurrentDividendYield([{included:true,weight:30,dividendYieldPct:2},{included:true,weight:70,dividendYieldPct:6},{included:false,weight:100,dividendYieldPct:20}])"),4.8,'current yield uses selected capital weights');
near(run("futureCurrentDividendYield([{included:true,weight:2000,dividendYieldPct:6},{included:true,weight:8000,dividendYieldPct:0}])"),1.2,'current yield weights by position value in shares mode including non-payers');
eq(run("futureCurrentDividendYield([{included:false,weight:100,dividendYieldPct:6}])"),null,'empty selection has no current yield');
eq(run("futureCurrentDividendYield([{included:true,weight:100,dividendYieldPct:null}])"),null,'missing included yield is not silently replaced');
console.log('PASS', checks, 'actual custom-depot settings, projection, shared-horizon, empty-state and project-isolation integration checks');
