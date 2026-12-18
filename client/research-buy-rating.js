(function () {
  'use strict';

  function positive(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
  }

  function researchBuyRating(stock, batch, now = Date.now()) {
    const rule = stock?.research_rule, pe = stock?.field_metadata?.hist_pe;
    const start = Date.parse(batch?.started_at), end = Date.parse(batch?.completed_at);
    const quote = Date.parse(stock?.as_of);
    if (!rule || stock.refresh?.status !== 'live' || stock.refresh.missing_fields?.length !== 0 ||
        stock.refresh.batch_id !== batch?.id ||
        !['live', 'partial'].includes(batch?.status) ||
        !(start <= end && end <= now + 300000) || !(quote <= now + 300000 && now - quote <= 4 * 86400000) ||
        !stock.currency || rule.currency !== stock.currency || pe?.currency !== stock.currency ||
        !pe.share_basis || !pe.comparable_to_current || !(pe.sample_count >= 3) ||
        !positive(rule.maximum_pe) || rule.maximum_forward_pe !== stock.hist_pe ||
        !positive(rule.maximum_forward_pe) || rule.maximum_pe > rule.maximum_forward_pe) return null;

    const limits = {current_pe: rule.maximum_pe, forward_pe: rule.maximum_forward_pe};
    if (rule.maximum_ps != null) {
      const ps = stock.field_metadata?.hist_ps;
      if (!positive(rule.maximum_ps) || rule.maximum_ps !== stock.hist_ps ||
          ps?.currency !== stock.currency || ps.share_basis !== pe.share_basis ||
          !(ps.sample_count >= 3)) return null;
      limits.ps_ratio = rule.maximum_ps;
    }
    const fields = ['price', 'currency', ...Object.keys(limits)];
    if (!positive(stock.price) || fields.some(field => {
      const time = Date.parse(stock.field_updated_at?.[field]);
      return stock.field_sources?.[field] !== 'live' || !(time >= start && time <= end);
    }) || Object.keys(limits).some(field => !positive(stock[field]))) return null;

    const missed = Object.keys(limits).filter(field => stock[field] > limits[field]);
    return {key: missed.length ? 'watch' : 'buy', label: missed.length ? 'Hold' : 'Kaufenswert', missed, as_of: stock.as_of};
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = researchBuyRating;
  else globalThis.researchBuyRating = researchBuyRating;
})();
