'use strict';

(() => {
  const dayMs = 86400000;
  const stamp = date => Date.parse(date + 'T00:00:00Z');
  const iso = time => new Date(time).toISOString().slice(0, 10);
  const periods = [['1d','1T'],['1w','1W'],['1m','1M'],['3m','3M'],['6m','6M'],['ytd','YTD'],['1y','1J'],['3y','3J'],['5y','5J'],['max','MAX']];

  function periodStart(end, period) {
    if (period === 'ytd') return (Number(end.slice(0, 4)) - 1) + '-12-31';
    if (period === '1w') return iso(stamp(end) - 7 * dayMs);
    const months = {'1m':1,'3m':3,'6m':6,'1y':12,'3y':36,'5y':60}[period];
    if (!months) return null;
    const date = new Date(stamp(end)), day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - months + 1);
    date.setUTCDate(0);
    date.setUTCDate(Math.min(day,date.getUTCDate()));
    return iso(date.getTime());
  }

  function normalizeMarket(market) {
    if (!market?.rows?.length) return null;
    if (Array.isArray(market.rows[0])) {
      market.rows = market.rows.map(([date,close,fear,mood,fx,eps,reference,fair,knownThrough,referenceCount,referenceStart]) => ({date,close,fear,mood,fx,eps,reference,fair,knownThrough,referenceCount,referenceStart}));
    }
    return market;
  }

  function withLatestQuote(market,stock,quote,fxRate) {
    if (!market || stock.field_sources?.price!=='live' || !quote || !Number.isFinite(stamp(quote.date))) return market;
    const last=market.rows.at(-1);
    if (quote.date<last.date) return market;
    const mark={date:quote.date,close:quote.value,fx:quote.fx.rate};
    const rows=quote.date===last.date ? [...market.rows.slice(0,-1),{...last,...mark}] : [...market.rows];
    if (quote.date>last.date) {
      // A published one-session price return can bridge the previous close
      // when the quote is intraday and the bundled chart ends a session earlier.
      const returns=stock.price_returns, day=returns?.periods?.['1d'];
      if (returns?.source_status==='live' && returns.currency===stock.currency &&
          day?.annualized===false && day.start===last.date && day.end===returns.as_of && day.end>last.date && day.end<quote.date &&
          Number.isFinite(day.value) && day.value>-100) {
        const startFx=fxRate?.(stock.currency,last.date), endFx=fxRate?.(stock.currency,day.end);
        if (startFx && endFx) rows.push({date:day.end,close:last.close*startFx.rate*(1+day.value/100)/endFx.rate,fx:endFx.rate});
      }
      rows.push(mark);
    }
    return {...market,through:quote.date,rows};
  }

  function ledger(market,trades) {
    if (!market || !trades.length || trades[0].date < market.rows[0].date) return null;
    let offset = 0, shares = 0, spent = 0;
    const rows = [];
    for (const quote of market.rows) {
      while (offset < trades.length && trades[offset].date <= quote.date) {
        const trade = trades[offset++];
        if (!(trade.chartPrice > 0)) return null;
        shares += trade.shares * trade.price / trade.chartPrice;
        spent += trade.amount;
      }
      if (shares) rows.push({date:quote.date, value:shares * quote.close, spent});
    }
    return rows.length ? rows : null;
  }

  function combinedLedger(ledgers) {
    if (!ledgers.length) return [];
    if (ledgers.length === 1) return ledgers[0];
    const end = ledgers.map(rows=>rows.at(-1).date).sort()[0];
    const dates = [...new Set(ledgers.flatMap(rows=>rows.map(row=>row.date)))].sort();
    const offsets = ledgers.map(()=>-1);
    const combined = [];
    for (const date of dates) {
      if (date > end) break;
      let value = 0, spent = 0, stale = false;
      ledgers.forEach((rows,index)=>{
        while (rows[offsets[index]+1]?.date <= date) offsets[index]++;
        const last=rows[offsets[index]];
        if (!last) return;
        if (stamp(date)-stamp(last.date)>7*dayMs) stale=true;
        value += last.value;
        spent += last.spent;
      });
      if (!stale) combined.push({date,value,spent});
    }
    return combined;
  }

  function performanceWindow(rows,period,priceOnly=false) {
    if (!rows.length) return [];
    let baseline;
    const end=rows.at(-1).date;
    if (period==='1d') {
      if (rows.length<2) return [];
      baseline=rows.length-2;
    } else {
      const start=periodStart(end,period);
      baseline=start===null ? -1 : rows.findLastIndex(row=>row.date<=start);
      if (baseline<0 && priceOnly && start!==null) {
        if (stamp(rows[0].date)-stamp(start)>7*dayMs) return [];
        baseline=0;
      }
    }
    const opening=rows[baseline];
    const marketValue=opening?.value??(priceOnly?rows[0].value:0);
    const invested=opening?.spent??0;
    return rows.slice(Math.max(0,baseline)).map(row=>{
      const basis=marketValue+row.spent-invested;
      const gain=row.value-basis;
      return {...row,gain,returnRate:basis>0 ? gain/basis : null};
    });
  }

  // Solve the future value of dated purchases for the log of the annual factor.
  // With purchase-only cash flows the equation is monotone and has at most one root.
  function purchaseCagr(trades,closing) {
    if(!closing || !Number.isFinite(closing.value) || closing.value<=0) return null;
    const end=stamp(closing.date);
    const cash=trades.filter(trade=>trade.date<=closing.date).map(trade=>({
      amount:trade.amount, years:(end-stamp(trade.date))/(365*dayMs)
    }));
    if(!cash.some(item=>item.years>0) || cash.some(item=>!(item.amount>0) || !Number.isFinite(item.years))) return null;
    const balance=logFactor=>cash.reduce((sum,item)=>sum+item.amount*Math.exp(logFactor*item.years),0);
    let lower=-745, upper=710;
    if(balance(lower)>=closing.value || balance(upper)<closing.value) return null;
    for(let i=0;i<80;i++){
      const point=(lower+upper)/2;
      if(balance(point)<closing.value) lower=point;
      else upper=point;
    }
    const rate=Math.expm1((lower+upper)/2);
    return Number.isFinite(rate) && rate>-1 ? rate : null;
  }

  function sortPositions(positions,key) {
    const value=position=>Number.isFinite(position[key]) ? position[key] : -Infinity;
    return [...positions].sort((a,b)=>value(a)>value(b) ? -1 : value(a)<value(b) ? 1 : 0);
  }

  const model={periods,normalizeMarket,withLatestQuote,ledger,combinedLedger,performanceWindow,purchaseCagr,sortPositions};
  if(typeof module!=='undefined') module.exports=model;
  else window.TreehousePerformanceModel=Object.freeze(model);
})();
