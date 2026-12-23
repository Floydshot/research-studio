(function () {
  'use strict';

  const years = 5;
  const dayMs = 86400000;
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

  // One simulated opening lot per position, using the recorded session close and EUR FX.
  function openingPurchases(demoSettings, catalog, fxRate, date) {
    const start = dateStamp(date);
    if (!Number.isFinite(start) || !Array.isArray(demoSettings?.customDepots) ||
        !Array.isArray(catalog) || typeof fxRate !== 'function') return null;
    const stocks = new Map(catalog.map(stock => [stock?.ticker, stock]));
    const depots = new Map(demoSettings.customDepots.map(depot => [depot?.id, depot?.settings]));
    const purchases = {};
    const decimal = (value, digits) => value.toFixed(digits).replace('.', ',');
    for (const {id, weights} of examples) {
      const lots = {};
      for (const ticker of Object.keys(weights)) {
        const stock = stocks.get(ticker);
        const shares = depots.get(id)?.shares?.[ticker];
        const row = historicalClose(stock, start, start + 5 * dayMs);
        if (!row || !Number.isFinite(shares) || shares < 0.001 || shares > 1e9) return null;
        const [day, close] = row;
        const rate = stock.currency === 'EUR' ? 1 : fxRate(stock.currency, day)?.rate;
        if (!Number.isFinite(rate) || rate <= 0) return null;
        const price = Number((close / rate).toFixed(4));
        const amount = Number((price * shares).toFixed(2));
        if (!Number.isFinite(amount) || amount <= 0) return null;
        lots[ticker] = [decimal(price, 4), decimal(shares, 3), decimal(amount, 2), day].join(';');
      }
      purchases[id] = lots;
    }
    return purchases;
  }

  const api = Object.freeze({settings, openingPurchases});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.OpenProjectDemo = api;
})();
