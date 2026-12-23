(function () {
  'use strict';

  const years = 5;
  const dayMs = 86400000;
  const purchaseOffsets = [1630, 1260, 920, 530, 205, 70];
  let marketRequest;
  const examples = [
    {
      id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9811', name: 'Bazooka', dividends: false, manual: 9, initial: 104000,
      weights: {NVDA: 16, GOOGL: 13, MSFT: 12, AMZN: 10, AMD: 9, AVGO: 8, AAPL: 7, META: 6, ANET: 6, CRWD: 5, NOW: 4, NET: 4}
    },
    {
      id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9812', name: 'Greenfield', dividends: false, manual: 7, initial: 99000,
      weights: {AMZN: 29, 'SAP.DE': 23, NOW: 19, JNJ: 16, 'MUV2.DE': 13}
    },
    {
      id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9813', name: 'Retirement', dividends: false, manual: 5, initial: 100700,
      weights: {MSFT: 55, JNJ: 45}
    },
    {
      id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9814', name: 'Dividends', dividends: true, manual: 4, initial: 101400,
      weights: {'ALV.DE': 14, 'MUV2.DE': 12, O: 11, 'TTE.PA': 10, KO: 9, JNJ: 8, JPM: 8, RIO: 7, 'DTE.DE': 7, MAIN: 6, 'CS.PA': 5, 'EOAN.DE': 3}
    },
    {
      id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9815', name: 'Mixed', dividends: true, manual: 6, initial: 99600,
      weights: {'SAP.DE': 26, KO: 23, AVGO: 19, O: 17, 'TTE.PA': 15}
    }
  ];

  function dateStamp(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
    const time = Date.parse(day);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day ? time : NaN;
  }

  function historicalClose(stock, start, end) {
    const history = stock?.price_returns;
    if (!history || history.currency !== stock.currency || !/^[A-Z]{3}$/.test(stock.currency) ||
        !['live', 'previous'].includes(history.source_status) || !Array.isArray(history.recent_closes)) return null;
    const through = dateStamp(history.as_of);
    if (!Number.isFinite(through)) return null;
    const closes = history.recent_closes.filter(row => {
      if (!Array.isArray(row)) return false;
      const [date, close] = row;
      const time = dateStamp(date);
      return time >= start && time <= Math.min(end, through) && Number.isFinite(close) && close > 0;
    }).sort((left, right) => left[0].localeCompare(right[0]));
    const first = closes[0];
    if (first && closes.some(([date, close]) => date === first[0] && close !== first[1])) return null;
    return first ?? null;
  }

  // Size the illustrative allocations in whole shares using the dashboard's EUR quotes.
  function settings(catalog, quote) {
    if (!Array.isArray(catalog) || typeof quote !== 'function') return null;
    const stocks = new Map(catalog.map(stock => [stock?.ticker, stock]));
    const customDepots = [];
    for (const {id, name, dividends, manual, initial, weights} of examples) {
      const shares = {};
      for (const [ticker, weight] of Object.entries(weights)) {
        const stock = stocks.get(ticker);
        const price = stock ? quote(stock)?.value : null;
        if (!Number.isFinite(price) || price <= 0) return null;
        const quantity = Math.round(initial * weight / 100 / price);
        if (quantity <= 0 || quantity > 1e9) return null;
        shares[ticker] = quantity;
      }
      customDepots.push({id, name, dividends, settings: {
        schemaVersion: 2, allocationMode: 'shares', initial, monthly: 0,
        source: 'manual', manual, years, shares, extraTickers: Object.keys(weights), migrated: true
      }});
    }
    return {customDepots, depotMeta: {tech: {deleted: true}, value: {deleted: true}}, overview: {years}};
  }

  const decimal = (value, digits) => value.toFixed(digits).replace('.', ',');
  function purchaseLine(price, shares, amount, day, digits = 3) {
    return [decimal(price, 4), decimal(shares, digits), decimal(amount, 2), day].join(';');
  }

  // Match the exact single lot used in the original demo, for browser-local migration.
  function legacyOpeningPurchase(stock, shares, fxRate, date) {
    const time = dateStamp(date);
    const row = historicalClose(stock, time, time);
    if (!row || !Number.isFinite(shares) || shares < 0.001 || shares > 1e9) return null;
    const rate = stock.currency === 'EUR' ? 1 : fxRate(stock.currency, date)?.rate;
    if (!Number.isFinite(rate) || rate <= 0) return null;
    const price = Number((row[1] / rate).toFixed(4));
    const amount = Number((price * shares).toFixed(2));
    return amount > 0 ? purchaseLine(price, shares, amount, date) : null;
  }

  function positionPurchases(id, ticker, holding, market, end) {
    if (!market?.rows?.length || !Number.isFinite(holding) || holding < 0.001 || holding > 1e9) return null;
    const precision = Number.isInteger(holding) ? 1 : 1000;
    const units = Math.round(holding * precision);
    if (Math.abs(units / precision - holding) > 1e-8) return null;
    const seed = [...id + ticker].reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 997, 0);
    const rows = market.rows.filter(({date, close}) => dateStamp(date) <= end && Number.isFinite(close) && close > 0);
    const dates = new Map();
    for (const [index, offset] of purchaseOffsets.entries()) {
      if (index === 2 && seed % 3 === 0) continue;
      const target = new Date(end - (offset + ((seed + index * 31) % 89) - 44) * dayMs).toISOString().slice(0, 10);
      const row = rows.find(({date}) => date >= target);
      if (row) dates.set(row.date, row);
    }
    const fills = [...dates.values()].slice(0, units);
    if (fills.length < Math.min(3, units)) return null;
    const weights = fills.map((_, index) => 11 + (seed + index * 17) % 21);
    let remaining = units, totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const lines = fills.map(({date, close}, index) => {
      const slotsLeft = fills.length - index - 1;
      const weight = weights[index];
      const count = Math.max(1, Math.min(remaining - slotsLeft, Math.round(remaining * weight / totalWeight)));
      remaining -= count;
      totalWeight -= weight;
      // The purchase ledger expects units and price as traded. It normalizes
      // them through the market's splits back to the current share basis.
      const factor = (market.splits ?? []).reduce((product, split) => split.date > date ? product * split.factor : product, 1);
      const shares = count / precision;
      if (!Number.isFinite(factor) || factor <= 0 || close * shares < 0.005) return null;
      return purchaseLine(close * factor, shares / factor, close * shares, date, 12);
    });
    return lines.every(Boolean) ? lines.join('\n') : null;
  }

  function openingPurchases(demoSettings, markets, asOfDate) {
    const end = dateStamp(asOfDate);
    if (!Number.isFinite(end) || !Array.isArray(demoSettings?.customDepots) || !(markets instanceof Map)) return null;
    const purchases = {};
    for (const {id, settings: depot} of demoSettings.customDepots) {
      purchases[id] = Object.fromEntries(Object.entries(depot?.shares ?? {}).flatMap(([ticker, quantity]) => {
        const fills = positionPurchases(id, ticker, quantity, markets.get(ticker), end);
        return fills ? [[ticker, fills]] : [];
      }));
    }
    return purchases;
  }

  function loadMarkets() {
    return marketRequest ??= fetch('/budenheim-price-history.json')
      .then(response => {
        if (!response.ok) throw new Error('Demo price history is unavailable');
        return response.json();
      })
      .then(({series}) => new Map(series.map(market => [market.ticker, market])))
      .catch(() => { marketRequest = undefined; return new Map(); });
  }

  const api = Object.freeze({settings, legacyOpeningPurchase, openingPurchases, loadMarkets});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.OpenProjectDemo = api;
})();
