(function () {
  'use strict';

  const initial = 100000;
  const years = 5;
  const dayMs = 86400000;
  const allocations = [0.55, 0.45];
  const examples = [
    {id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9801', name: 'Bazooka', dividends: false, manual: 9, tickers: ['AMD', 'AAPL']},
    {id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9802', name: 'Greenfield', dividends: false, manual: 7, tickers: ['MSFT', 'AMZN']},
    {id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9803', name: 'Retirement', dividends: false, manual: 5, tickers: ['QDVE.DE', 'VDIV.DE']},
    {id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9804', name: 'Dividends', dividends: true, manual: 4, tickers: ['ALV.DE', 'MUV2.DE']},
    {id: 'depot-d16a9800-062d-4ed1-8c74-f642583a9805', name: 'Mixed', dividends: true, manual: 6, tickers: ['SAP.DE', 'KO']}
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

  // These are illustrative allocations, sized with the same EUR quotes as the dashboard.
  function settings(catalog, quote) {
    if (!Array.isArray(catalog) || typeof quote !== 'function') return null;
    const stocks = new Map(catalog.map(stock => [stock?.ticker, stock]));
    const customDepots = [];
    for (const {id, name, dividends, manual, tickers} of examples) {
      const shares = {};
      for (const [index, ticker] of tickers.entries()) {
        const stock = stocks.get(ticker);
        const price = stock ? quote(stock)?.value : null;
        if (!Number.isFinite(price) || price <= 0) return null;
        const quantity = Math.round(initial * allocations[index] / price * 1000) / 1000;
        if (quantity <= 0 || quantity > 1e9) return null;
        shares[ticker] = quantity;
      }
      customDepots.push({id, name, dividends, settings: {
        schemaVersion: 2, allocationMode: 'shares', initial, monthly: 0,
        source: 'manual', manual, years, shares, extraTickers: [...tickers], migrated: true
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
    for (const {id, tickers} of examples) {
      const lots = {};
      for (const ticker of tickers) {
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
