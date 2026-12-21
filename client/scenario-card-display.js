/* Read-only values for today's scenario position, never projected end values.
 * fx.rate is trading-currency units per EUR, matching futureStockAssumptions.
 */
(function (root, factory) {
  'use strict';
  const scenarioCardDisplay = factory();
  if (typeof module === 'object' && module.exports) module.exports = {scenarioCardDisplay};
  if (root) root.scenarioCardDisplay = scenarioCardDisplay;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const nonnegative = value => finite(value) && value >= 0 ? value === 0 ? 0 : value : null;

  function allocation(row, weightTotal) {
    if (row?.included === false) return 0;
    if (row?.included !== true) return null;
    const weight = nonnegative(row.weight);
    if (weight === null || !finite(weightTotal) || weightTotal <= 0 || weight > weightTotal * (1 + 1e-12)) return null;
    return nonnegative(weight / weightTotal * 100);
  }

  return function scenarioCardDisplay(row, settings, weightTotal) {
    const sharesMode = settings?.allocationMode === 'shares', derivedShares = settings?.allocationMode === 'weights';
    const result = {valueEUR:null,shares:null,allocationPct:null,
      totalReturnPct:finite(row?.totalReturnPct) ? row.totalReturnPct : null,derivedShares};
    if (!row || (!sharesMode && !derivedShares)) return result;
    result.allocationPct = allocation(row, weightTotal);
    if (sharesMode) {
      // These holdings were already valued in EUR by futureStockAssumptions.
      // Excluding them changes scenario allocation without erasing holdings.
      result.valueEUR = nonnegative(row.valueEUR);
      result.shares = nonnegative(row.shares);
      return result;
    }
    if (row.included === false) {
      result.valueEUR = 0; result.shares = 0;
      return result;
    }
    const initial = nonnegative(settings.initial);
    if (initial === null || result.allocationPct === null) return result;
    result.valueEUR = nonnegative(initial * (result.allocationPct / 100));
    const rate = row.fx?.rate, price = row.stock?.price, unitPriceEUR = row.unitPriceEUR;
    if (result.valueEUR !== null && finite(unitPriceEUR) && unitPriceEUR > 0) {
      result.shares = nonnegative(result.valueEUR / unitPriceEUR);
    } else if (result.valueEUR !== null && finite(rate) && rate > 0 && finite(price) && price > 0) {
      // Divide before multiplying when possible to avoid an unnecessary
      // intermediate overflow for very large, otherwise valid values.
      result.shares = nonnegative(result.valueEUR * (rate / price));
    }
    return result;
  };
});
