'use strict';

(() => {
  const dayMs = 86400000;
  const stamp = date => Date.parse(date + 'T00:00:00Z');
  const iso = time => new Date(time).toISOString().slice(0, 10);
  const isTransfer = trade => trade?.type==='transfer';
  const berlinDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
  const periods = [['1d','1D'],['1w','1W'],['1m','1M'],['3m','3M'],['6m','6M'],['ytd','YTD'],['1y','1Y'],['3y','3Y'],['5y','5Y'],['max','MAX']];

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

  const {normalizeMarket} = typeof module!=='undefined' ? require('./purchase-trades.js') : window.TreehousePurchases;
  const eurMarket = typeof module!=='undefined' ? require('./eur-market.js') : window.TreehouseEurMarket;

  function withLatestQuote(market,stock,quote,fxRate) {
    const returns=stock.price_returns;
    const byDate=new Map(market?.rows.map(row=>[row.date,row]));
    const bundledEnd=market?.rows.at(-1)?.date;
    let updated=false;
    if (returns?.currency===stock.currency && ['live','previous'].includes(returns.source_status) && Array.isArray(returns.recent_closes)) {
      for (const row of returns.recent_closes) {
        if (!Array.isArray(row)) continue;
        const [date,close,asOf]=row;
        if (!Number.isFinite(stamp(date)) || date>returns.as_of || !(Number.isFinite(close) && close>0)) continue;
        const fx=fxRate?.(stock.currency,date);
        if (!Number.isFinite(fx?.rate) || fx.rate<=0) continue;
        const existing=byDate.get(date), observedAt=Date.parse(asOf);
        if (!existing && bundledEnd && date<bundledEnd) continue;
        byDate.set(date,{...existing,date,close:existing && date<bundledEnd ? existing.close : close/fx.rate,
          fx:existing && date<bundledEnd ? existing.fx ?? fx.rate : fx.rate,
          ...(Number.isFinite(observedAt)?{observedAt}:{})});
        updated=true;
      }
    }
    const eurListing=quote?.eurQuote;
    if (eurListing) {
      // A newer session on another venue cannot silently become the current
      // mark of the selected EUR listing (for example during a local holiday).
      for (const date of byDate.keys()) if (date>quote.date) {byDate.delete(date);updated=true;}
      for (const row of eurMarket.listingHistory(stock)) {
        if (row.date>quote.date || !byDate.has(row.date) && bundledEnd && row.date<bundledEnd) continue;
        const existing=byDate.get(row.date), fx=fxRate?.(stock.currency,row.date)?.rate;
        // A daily close carries date precision, never a made-up trade time.
        const {observedAt,retrievedAt,...daily}=existing ?? {};
        byDate.set(row.date,{...daily,...row,fx:fx ?? daily.fx});
        updated=true;
      }
    }
    if (!byDate.size && !eurListing) return market;
    const lastDate=[...byDate.keys()].sort().at(-1), last=byDate.get(lastDate);
    if ((eurListing || quote?.intraday || stock.field_sources?.price==='live') && quote && Number.isFinite(stamp(quote.date)) && (!lastDate || quote.date>=lastDate)) {
      const asOf=eurListing?.as_of || quote.intraday?.as_of || stock.as_of;
      const observedAt=Date.parse(asOf), retrievedAt=Date.parse(eurListing?.retrieved_at || quote.intraday?.retrieved_at || stock.field_updated_at?.price);
      if (eurListing || quote.date!==lastDate || !last?.observedAt || !Number.isFinite(observedAt) || observedAt>=last.observedAt) {
        const mark={...byDate.get(quote.date),date:quote.date,close:quote.value,fx:quote.fx?.rate,
          ...(eurListing?{quoteSymbol:eurListing.symbol,quoteCurrency:'EUR'}:{}),
          ...(Number.isFinite(observedAt) && asOf.slice(0,10)===quote.date?{observedAt}:{}),
          ...(Number.isFinite(retrievedAt)?{retrievedAt}:{})};
        // Earlier feeds can bridge a single missing close from their verified return.
        const day=returns?.periods?.['1d'];
        if (!eurListing && returns?.source_status==='live' && returns.currency===stock.currency &&
            day?.annualized===false && day.start===lastDate && day.end===returns.as_of && day.end>lastDate && day.end<quote.date &&
            Number.isFinite(day.value) && day.value>-100) {
          const startFx=fxRate?.(stock.currency,lastDate), endFx=fxRate?.(stock.currency,day.end);
          if (startFx && endFx) byDate.set(day.end,{date:day.end,close:last.close*startFx.rate*(1+day.value/100)/endFx.rate,fx:endFx.rate});
        }
        byDate.set(quote.date,mark);
        updated=true;
      }
    }
    if (!updated) return market;
    const rows=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
    return {...market,ticker:stock.ticker ?? market?.ticker,from:rows[0].date,through:rows.at(-1).date,rows};
  }

  function ledger(market,trades) {
    // A transfer's reported basis date and cost do not establish when the
    // shares entered this depot or the value of that contribution.
    if (!market?.rows.length || !trades.length || trades.some(isTransfer) || trades[0].date < market.rows[0].date) return null;
    let offset = 0, shares = 0, spent = 0;
    const rows = [];
    for (const quote of market.rows) {
      while (offset < trades.length && trades[offset].date <= quote.date) {
        const trade = trades[offset++];
        if (!(trade.chartPrice > 0 && trade.amount > 0)) return null;
        shares += trade.historical ? trade.shares : trade.shares * (trade.price / trade.chartPrice);
        spent += trade.amount;
      }
      if (shares) rows.push({date:quote.date, value:shares * quote.close, spent,
        ...(quote.observedAt?{observedAt:quote.observedAt}:{}),...(quote.retrievedAt?{retrievedAt:quote.retrievedAt}:{})});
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
      let value = 0, spent = 0, observedAt = 0, stale = false;
      ledgers.forEach((rows,index)=>{
        while (rows[offsets[index]+1]?.date <= date) offsets[index]++;
        const last=rows[offsets[index]];
        if (!last) return;
        if (stamp(date)-stamp(last.date)>7*dayMs) stale=true;
        value += last.value;
        spent += last.spent;
        if (last.date===date && last.observedAt) observedAt=Math.max(observedAt,last.observedAt);
      });
      if (!stale) combined.push({date,value,spent,...(observedAt?{observedAt}:{})});
    }
    return combined;
  }

  function currentHoldingsHistory(positions) {
    if (positions.some(({shares})=>!Number.isFinite(shares) || shares<0)) return [];
    const holdings=positions.filter(({shares})=>shares>0);
    if (!holdings.length) return [];
    const prices=holdings.map(({shares,quotes})=>new Map(quotes
      .filter(({value})=>Number.isFinite(value) && value>0)
      .map(row=>[row.date,{...row,value:row.value*shares}])));
    const values=[...prices[0].keys()].flatMap(date=>{
      const marks=prices.map(series=>series.get(date));
      if (marks.some(row=>!row)) return [];
      const value=marks.reduce((sum,row)=>sum+row.value,0);
      if (!Number.isFinite(value)) return [];
      const observedAt=Math.max(...marks.map(row=>row.observedAt ?? 0));
      const retrievedAt=Math.max(...marks.map(row=>row.retrievedAt ?? 0));
      return [{date,value,spent:0,...(observedAt?{observedAt}:{}),...(retrievedAt?{retrievedAt}:{})}];
    });
    return values.length>=2 ? values : [];
  }

  function performanceBounds(period, now, rows=[]) {
    if (period==='1d' && rows.length===2) return {min:rows[0].xTime,max:rows[1].xTime};
    if (period==='1w') {
      const today=berlinDay.format(now);
      return {min:stamp(periodStart(today,period)),max:stamp(today)};
    }
    return null;
  }

  function dailyMarks(rows,today,now) {
    const available=rows.filter(row=>row.date<=today && !(row.observedAt>now || row.retrievedAt>now));
    return [available.findLast(row=>row.date<today),available.at(-1)];
  }

  function dailyWindow(previous,latest,today) {
    if(!previous || !latest) return [];
    return windowReturns([
      {...previous,xTime:stamp(previous.date)},
      {...latest,xTime:stamp(today),...(latest.date<today ? {displayDate:today} : {})}
    ],previous);
  }

  function combinedDailyWindow(ledgers,now) {
    const today=berlinDay.format(now);
    const marks=ledgers.map(rows=>dailyMarks(rows,today,now));
    const sum=index=>marks.reduce((total,pair)=>{
      const row=pair[index];
      if(!row) return total;
      return {
        date:row.date>total.date ? row.date : total.date,
        value:total.value+row.value,spent:total.spent+row.spent,
        observedAt:Math.max(total.observedAt,row.observedAt ?? 0),
        retrievedAt:Math.max(total.retrievedAt,row.retrievedAt ?? 0)
      };
    },{date:'',value:0,spent:0,observedAt:0,retrievedAt:0});
    const previous=sum(0), latest=sum(1);
    return previous.date ? dailyWindow(previous,latest,today) : [];
  }

  function refreshWindow(snapshots,positions,fxRate,now,priceOnly=false) {
    if(hasEURListing(positions,now)) return eurRefreshWindow(snapshots,positions,fxRate,now,priceOnly);
    if(!positions.length || !snapshots?.length) return [];
    const points=snapshots.filter(snapshot=>Date.parse(snapshot.retrieved_at)<=now).map(snapshot=>{
      let value=0,spent=0,observedAt=0;
      for(const {stock,market,ledger} of positions){
        const [price,currency,asOf]=snapshot.quotes[stock.ticker] ?? [];
        const date=asOf?.slice(0,10);
        const rate=currency==='EUR' ? 1 : snapshot.fx_as_of===date
          ? snapshot.fx_rates[currency] : fxRate(currency,date)?.rate;
        if(currency!==stock.currency || !(price>0 && rate>0)) return null;
        observedAt=Math.max(observedAt,Date.parse(asOf));
        if(priceOnly){value+=price/rate;continue;}
        const holding=ledger.findLast(row=>row.date<=date);
        if(!holding) continue;
        const quote=market.rows.findLast(row=>row.date===holding.date);
        if(!(quote?.close>0)) return null;
        value+=holding.value/quote.close*price/rate;
        spent+=holding.spent;
      }
      return {date:snapshot.date,value,spent,observedAt,retrievedAt:Date.parse(snapshot.retrieved_at),refreshMark:true};
    });
    const latest=points.pop();
    if(!latest) return [];
    const prior=points.findLast(point=>point && Math.abs((latest.value-point.value)-(latest.spent-point.spent))>1e-8)
      ?? points.findLast(Boolean);
    return dailyWindow(prior,latest,latest.date);
  }

  function hasEURListing(positions,now=Date.now()) {
    return positions.some(({stock})=>Boolean(eurMarket.listingQuote(stock,now)));
  }

  function eurRefreshWindow(snapshots,positions,fxRate,now,priceOnly) {
    const today=berlinDay.format(now);
    const runs=(snapshots ?? []).filter(row=>Number.isFinite(Date.parse(row.retrieved_at)) && Date.parse(row.retrieved_at)<=now)
      .sort((a,b)=>Date.parse(a.retrieved_at)-Date.parse(b.retrieved_at));
    const latestRun=runs.at(-1), previous=[], latest=[];
    const snapshotQuote=(snapshot,stock,listing)=>{
      const [price,currency,asOf,symbol]=(listing?snapshot.eur_quotes:snapshot.quotes)?.[stock.ticker] ?? [];
      const observedAt=Date.parse(asOf), date=asOf?.slice(0,10);
      if (!(Number.isFinite(price) && price>0) || !Number.isFinite(observedAt) || observedAt>now
          || (listing ? currency!=='EUR' || symbol!==listing.symbol : currency!==stock.currency)) return null;
      const rate=currency==='EUR' ? 1 : snapshot.fx_as_of===date
        ? snapshot.fx_rates?.[currency] : fxRate?.(currency,date)?.rate;
      if (!(Number.isFinite(rate) && rate>0)) return null;
      return {date,priceEUR:price/rate,observedAt,retrievedAt:Date.parse(snapshot.retrieved_at)};
    };
    const valueMark=(position,mark)=>{
      if (priceOnly) return {...mark,value:mark.priceEUR,spent:0};
      const holding=position.ledger?.findLast(row=>row.date<=mark.date);
      if (!holding) return {...mark,value:0,spent:0};
      const close=position.market?.rows.findLast(row=>row.date===holding.date)?.close;
      if (!(Number.isFinite(close) && close>0)) return null;
      return {...mark,value:holding.value/close*mark.priceEUR,spent:holding.spent};
    };
    for (const position of positions) {
      const {stock}=position, listing=eurMarket.listingQuote(stock,now);
      // Only a current verified listing authorizes use of its old snapshots.
      // An absent or changed listing must never inherit an old EUR identity.
      const current=listing ? {date:listing.as_of.slice(0,10),priceEUR:listing.price,
        observedAt:Date.parse(listing.as_of),retrievedAt:Date.parse(listing.retrieved_at)}
        : latestRun && snapshotQuote(latestRun,stock,null);
      if (!current) return [];
      let prior;
      for (const run of runs) {
        if (run.date>=today) continue;
        const candidate=snapshotQuote(run,stock,listing);
        if (candidate && candidate.date<today && candidate.date<=current.date) prior=candidate;
      }
      if (listing) {
        const daily=eurMarket.listingHistory(stock,now).findLast(row=>row.date<today && row.date<=current.date);
        if (daily && (!prior || daily.date>=prior.date)) prior={date:daily.date,priceEUR:daily.close};
      }
      if (!prior) return [];
      const before=valueMark(position,prior), after=valueMark(position,current);
      if (!before || !after) return [];
      previous.push(before); latest.push(after);
    }
    const total=(marks,date)=>({date,value:marks.reduce((sum,row)=>sum+row.value,0),spent:marks.reduce((sum,row)=>sum+row.spent,0),
      ...(marks.every(row=>Number.isFinite(row.observedAt)) ? {observedAt:Math.max(...marks.map(row=>row.observedAt))} : {}),
      ...(marks.some(row=>Number.isFinite(row.retrievedAt)) ? {retrievedAt:Math.max(...marks.map(row=>row.retrievedAt || 0))} : {}),refreshMark:true});
    return dailyWindow(total(previous,previous.map(row=>row.date).sort().at(-1)),total(latest,today),today);
  }

  function performanceWindow(rows,period,priceOnly=false,now) {
    if (!rows.length) return [];
    if (period==='1d' && Number.isFinite(now)) {
      const today=berlinDay.format(now);
      return dailyWindow(...dailyMarks(rows,today,now),today);
    }
    if (period==='1d') return dailyWindow(rows.at(-2),rows.at(-1),rows.at(-1).date);
    const bounds=Number.isFinite(now) ? performanceBounds(period,now) : null;
    if (bounds) {
      const time=row=>stamp(row.date);
      const visible=rows.filter(row=>time(row)>=bounds.min && time(row)<=bounds.max && !(row.observedAt>now));
      const previous=rows.findLast(row=>time(row)<bounds.min);
      if (!visible.length) return [];
      const opening=time(visible[0])===bounds.min ? visible[0] : previous ?? visible[0];
      const points=time(opening)<bounds.min ? [{...opening,xTime:bounds.min},...visible] : visible;
      return windowReturns(points.map(row=>({...row,xTime:row.xTime ?? time(row)})),opening);
    }
    let baseline;
    const start=periodStart(rows.at(-1).date,period);
    baseline=start===null ? -1 : rows.findLastIndex(row=>row.date<=start);
    if (baseline<0 && priceOnly && start!==null) {
      if (stamp(rows[0].date)-stamp(start)>7*dayMs) return [];
      baseline=0;
    }
    return windowReturns(rows.slice(Math.max(0,baseline)),rows[baseline] ?? (priceOnly?rows[0]:null));
  }

  function extendChartToToday(rows,period,now) {
    const last=rows.at(-1), today=berlinDay.format(now);
    if(period==='1d' || !last || last.date>=today) return rows;
    return [...rows,{...last,displayDate:today,xTime:stamp(today)}];
  }

  function fearBars(points, scoreForDay, threshold, maxTime) {
    const scores = new Map(), data = [];
    const isWeekday = time => {
      const day = new Date(time).getUTCDay();
      return day>=1 && day<=5;
    };
    for (const point of points) {
      const date = point.displayDate ?? point.date;
      const session = stamp(date), x = point.xTime ?? session;
      // The first quote can be shifted to the left edge of the selected range.
      if (!isWeekday(session) || !isWeekday(x)) continue;
      const score = scoreForDay(date);
      if (!Number.isFinite(score)) continue;
      scores.set(date,score);
      const midpoint=session+dayMs/2;
      if (x===session && midpoint<=maxTime && score<=threshold) data.push({x:midpoint,y:threshold-score});
    }
    return {data,scores};
  }

  const purchaseSentimentBands = [
    {key:'0-10',label:'0–10'},
    {key:'10-20',label:'10–20'},
    {key:'20-30',label:'20–30'},
    {key:'30-40',label:'30–40'},
    {key:'above-40',label:'40+'}
  ];

  function purchaseFearScore(date,scoreForDay) {
    const time = stamp(date);
    if (!Number.isFinite(time) || iso(time)!==date) return undefined;
    // Closed sessions have no daily reading. Use only a recent reading
    // available on or before the purchase date, including long weekends.
    for (let offset=0; offset<=3; offset++) {
      const score = scoreForDay(iso(time-offset*dayMs));
      if (Number.isFinite(score) && score>=0 && score<=100) return score;
    }
    return undefined;
  }

  function purchaseVolumeByPeriod(trades, minTime, maxTime, period, scoreForDay) {
    const emptyVolume = () => ({total:0,count:0,classifiedTotal:0,
      breakdown:Object.fromEntries(purchaseSentimentBands.map(({key})=>[key,0]))});
    const result = {...emptyVolume(),groups:[],days:[]};
    if (!Number.isFinite(minTime) || !Number.isFinite(maxTime) || maxTime<minTime) return result;
    const end = iso(maxTime);
    const requestedStart = period==='ytd' ? end.slice(0,4)+'-01-01' : periodStart(end,period);
    const first = Math.max(stamp(iso(minTime)),requestedStart ? stamp(requestedStart) : -Infinity);
    const last = stamp(end);
    const duration = last-first;
    const weekly = ['1m','3m'].includes(period) || period==='ytd' && duration<=90*dayMs;
    const monthBuckets = {'6m':1,ytd:1,'1y':1,'3y':3,'5y':3,max:3};
    let months = weekly ? 0 : monthBuckets[period] ?? 0;
    if (period==='max' && duration>6*365.25*dayMs) months = 12;
    const groups = new Map();
    const days = new Map();
    for (const trade of trades) {
      if (isTransfer(trade) || !Number.isFinite(trade?.amount) || trade.amount<=0) continue;
      const time = stamp(trade.date);
      if (!Number.isFinite(time) || time<first || time>last || iso(time)!==trade.date) continue;
      const date = new Date(time);
      let start = first, finish = last;
      if (weekly) {
        start = time-((date.getUTCDay()+6)%7)*dayMs;
        finish = start+6*dayMs;
      } else if (months) {
        const month = Math.floor(date.getUTCMonth()/months)*months, year = date.getUTCFullYear();
        start = Date.UTC(year,month,1);
        finish = Date.UTC(year,month+months,0);
      }
      start = Math.max(start,first);
      finish = Math.min(finish,last);
      if (!groups.has(start)) groups.set(start,{start:iso(start),end:iso(finish),...emptyVolume()});
      const group = groups.get(start);
      let day = days.get(trade.date);
      if (!day) {
        const score = purchaseFearScore(trade.date,scoreForDay);
        // 10, 20 and 30 start a new band. Exactly 40 remains in the 30–40 band.
        const band = score===undefined ? null : purchaseSentimentBands[score>40 ? 4 : Math.min(3,Math.floor(score/10))].key;
        day = {date:trade.date,total:0,start:group.start,end:group.end,band};
        days.set(trade.date,day);
      }
      day.total += trade.amount;
      for (const volume of [group,result]) {
        volume.total += trade.amount;
        volume.count++;
        if (day.band) {
          volume.classifiedTotal += trade.amount;
          volume.breakdown[day.band] += trade.amount;
        }
      }
    }
    result.groups = [...groups.values()].sort((a,b)=>a.start.localeCompare(b.start));
    result.days = [...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
    return result;
  }

  function windowReturns(rows,opening) {
    const marketValue=opening?.value ?? 0;
    const invested=opening?.spent??0;
    return rows.map(row=>{
      const basis=marketValue+row.spent-invested;
      const gain=row.value-basis;
      return {...row,gain,returnRate:basis>0 ? gain/basis : null};
    });
  }

  function priceCagr(opening,closing) {
    if (!(opening?.value>0 && closing?.value>0)) return null;
    const years=(stamp(closing.date)-stamp(opening.date))/(365.2425*dayMs);
    if (!(years>0)) return null;
    return Math.expm1(Math.log(closing.value/opening.value)/years);
  }

  function holdingCost(lots, heldShares, price) {
    if (!(Number.isFinite(heldShares) && heldShares>0)) return null;
    let recordedShares=0, knownShares=0, invested=0;
    for (const {shares,amount} of lots) {
      if (!(Number.isFinite(shares) && shares>0)) return null;
      recordedShares+=shares;
      if (amount===null) continue;
      if (!(Number.isFinite(amount) && amount>0)) return null;
      knownShares+=shares;
      invested+=amount;
    }
    // Recorded lots can represent a subset of a holding, but without a sale
    // history they cannot identify remaining lots when more shares are recorded.
    const tolerance=Math.max(1e-8,heldShares*Number.EPSILON*lots.length);
    if (!(invested>0) || recordedShares-heldShares>tolerance) return null;
    const value=Number.isFinite(price) && price>0 ? knownShares*price : null;
    const gain=value===null ? null : value-invested;
    return {invested,knownShares,complete:heldShares-knownShares<=tolerance,average:invested/knownShares,
      value,gain,returnRate:gain===null ? null : gain/invested};
  }

  function comparePerformanceRange(points, firstIndex, lastIndex, priceOnly=false) {
    const start = Math.min(firstIndex,lastIndex), end = Math.max(firstIndex,lastIndex);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>=points.length) return null;
    const first = points[start], last = points[end];
    const validValue = point => Number.isFinite(point?.value) && point.value>=0;
    if (!validValue(first) || !validValue(last)) return null;
    const contributions = priceOnly ? 0 : last.spent-first.spent;
    const gain = (last.value-first.value)-contributions;
    if (!Number.isFinite(gain) || contributions<0) return null;
    if (start===end) return {gain,returnRate:0};
    if (contributions===0) {
      const returnRate = gain/first.value;
      return {gain,returnRate:Number.isFinite(returnRate) ? returnRate : null};
    }

    // Link the return of each sampled step with its contributions in the
    // opening basis, consistent with the rate used by the one-step window.
    let factor = null;
    for (let index=start+1;index<=end;index++) {
      const previous = points[index-1], point = points[index];
      if (!validValue(previous) || !validValue(point)) return {gain,returnRate:null};
      const paid = point.spent-previous.spent, basis = previous.value+paid;
      if (!Number.isFinite(basis) || paid<0 || (basis===0 && point.value>0)) return {gain,returnRate:null};
      if (basis>0) factor = (factor ?? 1)*(point.value/basis);
    }
    return {gain,returnRate:Number.isFinite(factor) ? factor-1 : null};
  }

  // Solve the future value of dated purchases for the log of the annual factor.
  // With purchase-only cash flows the equation is monotone and has at most one root.
  function purchaseCagr(trades,closing) {
    if(!closing || !Number.isFinite(closing.value) || closing.value<=0 || trades.some(isTransfer)) return null;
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

  function benchmarkIntradayQuote(item,now=Date.now()) {
    const quote=item?.intraday_quote;
    if (quote?.currency!=='EUR' || !Number.isFinite(quote.price) || quote.price<=0) return null;
    const observedAt=Date.parse(quote.as_of), retrievedAt=Date.parse(quote.retrieved_at);
    if (!(observedAt<=retrievedAt && retrievedAt<=now) || quote.date!==berlinDay.format(observedAt)
        || !(quote.date>item.rows?.at(-1)?.[0])) return null;
    return {date:quote.date,price:quote.price,observedAt};
  }

  // Both portfolios receive the same dated EUR cash flows. On a non-trading
  // day the ETF order executes at the next recorded Xetra close.
  function benchmarkLedger(trades,quotes,through,mark) {
    if (!trades.length || !quotes?.length || trades.some(isTransfer) || trades[0].date<quotes[0][0]) return [];
    let offset=0, units=0, spent=0;
    const rows=[];
    for (const [date,close] of quotes) {
      if (date>through) break;
      while (trades[offset]?.date<=date) {
        const trade=trades[offset++];
        if (!(trade.amount>0) || stamp(date)-stamp(trade.date)>7*dayMs) return [];
        units+=trade.amount/close;
        spent+=trade.amount;
      }
      if (spent>0) rows.push({date,value:units*close,spent});
    }
    if (mark && mark.date<=through && mark.date>quotes.at(-1)[0]) {
      // Cash paid since the last confirmed close remains uninvested until the
      // next close. The live quote marks the existing units at market value.
      const pending=trades.slice(offset).filter(trade=>trade.date<=mark.date);
      if (pending.some(trade=>!(trade.amount>0))) return [];
      const cash=pending.reduce((total,trade)=>total+trade.amount,0);
      if (spent+cash>0) rows.push({date:mark.date,value:units*mark.price+cash,spent:spent+cash});
    }
    return rows;
  }

  function benchmarkComparison(stockLedger,trades,quotes) {
    if (!stockLedger?.length) return null;
    const stockValues=new Map(stockLedger.map(row=>[row.date,row]));
    const common=benchmarkLedger(trades,quotes,stockLedger.at(-1).date).flatMap(row=>{
      const actual=stockValues.get(row.date);
      return actual && Math.abs(actual.spent-row.spent)<.01
        ? [{date:row.date,stock:actual.value,etf:row.value,spent:row.spent}] : [];
    });
    const end=common.at(-1);
    if (!end || stamp(stockLedger.at(-1).date)-stamp(end.date)>7*dayMs) return null;
    const cash=trades.filter(trade=>trade.date<=end.date);
    const endOfYears=common.filter((row,index)=>row.date.slice(0,4)!==common[index+1]?.date.slice(0,4));
    const years=endOfYears.map((close,index)=>{
      const opening=endOfYears[index-1], start=opening?.date ?? cash[0].date;
      const flows=cash.filter(trade=>!opening || trade.date>start);
      const yearsElapsed=(stamp(close.date)-stamp(start))/(365*dayMs);
      const periodRate=key=>{
        const deposits=opening ? [{date:start,amount:opening[key]},...flows] : flows;
        const rate=purchaseCagr(deposits,{date:close.date,value:close[key]});
        return rate===null ? null : Math.expm1(Math.log1p(rate)*yearsElapsed);
      };
      return {year:close.date.slice(0,4),stock:periodRate('stock'),etf:periodRate('etf')};
    });
    return {
      first:cash[0].date,end,covered:cash.length,years,
      stockCagr:purchaseCagr(cash,{date:end.date,value:end.stock}),
      etfCagr:purchaseCagr(cash,{date:end.date,value:end.etf})
    };
  }

  const benchmarkDay=point=>point.displayDate ?? point.date;

  function benchmarkLine(rows,quotes,mark) {
    const closes=new Map(quotes);
    if (mark) closes.set(mark.date,mark.price);
    const start=rows.find(point=>closes.has(benchmarkDay(point)));
    if (!start) return [];
    const base=closes.get(benchmarkDay(start));
    return rows.filter(point=>closes.has(benchmarkDay(point))).map(point=>{
      const date=benchmarkDay(point), factor=closes.get(date)/base;
      return {x:point.xTime ?? stamp(date),y:start.value*factor,point,rate:factor-1,
        quoteDate:date,observedAt:date===mark?.date ? mark.observedAt : undefined};
    });
  }

  function benchmarkPortfolioLine(rows,trades,quotes,period,metric,mark) {
    if (!rows.length) return [];
    const valuations=new Map(benchmarkLedger(trades,quotes,benchmarkDay(rows.at(-1)),mark).map(row=>[row.date,row]));
    const matched=rows.flatMap(point=>{
      const row=valuations.get(benchmarkDay(point));
      return row && Math.abs(row.spent-point.spent)<.01 ? [{...row,point}] : [];
    });
    if (matched.length<2) return [];
    return windowReturns(matched,period==='max' ? null : matched[0]).map(row=>({
      x:row.point.xTime ?? stamp(row.date), y:row[metric], point:row.point, rate:row.returnRate,
      quoteDate:row.date,observedAt:row.date===mark?.date ? mark.observedAt : undefined
    }));
  }

  function sortPositions(positions,key) {
    const value=position=>Number.isFinite(position[key]) ? position[key] : -Infinity;
    return [...positions].sort((a,b)=>value(a)>value(b) ? -1 : value(a)<value(b) ? 1 : 0);
  }

  const model={periods,normalizeMarket,withLatestQuote,ledger,combinedLedger,currentHoldingsHistory,combinedDailyWindow,refreshWindow,hasEURListing,performanceBounds,performanceWindow,extendChartToToday,comparePerformanceRange,priceCagr,holdingCost,
    fearBars,purchaseSentimentBands,purchaseFearScore,purchaseVolumeByPeriod,purchaseCagr,benchmarkComparison,benchmarkIntradayQuote,benchmarkLine,benchmarkPortfolioLine,sortPositions};
  if(typeof module!=='undefined') module.exports=model;
  else window.TreehousePerformanceModel=Object.freeze(model);
})();
