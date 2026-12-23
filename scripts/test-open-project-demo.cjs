const assert = require('node:assert/strict');
const test = require('node:test');
const {settings, openingPurchases} = require('../client/open-project-demo.js');
const normalizeScenario = require('../client/scenario-validation.js');
const {parseTrades} = require('../client/purchase-trades.js');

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

test('opening lots use the first in-range closes and the seeded share counts', () => {
  const demo = settings(catalogueWithHistory, quote);
  const fx = (currency, day) => {
    assert.equal(currency, 'USD');
    assert.equal(day, '2026-10-13');
    return {rate: 1.24};
  };
  const result = openingPurchases(demo, catalogueWithHistory, fx, '2026-10-10');
  assert.equal(Object.keys(result).length, 5);
  for (const {id, settings: scenario} of demo.customDepots) {
    assert.deepEqual(Object.keys(result[id]), scenario.extraTickers);
    for (const [ticker, lot] of Object.entries(result[id])) {
      assert.match(lot, /^\d+,\d{4};\d+,\d{3};\d+,\d{2};2026-10-13$/);
      const trades = parseTrades(lot);
      assert.equal(trades.length, 1);
      const [trade] = trades;
      const price = ticker.includes('.') ? 124.55 : Number((124.55 / 1.24).toFixed(4));
      assert.equal(trade.price, price);
      assert.equal(trade.shares, scenario.shares[ticker]);
      assert.equal(trade.amount, Number((price * trade.shares).toFixed(2)));
    }
  }
});

test('no simulated opening prices or lots are made up when the evidence is incomplete', () => {
  const demo = settings(catalogueWithHistory, quote);
  const fx = () => ({rate: 1.24});
  for (const invalid of ['2026-02-31', '2026-10-01', '2026-10-25']) {
    assert.equal(openingPurchases(demo, catalogueWithHistory, fx, invalid), null);
  }
  const altered = change => catalogueWithHistory.map(stock => stock.ticker === 'KO'
    ? {...stock, price_returns: {...stock.price_returns, ...change}} : stock);
  for (const change of [{currency:'EUR'}, {source_status:'initial'}, {as_of:'2026-10-06'},
    {recent_closes:[['2026-10-13', 0]]}, {recent_closes:[['2026-10-13', 12], ['2026-10-13', 13]]}]) {
    assert.equal(openingPurchases(demo, altered(change), fx, '2026-10-10'), null);
  }
  assert.equal(openingPurchases(demo, catalogueWithHistory, () => null, '2026-10-10'), null);
  demo.customDepots.at(-1).settings.shares.KO = 0;
  assert.equal(openingPurchases(demo, catalogueWithHistory, fx, '2026-10-10'), null);
});
