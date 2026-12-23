const assert = require('node:assert/strict');
const test = require('node:test');
const {settings, legacyOpeningPurchase, openingPurchases} = require('../client/open-project-demo.js');
const normalizeScenario = require('../client/scenario-validation.js');
const {normalizeMarket, parseTrades, reviewTrades} = require('../client/purchase-trades.js');
const {ledger} = require('../client/performance-model.js');

const composition = [
  ['Bazooka', ['NVDA', 'GOOGL', 'MSFT', 'AMZN', 'AMD', 'AVGO', 'AAPL', 'META', 'ANET', 'CRWD', 'NOW', 'NET'], false],
  ['Greenfield', ['AMZN', 'SAP.DE', 'NOW', 'JNJ', 'MUV2.DE'], false],
  ['Retirement', ['MSFT', 'JNJ'], false],
  ['Dividends', ['ALV.DE', 'MUV2.DE', 'O', 'TTE.PA', 'KO', 'JNJ', 'JPM', 'RIO', 'DTE.DE', 'MAIN', 'CS.PA', 'EOAN.DE'], true],
  ['Mixed', ['SAP.DE', 'KO', 'AVGO', 'O', 'TTE.PA'], true]
];
const tickers = [...new Set(composition.flatMap(([, positions]) => positions))];
const catalog = tickers.map((ticker, index) => Object.freeze({ticker, dummyPriceEUR: 40.12 + index * 12.31}));
const quote = stock => ({value: stock.dummyPriceEUR});

