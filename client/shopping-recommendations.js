(function () {
  'use strict';

  const researchBuyRating = typeof module !== 'undefined' && module.exports
    ? require('./research-buy-rating.js') : globalThis.researchBuyRating;
  const netBuyMax = 20;
  const knownUsListings = {
    GOOGL:{wkn:'A14Y6F',isin:'US02079K3059'},
    ANET:{wkn:'A40V33',isin:'US0404132054'}
  };
  // Structured equivalents of the existing personal indicators in the classic depot.
  const listedIndicators = Object.freeze({
    'ADS.DE': {isin:'DE000A1EWWW0',currency:'EUR',forwardMax:20,indicator:'rsi14',limit:45},
    'VOW3.DE': {isin:'DE0007664039',currency:'EUR',forwardMax:6,indicator:'rsi14',limit:40},
    JNJ: {isin:'US4781601046',currency:'USD',forwardMax:16,indicator:'div_yield',limit:3},
    'MTX.DE': {isin:'DE000A0D9PT0',currency:'EUR',forwardMax:22,indicator:'sma200'},
    'SAP.DE': {isin:'DE0007164600',currency:'EUR',forwardMax:25,indicator:'sma200'},
    'BMW.DE': {isin:'DE0005190003',currency:'EUR',forwardMax:7,indicator:'sma200'},
    KO: {isin:'US1912161007',currency:'USD',forwardMax:22,indicator:'div_yield',limit:3},
    'JUN3.DE': {isin:'DE0006219934',currency:'EUR',forwardMax:12,indicator:'sma200'},
    'DTE.DE': {isin:'DE0005557508',currency:'EUR',forwardMax:13,indicator:'div_yield',limit:4},
    'DBK.DE': {isin:'DE0005140008',currency:'EUR',forwardMax:8,indicator:'sma200'},
    'BAS.DE': {isin:'DE000BASF111',currency:'EUR',forwardMax:12,indicator:'div_yield',limit:5},
    'EOAN.DE': {isin:'DE000ENAG999',currency:'EUR',forwardMax:13,indicator:'div_yield',limit:4},
    'CBK.DE': {isin:'DE000CBK1001',currency:'EUR',forwardMax:9,indicator:'div_yield',limit:4},
    'DTG.DE': {isin:'DE000DTR0CK8',currency:'EUR',forwardMax:10,indicator:'div_yield',limit:4.5},
    'DHL.DE': {isin:'DE0005552004',currency:'EUR',forwardMax:13,indicator:'div_yield',limit:4.5},
    AAPL: {isin:'US0378331005',currency:'USD',forwardMax:26,indicator:'rsi14',limit:45,classicVariant:true},
    MSFT: {isin:'US5949181045',currency:'USD',forwardMax:24,indicator:'sma200',classicVariant:true,any:true},
    'MUV2.DE': {isin:'DE0008430026',currency:'EUR',forwardMax:11,indicator:'div_yield',limit:4.5,classicVariant:true,any:true},
    'ALV.DE': {isin:'DE0008404005',currency:'EUR',forwardMax:11.5,indicator:'div_yield',limit:5.5,classicVariant:true,any:true}
  });
  const isETF = stock => stock.asset_type === 'etf';
  const hasAction = rating => ['buy','watch'].includes(rating?.key);
  const result = (key, basis, reason='') => ({
    key,basis,reason,
    label:{buy:'Buy',watch:'Hold',unavailable:'Check data',individual:'Review individually',etf:'Review ETF separately'}[key],
    color:{buy:'emerald',watch:'amber',unavailable:'orange',individual:'slate',etf:'slate'}[key]
  });

  function comparisonRating(mode, value) {
    const fairValue = mode === 'eulerpool';
    const basis = fairValue ? 'Eulerpool Methodology' : 'P/E vs. Historic P/E';
    if (!Number.isFinite(value)) {
      return {...result('watch',basis,'Current, comparable data is required for this rating.'),color:'slate'};
    }
    const buy = fairValue ? value > 0 : value < 0;
    const comparison = fairValue
      ? (buy ? 'Fair Value is above the current price.' : 'Fair Value is at or below the current price.')
      : (buy ? 'P/E is below its historical reference.' : 'P/E is at or above its historical reference.');
    return result(buy ? 'buy' : 'watch',basis,comparison);
  }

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
  function fieldFromBatch(stock,field,batch) {
    const time=cnnTime(stock.field_updated_at?.[field]);
    return stock.field_sources?.[field]==='live' && time>=cnnTime(batch?.started_at) && time<=cnnTime(batch?.completed_at);
  }
  function recentValue(value,now,days=4) {
    const time=Date.parse(value);
    return Number.isFinite(time)&&time<=now+300000&&now-time<=days*86400000;
  }
  function freshListedQuote(stock,batch,now) {
    return positive(stock.price)!==null && Number.isFinite(cnnTime(stock.as_of)) && recentValue(stock.as_of,now) &&
      ['price','currency'].every(field=>fieldFromBatch(stock,field,batch));
  }
  function verifiedListedForwardPE(stock,rule,batch) {
    const meta=stock.field_metadata?.forward_pe;
    const forward=positive(stock.forward_pe), eps=positive(meta?.forward_eps_vendor);
    if(rule.forward_basis_verified!==true||!fieldFromBatch(stock,'forward_pe',batch)||
      meta?.quote_currency!==rule.currency||meta.financial_currency!==rule.currency||
      !stock.share_basis||meta.share_basis!==stock.share_basis||forward===null||eps===null||
      Math.abs(stock.price/eps-forward)>.01) return null;
    return forward;
  }

  function individualListedRule(stock) {
    if (!Object.hasOwn(listedIndicators,stock.ticker)) return null;
    const rule=listedIndicators[stock.ticker];
    return rule.classicVariant&&stock.tranche_key!=='individual' ? null : rule;
  }

  function ratingStorageKey(stock) {
    return individualListedRule(stock)?.classicVariant ? 'classic:'+stock.ticker : stock.ticker;
  }

  function listedIndicator(stock,rule,{batch,now,dataMode,refreshFailed}) {
    const basis='Personal indicator';
    const {isin,currency,indicator,limit,forwardMax,any}=rule;
    const forward=positive(stock.forward_pe);
    const measured=indicator==='sma200' ? positive(stock[indicator]) : number(stock[indicator]);
    if(refreshFailed||!batchCurrent(batch,now)||!['live','partial'].includes(dataMode)||stock.isin!==isin||stock.currency!==currency||
      !freshListedQuote(stock,batch,now)||![indicator,'forward_pe'].every(field=>fieldFromBatch(stock,field,batch))||
      forward===null||measured===null||measured<0||(indicator!=='sma200'&&measured>100))
      return result('unavailable',basis,'This personal indicator requires a verified price, forward P/E and matching indicator data.');
    const passes=indicator==='sma200' ? stock.price<=measured : indicator==='rsi14' ? measured<=limit : measured>=limit;
    const comparison=indicator==='sma200' ? 'Price '+fmt(stock.price,2)+' vs. 200-day SMA '+fmt(measured,2)
      : indicator==='rsi14' ? 'RSI (14) '+fmt(measured)+' vs. maximum '+fmt(limit)
        : 'Dividend yield '+percent(measured)+' vs. minimum '+percent(limit);
    const forwardPasses=forward<=forwardMax;
    const eligible=any ? forwardPasses||passes : forwardPasses&&passes;
    return result(eligible?'buy':'watch',basis,
      'Forward P/E '+peText(forward)+' vs. maximum '+peText(forwardMax)+(any?' or ':' · ')+comparison);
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
    const recent=(value,days)=>recentValue(value,now,days);
    const currentBatch=value=>{const time=cnnTime(value);return time>=Date.parse(batch?.started_at)&&time<=Date.parse(batch?.completed_at);};
    const freshQuote=()=>freshListedQuote(stock,batch,now);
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
    const rule=stock.shopping_company_rule,price=positive(stock.price);
    if(rule.isin!==stock.isin||rule.currency!==stock.currency||!(Date.parse(rule.period_end)<=now&&now<Date.parse(rule.expires))||!freshQuote())
      return unavailable('The personal rule requires a verified price and company filings.');
    if (rule.metric === 'sales_growth_cash_flow') {
      const report = stock.reported_fundamentals;
      const operating = report?.latest_operating_metrics;
      const meta = stock.field_metadata?.ps_ratio;
      const filingPrefix = `https://www.sec.gov/Archives/edgar/data/${stock.sec_cik}/`;
      const issuerFiling = url => typeof url === 'string' && url.startsWith(filingPrefix);
      const filedAt = Date.parse(report?.filed_at);
      if (!stock.share_basis || !Number.isSafeInteger(stock.sec_cik) ||
          report?.share_basis !== stock.share_basis || meta?.share_basis !== stock.share_basis ||
          report.currency !== rule.currency || meta.currency !== rule.currency || operating?.currency !== rule.currency ||
          report.accounting_basis !== 'US-GAAP' || meta.accounting_basis !== report.accounting_basis ||
          report.period !== rule.period_end || meta.as_of !== rule.period_end || operating.period !== rule.period_end ||
          !(Date.parse(rule.period_end) <= filedAt && filedAt <= now) ||
          !issuerFiling(report.source_url) || !issuerFiling(operating.source_url) ||
          meta.source_url !== report.source_url || rule.source_url !== operating.source_url ||
          !fieldFromBatch(stock, 'ps_ratio', batch)) {
        return unavailable('This personal indicator requires a comparable P/S ratio and the latest verified quarterly operating figures.');
      }
      const multiple = positive(stock.ps_ratio), shares = positive(report.shares_outstanding);
      const sales = positive(report.ttm_revenue), quarterSales = positive(operating.revenue);
      const users = number(operating.global_dauq_yoy_pct), cashFlow = number(operating.free_cash_flow);
      const limit = positive(rule.maximum_multiple), minGrowth = number(rule.minimum_dauq_growth);
      const minMargin = number(rule.minimum_fcf_margin);
      if ([multiple, shares, sales, quarterSales, users, cashFlow, limit, minGrowth, minMargin].includes(null) ||
          Math.abs(multiple - price * shares / sales) > .00001) {
        return unavailable('The reported sales, user growth or free cash flow figures are incomplete.');
      }
      return result(multiple <= limit && users >= minGrowth && cashFlow / quarterSales * 100 >= minMargin ? 'buy' : 'watch', basis);
    }
    if(['forward_pe_regular_yield','forward_affo'].includes(rule.metric)&&
      (stock.issuer_snapshot?.status!=='matched_latest_provider_quarter'||stock.issuer_snapshot.as_of!==rule.period_end))
      return unavailable('The latest company filing has not yet been matched to this rule.');
    if(rule.metric==='forward_pe_regular_yield'){
      const distribution=positive(rule.regular_distribution),minimum=positive(rule.minimum_yield),ceiling=positive(rule.maximum_multiple);
      if([distribution,minimum,ceiling].includes(null)) return unavailable('The regular distribution or rule thresholds are unverified.');
      const yieldPct=100*distribution/price;
      const forward=verifiedListedForwardPE(stock,rule,batch);
      const yieldText='Regular dividend yield '+percent(yieldPct)+' vs. minimum '+percent(minimum);
      const reason=yieldText+' · '+(forward===null?'Forward P/E on the matching listing is unverified.':'Forward P/E '+peText(forward)+' vs. maximum '+peText(ceiling));
      if(yieldPct<minimum || forward!==null&&forward>ceiling) return result('watch',basis,reason);
      return forward===null ? unavailable(reason) : result('buy',basis,reason);
    }
    if(rule.metric==='lgen_core_pe'){
      const current=positive(stock.current_pe), solvency=positive(rule.solvency), payout=positive(rule.regular_distribution_gbp);
      const core=positive(rule.core_eps_gbp), maximum=positive(rule.maximum_multiple);
      const minimumSolvency=positive(rule.minimum_solvency), minimumCoverage=positive(rule.minimum_coverage);
      const meta=stock.field_metadata?.current_pe;
      if(stock.ticker!=='LGI.F'||stock.isin!=='GB0005603997'||meta?.fact_type!=='core_operating_basic_eps_ttm'||
        !shoppingStockFresh(stock,batch,now)||!fieldFromBatch(stock,'current_pe',batch)||
        [current,solvency,payout,core,maximum,minimumSolvency,minimumCoverage].includes(null)||
        !Array.isArray(rule.dividend_ex_dates)||rule.dividend_ex_dates.length!==2||
        !rule.dividend_ex_dates.every(day=>recentValue(day,now,366)))
        return unavailable('Current core earnings, solvency and the regular dividend require matching evidence.');
      const coverage=core/payout;
      return result(current<=maximum&&solvency>=minimumSolvency&&coverage>=minimumCoverage?'buy':'watch',basis,
        'Core operating P/E '+peText(current)+' · Solvency II '+percent(solvency)+' · Dividend coverage '+peText(coverage));
    }
    const denominator=positive(rule.per_share);
    if(rule.metric==='historical_pe_safety'){
      const reference=positive(stock.hist_pe), meta=stock.field_metadata?.hist_pe;
      const issuerSource=typeof rule.source_url==='string' && rule.source_url.startsWith('https://');
      const trailing=denominator!==null&&issuerSource ? price/denominator
        : fieldFromBatch(stock,'current_pe',batch) ? positive(stock.current_pe) : null;
      if(trailing===null||reference===null||meta?.comparable_to_current!==true||meta.currency!==rule.currency||
        !meta.share_basis||!(Date.parse(meta.verified_at)<=now)) return unavailable('A verified comparable P/E is missing.');
      const check=rule.check, value=number(check?.value), minimum=number(check?.minimum);
      const valuation='P/E '+peText(trailing)+' vs. historical median '+peText(reference);
      const checkAvailable=issuerSource&&typeof check?.label==='string'&&check.label.trim()&&value!==null&&minimum!==null&&['%','bp','×'].includes(check.unit);
      const format=(amount,unit)=>unit==='%'?percent(amount):unit==='×'?peText(amount):fmt(amount,0)+' bp';
      const reason=valuation+' · '+(checkAvailable ? check.label+' '+format(value,check.unit)+' vs. minimum '+format(minimum,check.unit)
        : 'The issuer safety check is unverified.');
      if(trailing>reference) return result('watch',basis,reason);
      return checkAvailable ? result(value>=minimum?'buy':'watch',basis,reason) : unavailable(reason);
    }
    if(denominator===null) return unavailable('Earnings, NAV or cash flow per share is unverified.');
    const actual=price/denominator;
    if(rule.metric==='forward_affo'){
      const ceiling=positive(rule.maximum_multiple),payout=number(rule.payout_ratio),maximum=positive(rule.maximum_payout);
      if(ceiling===null||payout===null||payout<0||maximum===null) return unavailable('AFFO guidance or payout coverage is unverified.');
      return result(actual<=ceiling&&payout<=maximum?'buy':'watch',basis,
        'Forward P/AFFO '+peText(actual)+' vs. maximum '+peText(ceiling)+' · AFFO payout '+percent(payout)+' vs. maximum '+percent(maximum));
    }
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
    const listed=individualListedRule(stock);
    if(listed)return listedIndicator(stock,listed,{batch,now,dataMode,refreshFailed});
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
    const listed=individualListedRule(stock);
    let rule;
    if (isETF(stock)) {
      const valuation = stock.shopping_etf_valuation;
      if (!valuation?.metric) return null;
      rule = ['etf',valuation.metric,valuation.isin ?? null,valuation.currency ?? null];
    } else if (stock.ticker==='NET') {
      rule = ['sales',netBuyMax];
    } else if (stock.shopping_company_rule) {
      const configured = stock.shopping_company_rule;
      // The Reddit proposal can only display a positive signal on a current, fully verified batch.
      if (['sales_growth_cash_flow','lgen_core_pe'].includes(configured.metric)) return null;
      if (configured.metric==='forward_pe_regular_yield') {
        rule = ['company',configured.metric,configured.currency,configured.isin,configured.maximum_multiple,configured.minimum_yield,configured.forward_basis_verified];
      } else if (configured.metric==='forward_affo') {
        rule = ['company',configured.metric,configured.currency,configured.isin,configured.maximum_multiple,configured.maximum_payout];
      } else if (configured.metric==='historical_pe_safety') {
        rule = ['company',configured.metric,configured.currency,configured.isin,stock.hist_pe,
          configured.check?.label,configured.check?.minimum,configured.check?.unit];
      } else {
        rule = ['company',...['metric','currency','isin','per_share','period_end','expires','solvency','minimum_solvency',
          'maximum_multiple','income_per_share','regular_distribution','minimum_coverage'].map(key=>configured[key] ?? null)];
      }
    } else if (stock.research_rule) {
      const configured = stock.research_rule;
      rule = ['research',configured.currency,configured.maximum_pe,configured.maximum_forward_pe,configured.maximum_ps ?? null];
    } else if (listed) {
      const {forwardMax,indicator,limit,any} = listed;
      rule = ['listed-indicator',forwardMax,indicator,limit ?? null];
      if (any) rule.push('or');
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

  function pendingDisplay(rating) {
    return {...rating,label:'Hold',color:'slate',pending:true,
      reason:[rating.reason,'No confirmed rating is available yet.'].filter(Boolean).join(' ')};
  }

  function display(stock,payload,context={},now=Date.now()) {
    const latest = evaluate(stock,{...context,batch:payload?.refresh_batch,dataMode:payload?.data_mode,now});
    if (hasAction(latest)) return {...latest,asOf:payload.refresh_batch.completed_at};
    if (latest.key==='individual') return pendingDisplay(latest);
    const identity = ratingIdentity(stock,context);
    if (!identity) return pendingDisplay(latest);
    const verified = verifiedAt(stock,payload,context,identity,now);
    if (verified?.key==='individual') return pendingDisplay(verified);
    const saved = newestRating(verified?.record,payload?.shopping_ratings?.[ratingStorageKey(stock)],identity,now);
    return saved ? {...result(saved.key,saved.basis,saved.reason),asOf:saved.asOf,retained:true} : pendingDisplay(latest);
  }

  function updateStoredRatings(payload,previousRecords={},now=Date.now()) {
    const records = {};
    const processed = new Set();
    for (const group of [...(payload?.portfolios ?? []),payload?.security_universe]) {
      const context = {individualOnly:group?.tranche_policy==='individual_only',dividends:group?.id==='value'};
      for (const stock of group?.stocks ?? []) {
        const key=ratingStorageKey(stock);
        if (processed.has(key)) continue;
        processed.add(key);
        const identity = ratingIdentity(stock,context);
        if (!identity) continue;
        const verified = verifiedAt(stock,payload,context,identity,now);
        if (verified?.key==='individual') continue;
        const record = newestRating(verified?.record,previousRecords[key],identity,now);
        if (record) Object.defineProperty(records,key,{value:record,enumerable:true});
      }
    }
    return records;
  }

  const recommendations = Object.freeze({batchCurrent,trancheKey,evaluate,display,comparisonRating,updateStoredRatings,listingIdentity,tokioReport,historicalETFMedian});
  if (typeof module !== 'undefined' && module.exports) module.exports = recommendations;
  else globalThis.TreehouseShoppingRecommendations = recommendations;
})();
