(function () {
  'use strict';

  const researchBuyRating = typeof module !== 'undefined' && module.exports
    ? require('./research-buy-rating.js') : globalThis.researchBuyRating;
  const netBuyMax = 20;
  const knownUsListings = {
    GOOGL:{wkn:'A14Y6F',isin:'US02079K3059'},
    ANET:{wkn:'A40V33',isin:'US0404132054'}
  };
  const isETF = stock => stock.asset_type === 'etf';
  const hasAction = rating => ['buy','watch'].includes(rating?.key);
  const result = (key, basis, reason='') => ({
    key,basis,reason,
    label:{buy:'Buy',watch:'Hold',unavailable:'Check data',individual:'Review individually',etf:'Review ETF separately'}[key],
    color:{buy:'emerald',watch:'amber',unavailable:'orange',individual:'slate',etf:'slate'}[key]
  });

  function listingIdentity(stock) {
    const known = stock.currency==='USD' && Object.hasOwn(knownUsListings,stock.ticker) ? knownUsListings[stock.ticker] : {};
    return {isin:stock.isin ?? known.isin, wkn:stock.wkn ?? known.wkn};
  }

  function tokioReport(meta) {
    return meta?.provider==='Tokio Marine IR' && typeof meta.source_url==='string' &&
      (meta.source_url.startsWith('https://www.tokiomarinehd.com/') || meta.source_url.startsWith('https://www2.jpx.co.jp/disc/87660/'));
  }

  const number = value => value === null || value === undefined || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
  const fmt = (value, digits = 1) => { const n = number(value); return n === null ? '—' : n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }); };
  const positive = value => { const n = number(value); return n !== null && n > 0 ? n : null; };
  const peText = value => positive(value) === null ? 'N/A' : fmt(value) + '×';
  const percent = value => number(value) === null ? '—' : fmt(value) + '%';
  const cnnTime = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? new Date(value).getTime() : NaN;

  function dailyRefreshDue(now=Date.now()){
    const due=new Date(now);due.setUTCHours(6,30,0,0);if(due.getTime()>now)due.setUTCDate(due.getUTCDate()-1);return due.getTime();
  }
  function batchCurrent(batch,now=Date.now()){
    const start=cnnTime(batch?.started_at),end=cnnTime(batch?.completed_at);
    return batch?.version===1&&['live','partial'].includes(batch.status)&&batch.id===batch.started_at&&Number.isFinite(start)&&Number.isFinite(end)&&start>=dailyRefreshDue(now)&&end>=start&&end<=now+300000;
  }
  function shoppingStockFresh(stock,batch,now){
    const refresh=stock.refresh;
    return batchCurrent(batch,now)&&refresh?.version===1&&refresh.batch_id===batch.id&&refresh.status==='live'&&Array.isArray(refresh.missing_fields)&&refresh.missing_fields.length===0;
  }

  function trancheKey(stock,{individualOnly=false,dividends=false}={}) { if (individualOnly) return 'individual'; if (isETF(stock)) return 'unavailable'; if (['buy', 'dip', 'watch', 'unavailable', 'individual'].includes(stock.tranche_key)) return stock.tranche_key; const f = positive(stock.forward_pe); if (f === null) return 'unavailable'; return !dividends ? f < 24 ? 'buy' : f <= 29 ? 'dip' : 'watch' : f <= 11.3 ? 'buy' : f <= 13 ? 'dip' : 'watch'; }

  function historicalETFMedian(valuation) {
    const points = (valuation.observations ?? []).filter(item => item?.as_of < valuation.current?.as_of && positive(item.value) !== null);
    const values = [...new Map(points.map(item => [item.as_of, item.value])).values()].sort((a,b) => a-b);
    if (values.length < 3) return null;
    const median = (values[Math.floor((values.length-1)/2)] + values[Math.floor(values.length/2)])/2;
    return {median, count:values.length, from:points[0].as_of, to:points.at(-1).as_of};
  }

  function historical(stock, result, {batch, now, dataMode, refreshFailed}) {
    const etf=isETF(stock),basis=etf?'Historical ETF valuation':'Personal indicator';
    const unavailable=reason=>result('unavailable',basis,reason);
    const recent=(value,days=4)=>{const time=Date.parse(value);return Number.isFinite(time)&&time<=now+300000&&now-time<=days*86400000;};
    const currentBatch=value=>{const time=cnnTime(value);return time>=Date.parse(batch?.started_at)&&time<=Date.parse(batch?.completed_at);};
    const freshQuote=()=>['price','currency'].every(field=>stock.field_sources?.[field]==='live'&&currentBatch(stock.field_updated_at?.[field]))&&recent(stock.as_of);
    const valuation=stock.shopping_etf_valuation;
    if(etf&&(!Array.isArray(valuation?.observations)||valuation.observations.length<3))
      return unavailable('Historical comparison data is missing or covers too short a period.');
    if(refreshFailed||!batchCurrent(batch,now)||!['live','partial'].includes(dataMode))
      return unavailable('This rule requires verified current data.');
    if(stock.ticker==='NET'&&!etf){
      const ps=positive(stock.ps_ratio);
      if(!shoppingStockFresh(stock,batch,now)||stock.currency!=='USD'||positive(stock.price)===null||!freshQuote()||
        ps===null||stock.field_sources?.ps_ratio!=='live'||!currentBatch(stock.field_updated_at?.ps_ratio))
        return unavailable('Cloudflare needs a current US price and a verified P/S ratio.');
      return result(ps<=netBuyMax?'buy':'watch',basis,
        'Trailing 12-month P/S '+peText(ps)+' · Buy at up to '+netBuyMax+'×.');
    }
    if(etf){
      const fundPE=valuation.metric==='fund_pe', current=valuation.current;
      if(!current||valuation.ticker!==stock.ticker||!recent(current.as_of,fundPE?7:4)||!currentBatch(valuation.retrieved_at)||positive(current.value)===null)
        return unavailable('The current fund valuation is unverified.');
      if(fundPE?(valuation.isin!==stock.isin||stock.field_sources?.current_pe!=='live'||stock.current_pe!==current.value):
        (valuation.metric!=='distribution_yield'||valuation.currency!==stock.currency||!freshQuote()))
        return unavailable('The valuations have yet to be verified on a consistent fund basis.');
      const sample=historicalETFMedian(valuation);
      if(!sample)return unavailable('There are too few comparable observations for the historical median.');
      const {median,count,from,to}=sample;
      const passed=fundPE?current.value<median:current.value>median;
      const format=fundPE?value=>peText(value):value=>percent(value);
      return result(passed?'buy':'watch',basis,'Current '+format(current.value)+' · Historical median '+format(median)+' · '+count+' observations ('+from+' to '+to+')');
    }
    const rule=stock.shopping_company_rule,price=positive(stock.price), denominator=positive(rule.per_share);
    if(rule.isin!==stock.isin||rule.currency!==stock.currency||!(Date.parse(rule.period_end)<=now&&now<Date.parse(rule.expires))||!freshQuote()||price===null||denominator===null)
      return unavailable('The personal rule requires a verified price and company filings.');
    const actual=price/denominator;
    if(rule.metric==='pe'){
      const reference=positive(stock.hist_pe), meta=stock.field_metadata?.hist_pe;
      if(reference===null||meta?.comparable_to_current!==true||meta.currency!==rule.currency||positive(rule.solvency)===null||positive(rule.minimum_solvency)===null)
        return unavailable('A comparable historical P/E or capital ratio is missing.');
      return result(actual<=reference&&rule.solvency>=rule.minimum_solvency?'buy':'watch',basis,
        'P/E '+peText(actual)+' vs. '+peText(reference)+' · Solvency II '+percent(rule.solvency));
    }
    const ceiling=positive(rule.maximum_multiple),income=positive(rule.income_per_share), payout=positive(rule.regular_distribution),minimum=positive(rule.minimum_coverage);
    if(rule.metric!=='nav'||[ceiling,income,payout,minimum].includes(null))return unavailable('NAV or regular distribution coverage is unverified.');
    const coverage=income/payout;
    return result(actual<=ceiling&&coverage>=minimum?'buy':'watch',basis,
      'Price/NAV '+peText(actual)+' vs. '+peText(ceiling)+' · Distribution coverage '+peText(coverage));
  }

  function evaluate(stock, {batch, now=Date.now(), dataMode, refreshFailed=false, individualOnly=false, dividends=false, suggestion=''} = {}) {
    if(isETF(stock)||stock.shopping_company_rule||stock.ticker==='NET')return historical(stock,result,{batch,now,dataMode,refreshFailed});
    if(stock.research_rule){
      const basis='Personal indicator';
      const rating=!refreshFailed&&shoppingStockFresh(stock,batch,now)&&researchBuyRating(stock,batch,now);
      return rating?result(rating.key,basis):result('unavailable',basis,'Current, complete data is required for this rating.');
    }
    if(individualOnly||stock.tranche_policy==='individual_only'||stock.tranche_key==='individual')
      return result('individual','Personal suggestion',suggestion);
    const personal=Object.prototype.hasOwnProperty.call(stock,'buy_indicator'),basis=personal?'Personal indicator':'Forward P/E rule';
    const unavailable=()=>result('unavailable',basis,'Current, complete data is required for this rating.');
    if(refreshFailed||!shoppingStockFresh(stock,batch,now)||!['live','partial'].includes(dataMode))return unavailable();
    if(stock.field_sources?.current_pe==='not_applicable')return result('individual',basis,'A P/E-based buy rating does not apply here.');
    const start=cnnTime(batch?.started_at),end=cnnTime(batch?.completed_at);
    const recent=value=>{const time=cnnTime(value);return Number.isFinite(time)&&time<=now+300000&&now-time<=4*86400000;};
    const inBatch=value=>{const time=cnnTime(value);return Number.isFinite(time)&&time>=start&&time<=end&&time<=now+300000;};
    const fresh=field=>stock.field_sources?.[field]==='live'&&inBatch(stock.field_updated_at?.[field]);
    if(!recent(stock.as_of)||typeof stock.currency!=='string'||!stock.currency.trim()||
      !['current_pe','forward_pe','price','currency'].every(fresh)||
      ['current_pe','forward_pe','price'].some(field=>positive(stock[field])===null))return unavailable();
    if(stock.ticker==='8766.T' && !['current_pe','forward_pe'].every(field=>{
      const meta=stock.field_metadata?.[field];
      return tokioReport(meta) && !meta.unavailable_reason;
    }))return unavailable();
    if(personal){
      const indicator=stock.buy_indicator,keys=['current_pe','forward_pe','sma200','rsi14'];
      if(!['TSM','GS','JPM','MS','AFL'].includes(stock.ticker)||!indicator||indicator.version!==1||!['eligible','watch'].includes(indicator.status)||
        indicator.currency!==stock.currency||stock.currency!=='USD'||indicator.as_of!==stock.as_of||!inBatch(indicator.evaluated_at)||
        !['sma200','rsi14'].every(fresh)||positive(stock.sma200)===null||number(stock.rsi14)===null||stock.rsi14<0||stock.rsi14>100||
        stock.ticker==='TSM'&&!recent(stock.technicals_as_of)||!Array.isArray(indicator.conditions)||indicator.conditions.length!==keys.length)return unavailable();
      const seen=new Set(),reference=positive(stock.hist_pe),thresholds={current_pe:stock.ticker==='TSM'?25:reference===null?null:reference*.85,forward_pe:stock.ticker==='TSM'?20:reference,sma200:positive(stock.sma200),rsi14:stock.ticker==='TSM'?45:50};
      for(const condition of indicator.conditions){
        if(!condition||!keys.includes(condition.key)||seen.has(condition.key))return unavailable();
        seen.add(condition.key);
        const actual=number(condition.actual),threshold=positive(condition.threshold),value=number(stock[condition.key==='sma200'?'price':condition.key]);
        if(actual===null||threshold===null||thresholds[condition.key]===null||Math.abs(threshold-thresholds[condition.key])>0.000001||actual!==value||typeof condition.passed!=='boolean'||condition.passed!==(actual<=threshold))return unavailable();
      }
      const passed=indicator.conditions.every(condition=>condition.passed);
      if((indicator.status==='eligible')!==passed)return unavailable();
      return result(passed?'buy':'watch',basis);
    }
    const key=trancheKey(stock,{individualOnly,dividends});
    if(key==='buy')return result('buy',basis);
    return ['dip','watch'].includes(key)?result('watch',basis):unavailable();
  }

  // The carry-forward record is tied to both the listing and the applicable rule.
  // A changed identity or rule must earn a new result on a confirmed batch.
  function ratingIdentity(stock,{individualOnly,dividends}) {
    if (!stock?.ticker || !stock.currency) return null;
    const basis = stock.field_metadata?.hist_pe?.share_basis ?? null;
    let rule;
    if (isETF(stock)) {
      const valuation = stock.shopping_etf_valuation;
      if (!valuation?.metric) return null;
      rule = ['etf',valuation.metric,valuation.isin ?? null,valuation.currency ?? null];
    } else if (stock.ticker==='NET') {
      rule = ['sales',netBuyMax];
    } else if (stock.shopping_company_rule) {
      const configured = stock.shopping_company_rule;
      rule = ['company',...['metric','currency','isin','per_share','period_end','expires','solvency','minimum_solvency',
        'maximum_multiple','income_per_share','regular_distribution','minimum_coverage'].map(key=>configured[key] ?? null)];
    } else if (stock.research_rule) {
      const configured = stock.research_rule;
      rule = ['research',configured.currency,configured.maximum_pe,configured.maximum_forward_pe,configured.maximum_ps ?? null];
    } else if (individualOnly || stock.tranche_policy==='individual_only' || stock.tranche_key==='individual') {
      return null;
    } else if (Object.hasOwn(stock,'buy_indicator')) {
      rule = ['personal',stock.ticker==='TSM' ? null : stock.hist_pe ?? null];
    } else {
      rule = ['forward',['buy','dip','watch','unavailable'].includes(stock.tranche_key) ? 'assigned' : dividends ? 'dividend' : 'growth'];
    }
    const {isin,wkn} = listingIdentity(stock);
    return JSON.stringify([stock.ticker, stock.asset_type ?? 'stock', isin ?? null, wkn ?? null, stock.currency, basis, rule]);
  }

  function verifiedAt(stock,payload,context,identity,now) {
    const batch = payload?.refresh_batch;
    const completed = cnnTime(batch?.completed_at);
    if (!Number.isFinite(completed) || completed > now) return null;
    const rating = evaluate(stock,{...context,batch,dataMode:payload.data_mode,now:completed,refreshFailed:false});
    return {
      ...rating,
      record:identity && hasAction(rating)
        ? {version:1,key:rating.key,basis:rating.basis,reason:rating.reason,asOf:batch.completed_at,identity}
        : null
    };
  }

  function newestRating(verified, saved, identity, now) {
    const stamp = cnnTime(saved?.asOf);
    const previous = identity && saved?.version===1 && saved.identity===identity && hasAction(saved) &&
      typeof saved.basis==='string' && typeof saved.reason==='string' && Number.isFinite(stamp) && stamp<=now ? saved : null;
    return verified && (!previous || cnnTime(verified.asOf)>=stamp) ? verified : previous;
  }

  function display(stock,payload,context={},now=Date.now()) {
    const latest = evaluate(stock,{...context,batch:payload?.refresh_batch,dataMode:payload?.data_mode,now});
    if (hasAction(latest)) return {...latest,asOf:payload.refresh_batch.completed_at};
    if (latest.key==='individual') return latest;
    const identity = ratingIdentity(stock,context);
    const verified = verifiedAt(stock,payload,context,identity,now);
    if (verified?.key==='individual') return verified;
    const saved = newestRating(verified?.record,payload?.shopping_ratings?.[stock.ticker],identity,now);
    return saved ? {...result(saved.key,saved.basis,saved.reason),asOf:saved.asOf,retained:true} : latest;
  }

  function updateStoredRatings(payload,previousRecords={},now=Date.now()) {
    const records = {};
    const processed = new Set();
    for (const group of [...(payload?.portfolios ?? []),payload?.security_universe]) {
      const context = {individualOnly:group?.tranche_policy==='individual_only',dividends:group?.id==='value'};
      for (const stock of group?.stocks ?? []) {
        if (processed.has(stock.ticker)) continue;
        processed.add(stock.ticker);
        const identity = ratingIdentity(stock,context);
        if (!identity) continue;
        const verified = verifiedAt(stock,payload,context,identity,now);
        if (verified?.key==='individual') continue;
        const record = newestRating(verified?.record,previousRecords[stock.ticker],identity,now);
        if (record) Object.defineProperty(records,stock.ticker,{value:record,enumerable:true});
      }
    }
    return records;
  }

  const recommendations = Object.freeze({batchCurrent,trancheKey,evaluate,display,updateStoredRatings,listingIdentity,tokioReport,historicalETFMedian});
  if (typeof module !== 'undefined' && module.exports) module.exports = recommendations;
  else globalThis.TreehouseShoppingRecommendations = recommendations;
})();