test('demo creates five stable scenarios with distinct catalogue positions', () => {
  const state = settings(catalog, quote);
  assert.deepEqual(state.customDepots.map(depot => [depot.name, depot.settings.extraTickers, depot.dividends]), composition);
  const ids = state.customDepots.map(depot => depot.id);
  assert.equal(new Set(ids).size, 5);
  for (const id of ids) assert.match(id, /^depot-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(settings([...catalog].reverse(), quote), state);
  assert.deepEqual(state.depotMeta, {tech: {deleted: true}, value: {deleted: true}});
  assert.deepEqual(state.overview, {years: 5});
});

test('each scenario has a distinct initial value around €100,000 and valid whole-share allocations', () => {
  const depots = settings(catalog, quote).customDepots;
  assert.deepEqual(depots.map(depot => depot.settings.initial), [104000, 99000, 100700, 101400, 99600]);
  for (const depot of depots) {
    const scenario = depot.settings;
    const validated = normalizeScenario(scenario, () => assert.fail('Invalid scenario settings'), true);
    assert.deepEqual(validated, scenario);
    assert.equal(scenario.years, 5);
    assert.equal(scenario.source, 'manual');
    assert.equal(scenario.allocationMode, 'shares');
    assert.deepEqual(Object.keys(scenario.shares), scenario.extraTickers);
    let value = 0;
    let roundingLimit = 0;
    const positionValues = [];
    for (const ticker of scenario.extraTickers) {
      const price = catalog.find(stock => stock.ticker === ticker).dummyPriceEUR;
      const quantity = scenario.shares[ticker];
      assert.ok(Number.isInteger(quantity) && quantity > 0);
      value += quantity * price;
      roundingLimit += price / 2;
      positionValues.push(quantity * price);
    }
    assert.ok(Math.max(...positionValues) / Math.min(...positionValues) > 1.15);
    assert.ok(Math.abs(value - scenario.initial) <= roundingLimit);
  }
});

test('does not seed a partial demo when a catalogue position or valid EUR quote is missing', () => {
  assert.equal(settings(catalog.slice(0, -1), quote), null);
  assert.equal(settings(null, quote), null);
  assert.equal(settings(catalog, null), null);
  for (const unavailable of [null, {}, {value: 0}, {value: -1}, {value: '1'}, {value: Infinity}, {value: 1e-10}, {value: 1e10}]) {
    assert.equal(settings(catalog, stock => stock.ticker === 'KO' ? unavailable : quote(stock)), null);
  }
});

test('does not persist changes to one illustrative workspace in another', () => {
  const state = settings(catalog, quote);
  state.customDepots[0].settings.shares.AMD = 1;
  state.customDepots[0].settings.extraTickers.push('EXTRA');
  state.depotMeta.tech.deleted = false;
  state.overview.years = 30;
  const fresh = settings(catalog, quote);
  assert.notEqual(fresh.customDepots[0].settings.shares.AMD, 1);
  assert.deepEqual(fresh.customDepots[0].settings.extraTickers, composition[0][1]);
  assert.equal(fresh.depotMeta.tech.deleted, true);
  assert.equal(fresh.overview.years, 5);
});

const catalogueWithHistory = catalog.map(stock => {
  const currency = stock.ticker.includes('.') ? 'EUR' : 'USD';
  return {...stock, currency, price_returns: {
    currency, source_status: 'live', as_of: '2026-10-20', recent_closes: [
      ['2026-10-15', 126.12], ['2026-10-09', 122.21], ['2026-10-13', 124.55]
    ]
  }};
});

test('the legacy fingerprint matches the old stored price, volume and share count', () => {
  const fx = (currency, day) => {
    assert.equal(currency, 'USD');
    assert.equal(day, '2026-10-13');
    return {rate: 1.24};
  };
  const found = catalogueWithHistory.find(stock => stock.ticker === 'KO');
  const lot = legacyOpeningPurchase(found, 17, fx, '2026-10-13');
  assert.equal(lot, '100,4435;17,000;1707,54;2026-10-13');
  assert.equal(legacyOpeningPurchase(found, 17, fx, '2026-10-10'), null);
});

const dates = Array.from({length: 60}, (_, index) => new Date(Date.UTC(2022, index, 15)).toISOString().slice(0, 10));
const markets = new Map(tickers.map((ticker, index) => [ticker, {
  from: dates[0], through:dates.at(-1),
  rows: dates.map((date, offset) => ({date, close: 10 + index + offset / 4})),
  splits: ticker === 'NVDA' ? [{date:'2024-06-10', factor:10}] : []
}]));
const asOf = '2026-12-23';

test('multi-year demo purchases price actual market days and exhaust holdings on the current split basis', () => {
  const demo = settings(catalog, quote);
  const result = openingPurchases(demo, markets, asOf);
  assert.deepEqual(result, openingPurchases(demo, markets, asOf));
  const firstDates = new Set();
  for (const {id, settings: scenario} of demo.customDepots) {
    assert.deepEqual(Object.keys(result[id]), scenario.extraTickers);
    for (const [ticker, lots] of Object.entries(result[id])) {
      const market = markets.get(ticker);
      const trades = reviewTrades(lots, market);
      assert.ok(trades.length >= 5 && trades.length <= 6);
      firstDates.add(trades[0].date);
      assert.ok(Date.parse(trades.at(-1).date) - Date.parse(trades[0].date) > 3 * 365 * 86400000);
      assert.equal(new Set(trades.map(trade => trade.date)).size, trades.length);
      let totalShares = 0;
      for (const trade of trades) {
        assert.equal(trade.chartPrice, market.rows.find(row => row.date === trade.date).close);
        assert.equal(trade.amount, Number((trade.price * trade.shares).toFixed(2)));
        totalShares += trade.shares * trade.price / trade.chartPrice;
      }
      assert.ok(Math.abs(totalShares - scenario.shares[ticker]) < 1e-8);
      const curve = ledger(market, trades);
      assert.ok(Math.abs(curve.at(-1).value - scenario.shares[ticker] * market.rows.at(-1).close) < 1e-8);
    }
  }
  assert.ok(firstDates.size > 2);
});

test('missing history does not affect other stocks or create synthetic price points', () => {
  const demo = {customDepots:[{id:'sample', settings:{shares:{MSFT:7.245, KO:8, AMD:0}}}]};
  const mixed = new Map(markets);
  mixed.set('KO', {rows:[{date:'2026-12-15',close:14},{date:'2026-12-16',close:15}]});
  const lots = openingPurchases(demo, mixed, asOf).sample;
  assert.deepEqual(Object.keys(lots), ['MSFT']);
  assert.ok(Math.abs(parseTrades(lots.MSFT).reduce((sum, trade) => sum + trade.shares, 0) - 7.245) < 1e-8);
  assert.equal(openingPurchases(demo, mixed, '2026-02-31'), null);
});

test('the published EUR archives provide multi-year purchase dates for every demo position', () => {
  const supplemental = require('../purchase-timing/budenheim-price-history.json').series;
  const archived = [...require('../purchase-timing/growth-market.json'), require('../purchase-timing/amd-market.json')];
  for (const market of supplemental) {
    assert.equal(market.priceCurrency, 'EUR');
    assert.equal(market.rows[0][0], market.from);
    assert.equal(market.rows.at(-1)[0], market.through);
    assert.ok(market.rows.every(([date, close], index) => close > 0 && (!index || date > market.rows[index - 1][0])));
  }
  const published = new Map([...archived, ...supplemental].map(market => [market.ticker, normalizeMarket(market)]));
  const demo = settings(catalog, quote);
  const histories = openingPurchases(demo, published, asOf);
  for (const {id, settings: scenario} of demo.customDepots) {
    assert.deepEqual(Object.keys(histories[id]), scenario.extraTickers);
    for (const [ticker, text] of Object.entries(histories[id])) {
      const market = published.get(ticker);
      const trades = reviewTrades(text, market);
      assert.ok(Date.parse(trades.at(-1).date) - Date.parse(trades[0].date) > 3 * 365 * 86400000);
      const final = ledger(market, trades).at(-1);
      assert.ok(Math.abs(final.value - scenario.shares[ticker] * market.rows.at(-1).close) < 1e-6);
    }
  }
});
