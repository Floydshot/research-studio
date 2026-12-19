(function () {
  'use strict';
  const TICKER = /^[A-Za-z0-9.^=-]{1,24}$/;
  const DIVIDEND_PROJECTION_KEYS = new Set(['mode', 'priceGrowthPct', 'dividendGrowthPct']);
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const NUMBERS = [['initial', 0, 1e9], ['monthly', 0, 1e7], ['manual', -99, 1000], ['dividendGrowthPct', -100, 1000]];
  const OPTIONS = [
    ['allocationMode', ['weights', 'shares']], ['source', ['manual', '5y', '10y', 'all']],
    ['years', [5, 10, 15, 20, 30]], ['dividendCalculation', ['finanzfluss', 'per-share']],
    ['dividendReturnBasis', ['price', 'total']]
  ];
  const FLAGS = ['extend', 'reinvest', 'migrated', 'includeInOverview', 'includeEtfCosts'];
  const TICKER_MAPS = ['excluded', 'removed', 'weights', 'shares', 'returnOverrides'];
  const LEGACY_FIELDS = new Set([
    'schemaVersion', 'dividendProjection', 'dividendGrowthScenario', 'extraTickers',
    ...NUMBERS.map(([name]) => name), ...OPTIONS.map(([name]) => name), ...FLAGS, ...TICKER_MAPS
  ]);

  function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
  function numeric(value, minimum, maximum) { return value === null || typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum; }

  function sanitizeDividendGrowthScenario(input, inputError) {
    if (!plainObject(input)) inputError();
    const result = {};
    for (const [mode, setting] of Object.entries(input)) {
      if (!['total', 'separate'].includes(mode) || !plainObject(setting) ||
        Object.keys(setting).some(key => !['source', 'manualRatePct'].includes(key))) inputError();
      const { source, manualRatePct } = setting;
      if (!['default', '5y', '10y', 'all', 'manual'].includes(source) || !numeric(manualRatePct, -100, 1000)) inputError();
      result[mode] = { source, manualRatePct };
    }
    return result;
  }

  function normalizeScenario(input, inputError, legacy = false) {
    if (!plainObject(input)) inputError();
    for (const key of Object.keys(input)) if (legacy ? !LEGACY_FIELDS.has(key) : FORBIDDEN_KEYS.has(key)) inputError();
    if ((legacy || input.schemaVersion !== undefined) && input.schemaVersion !== 2) inputError();
    const result = { schemaVersion: 2 };
    for (const [key, minimum, maximum] of NUMBERS) {
      if (input[key] === undefined) continue;
      if (!numeric(input[key], minimum, maximum)) inputError();
      result[key] = input[key];
    }
    for (const [key, allowed] of OPTIONS) {
      if (input[key] === undefined) continue;
      if (!allowed.includes(input[key])) inputError();
      result[key] = input[key];
    }
    if (input.dividendProjection !== undefined) {
      const projection = input.dividendProjection;
      if (!plainObject(projection) || Object.keys(projection).some(key => !DIVIDEND_PROJECTION_KEYS.has(key))) inputError();
      const { mode, priceGrowthPct, dividendGrowthPct } = projection;
      if (!['total', 'separate'].includes(mode) || !numeric(priceGrowthPct, -99, 1000) || !numeric(dividendGrowthPct, -100, 1000)) inputError();
      result.dividendProjection = { mode, priceGrowthPct, dividendGrowthPct };
    }
    if (input.dividendGrowthScenario !== undefined) {
      result.dividendGrowthScenario = sanitizeDividendGrowthScenario(input.dividendGrowthScenario, inputError);
    }
    if (!legacy) result.includeInOverview = true;
    for (const key of FLAGS) if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') inputError();
      result[key] = input[key];
    }
    for (const key of TICKER_MAPS) if (input[key] !== undefined) {
      if (!plainObject(input[key]) || Object.keys(input[key]).length > 100) inputError();
      result[key] = {};
      for (const [ticker, value] of Object.entries(input[key])) {
        if (!TICKER.test(ticker) || FORBIDDEN_KEYS.has(ticker)) inputError();
        if (key === 'excluded' || key === 'removed') {
          if (typeof value !== 'boolean') inputError();
          if (value || (!legacy && key === 'removed')) result[key][ticker] = value;
        } else {
          const minimum = key === 'returnOverrides' ? -99 : 0;
          const maximum = key === 'shares' ? 1e9 : key === 'returnOverrides' ? 1000 : 100;
          if (!numeric(value, minimum, maximum)) inputError();
          result[key][ticker] = value;
        }
      }
    }
    if (input.extraTickers !== undefined) {
      if (!Array.isArray(input.extraTickers) || input.extraTickers.length > 100 || input.extraTickers.some(ticker => typeof ticker !== 'string' || !TICKER.test(ticker) || FORBIDDEN_KEYS.has(ticker))) inputError();
      result.extraTickers = [...new Set(input.extraTickers)];
    }
    return result;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = normalizeScenario;
  else window.normalizeResearchScenario = normalizeScenario;
})();
