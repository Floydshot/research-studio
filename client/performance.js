'use strict';

(() => {
  const marketCache = new Map();
  const demoHistoryCache = new Map();
  const amount = new Intl.NumberFormat('en-GB',{style:'currency',currency:'EUR',maximumFractionDigits:0});
  const signedAmount = new Intl.NumberFormat('en-GB',{style:'currency',currency:'EUR',maximumFractionDigits:0,signDisplay:'exceptZero'});
  const execution = new Intl.NumberFormat('en-GB',{style:'currency',currency:'EUR'});
  const costPerShare = new Intl.NumberFormat('en-GB',{style:'currency',currency:'EUR',maximumFractionDigits:8});
  const signedExecution = new Intl.NumberFormat('en-GB',{style:'currency',currency:'EUR',signDisplay:'exceptZero'});
  const percent = new Intl.NumberFormat('en-GB',{style:'percent',maximumFractionDigits:2,signDisplay:'exceptZero'});
  const growthPercent = new Intl.NumberFormat('en-GB',{style:'percent',maximumFractionDigits:2});
  const share = new Intl.NumberFormat('en-GB',{style:'percent',maximumFractionDigits:1});
  const quantity = new Intl.NumberFormat('en-GB',{maximumFractionDigits:1});
  const lotQuantity = new Intl.NumberFormat('en-GB',{maximumFractionDigits:8});
  const decimal = new Intl.NumberFormat('en-GB',{maximumFractionDigits:1});
  const axisAmount = new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:2});
  const multiple=value=>Number.isFinite(value) ? decimal.format(value)+'×' : '—';
  const moodTitles={'extreme fear':'Extreme Fear',fear:'Fear',neutral:'Neutral',greed:'Greed','extreme greed':'Extreme Greed'};
  const sentiment=day=>Number.isFinite(day?.fear)
    ? [moodTitles[day.mood],decimal.format(day.fear)].filter(Boolean).join(' · ') : '—';
  const benchmarks={
    world:{label:'MSCI World',ticker:'EUNL.DE',source:'https://www.ishares.com/de/privatanleger/de/produkte/251882/ishares-msci-world-ucits-etf-acc-fund'},
    sp500:{label:'S&P 500',ticker:'SXR8.DE',source:'https://www.ishares.com/de/privatanleger/de/produkte/253743/ishares-core-s-p-500-ucits-etf-sxr8'},
    nasdaq:{label:'Nasdaq 100',ticker:'SXRV.DE',source:'https://www.ishares.com/de/privatanleger/de/produkte/253741/ishares-nasdaq-100-ucits-etf-sxrv'}
  };
  const floydRatingStocks={
    perfect:['AMZN','PANW','GOOGL'],
    good:['NVDA','ANET','META'],
    'not-cool':['NET','AAPL','MSFT']
  };
  const layers={
    reference:{label:'Hist. P/E',axis:'reference'},
    fair:{label:'Fair Value',axis:'y'},
    fear:{label:'Fear',axis:'fear'},
    purchases:{label:'Purchases',axis:'fear'},
    ...benchmarks
  };
  const fearThreshold = 40;
  const extremeFearThreshold = 25;
  const purchaseBarLimit = fearThreshold*0.85;
  const dayMs = 86400000;
  let benchmarkSeries={}, benchmarkRequest, benchmarkLoadedAt=0, benchmarkRefresh;
  const enabledLayers=new Set();
  const mobileChart = matchMedia('(max-width: 700px)');
  const touchInput = matchMedia('(hover: none)');
  const touchChart = () => mobileChart.matches || touchInput.matches;
  const calendar = new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'UTC'});
  const compact = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
  const intraday = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'});
  const months = new Intl.DateTimeFormat('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'});
  const shortYears = new Intl.DateTimeFormat('en-GB',{year:'2-digit',timeZone:'UTC'});
  const money = value => Number.isFinite(value) ? amount.format(Math.abs(value)<.5 ? 0 : value) : '—';
  const signedMoney = value => Number.isFinite(value) ? signedAmount.format(Math.abs(value)<.5 ? 0 : value) : '—';
  const dateText = day => calendar.format(new Date(day+'T00:00:00Z'));
  const xTime = point => point.xTime ?? Date.parse(point.date);
  const quoteDate = point => range==='1d' && point.observedAt ? intraday.format(point.observedAt) : dateText(point.date);
  const pointDate = point => point.displayDate || point.refreshMark ? dateText(point.displayDate ?? point.date) : quoteDate(point);
  const $ = id => document.getElementById(id);
  const el = (tag,className,text) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(text != null) node.textContent = text;
    return node;
  };
  const button = (text,className) => {
    const node = el('button',className,text);
    node.type = 'button';
    return node;
  };
  const readStored = key => {
    try { return localStorage.getItem(key); } catch { return null; }
  };

  function marketFor(stock, model, quoteEUR) {
    const purchaseChart=window.PurchaseHistoryMarkets?.[stock.ticker]===stock.currency;
    const archive=window.PerformancePriceArchives?.[stock.ticker]===stock.currency;
    if (!purchaseChart && !archive) return Promise.resolve(null);
    if (!marketCache.has(stock.ticker)) {
      const ticker=encodeURIComponent(stock.ticker);
      const path=purchaseChart ? '/purchase-history/'+ticker.toLowerCase()+'.html' : '/performance-prices/'+ticker+'.json';
      const promise=fetch(path)
        .then(response => {
          if (!response.ok) throw new Error('Price history is unavailable');
          return purchaseChart ? response.text() : response.json();
        })
        .then(payload => {
          let market=payload;
          if (purchaseChart) {
            const doc=new DOMParser().parseFromString(payload,'text/html');
            market=JSON.parse(doc.getElementById('market-data')?.textContent || 'null');
          }
          if (market?.ticker!==stock.ticker || market.currency!==stock.currency) throw new Error('Price history does not match this security');
          if (!purchaseChart && stock.currency!=='EUR') {
            const listing=quoteEUR(stock)?.eurQuote;
            if (market.priceCurrency!=='EUR' || market.quoteSymbol!==listing?.symbol ||
                market.isin!==listing?.isin || stock.isin && market.isin!==stock.isin) {
              throw new Error('Price archive does not match the EUR listing');
            }
          }
          return model.normalizeMarket(market);
        }).catch(()=>{
          marketCache.delete(stock.ticker);
          return null;
        });
      marketCache.set(stock.ticker,promise);
    }
    return marketCache.get(stock.ticker);
  }

  function loadBenchmarks(refresh) {
    const now=Date.now();
    if (benchmarkRequest || (refresh===benchmarkRefresh && now-benchmarkLoadedAt<60*1000)) return;
    benchmarkRequest=fetch('/performance-benchmarks.json?_refresh='+now,{cache:'no-store'})
      .then(response=>{
        if (!response.ok) throw new Error('Benchmark prices are unavailable');
        return response.json();
      })
      .then(data=>{
        if (data.version!==1) throw new Error('Unsupported benchmark price format');
        const series=Object.fromEntries(Object.entries(benchmarks).flatMap(([key,{ticker}])=>{
          const item=data.series?.[key], rows=item?.rows;
          if (item?.ticker!==ticker || item.currency!=='EUR' || !Array.isArray(rows) || !rows.length ||
              !rows.every((row,i)=>Array.isArray(row) && /^\d{4}-\d{2}-\d{2}$/.test(row[0]) && Number.isFinite(row[1]) &&
                row[1]>0 && (!i || row[0]>rows[i-1][0]))) return [];
          return [[key,item]];
        }));
        benchmarkSeries={...benchmarkSeries,...series};
        benchmarkRefresh=refresh;
        benchmarkLoadedAt=Date.now();
        paint(false);
      })
      .catch(()=>{})
      .finally(()=>{benchmarkRequest=null;});
  }

  const privateProject = project => project === 'floyd' || project === 'ts';
  const emptyHistory = () => ({revision:0,buys:'',ratings:{}});
  function localHistory(project,ticker,depot) {
    const read = key => readStored(purchases.purchaseStorageKey(project,ticker,key,depot));
    let ratings;
    try { ratings = JSON.parse(read('ratings') || '{}'); } catch { ratings = {}; }
    const stored = read('buys');
    const demo = project==='open' ? demoHistoryCache.get(purchases.purchaseStorageKey(project,ticker,'buys',depot)) : undefined;
    return {revision:0,buys:(demo?.stored === stored ? demo.buys : stored) ?? '',ratings:ratings || {}};
  }

  function migrateDemoOpeningLot(demo, next, stock, depot, market, stored, shares) {
    const [opening, ...later] = stored.split('\n');
    const old = /^(\d+,\d{4});(\d+,\d{3});(\d+,\d{2});(\d{4}-\d{2}-\d{2})$/.exec(opening);
    if (!old) return null;
    const [, unitPrice, quantity, total, date] = old;
    const oldShares = purchases.parseMoney(quantity);
    if (demo.legacyOpeningPurchase(stock, oldShares, next.fxRate, date) !== opening) {
      const close = market.rows.find(row=>row.date===date)?.close;
      const price = Number(close?.toFixed(4));
      if (price !== purchases.parseMoney(unitPrice) || Number((price * oldShares).toFixed(2)) !== purchases.parseMoney(total)) return null;
    }
    const {ratings} = localHistory(next.project, stock.ticker, depot);
    const buys = later.join('\n');
    try {
      if (purchases.reviewTrades(opening, market, ratings)[0]?.manual) return null;
      const remainder = shares - purchases.parseTrades(buys).reduce((sum, trade) => {
        const chartPrice = purchases.splitAdjustedPurchasePrice(trade, market);
        return sum + (chartPrice > 0 ? trade.shares * trade.price / chartPrice : trade.shares);
      }, 0);
      return remainder > 0 ? {shares: remainder, buys} : null;
    } catch { return null; }
  }

  function seedDemoPurchases(next, markets, sources) {
    if (next.project !== 'open' || !next.demoPositions) return;
    const demo = window.OpenProjectDemo;
    const pending = new Map();
    for (const stock of next.stocks) {
      const market = markets.get(stock.ticker);
      if (!market) continue;
      const members = next.readOnly ? sources.get(stock.ticker) ?? [] : [{id: next.depot, stock}];
      for (const {id, stock: member} of members) {
        const {ticker} = member;
        if (!next.demoPositions.get(id)?.has(ticker)) continue;
        const key = purchases.purchaseStorageKey(next.project, ticker, 'buys', id);
        const version = purchases.purchaseStorageKey(next.project, ticker, 'demo-lots', id);
        if (readStored(version) === '2' || demoHistoryCache.has(key)) continue;
        const shares = next.readOnly ? next.currentShares(member, id) : next.currentShares(member);
        if (!(shares > 0)) continue;
        const stored = readStored(key);
        const lots = stored === null ? {shares, buys: ''} : migrateDemoOpeningLot(demo, next, member, id, market, stored, shares);
        if (!lots) continue;
        if (!pending.has(id)) pending.set(id, new Map());
        pending.get(id).set(ticker, {...lots, key, version, stored});
      }
    }
    if (!pending.size) return;
    const customDepots = [...pending].map(([id, entries]) => ({id, settings: {
      shares: Object.fromEntries([...entries].map(([ticker, entry]) => [ticker, entry.shares]))
    }}));
    const today = new Date().toISOString().slice(0, 10);
    const asOf = [...markets.values()].reduce((latest, market) =>
      market?.through <= today && market.through > latest ? market.through : latest, '');
    const generated = demo.openingPurchases({customDepots}, markets, asOf);
    for (const [id, positions] of Object.entries(generated ?? {})) {
      for (const [ticker, history] of Object.entries(positions)) {
        const entry = pending.get(id)?.get(ticker);
        if (!entry || !history) continue;
        const buys = [history, entry.buys].filter(Boolean).join('\n');
        try {
          localStorage.setItem(entry.key, buys);
          localStorage.setItem(entry.version, '2');
        } catch { demoHistoryCache.set(entry.key, {stored: entry.stored, buys}); }
      }
    }
  }

  async function purchaseRequest(project,depot,ticker='',options={}) {
    const route='purchases'+(ticker?'/'+encodeURIComponent(ticker):'')+'?depot='+encodeURIComponent(depot);
    return window.ProjectWorkspaces.authenticatedRequest(project, route, options);
  }

  async function fetchHistories(project,depot) {
    const response=await purchaseRequest(project,depot);
    if(!response.ok) throw new Error('Could not load purchase history.');
    return (await response.json()).histories;
  }

  async function fetchOverviewHistories(project,depots) {
    const results=await Promise.allSettled(depots.map(({id})=>fetchHistories(project,id)));
    return {
      byDepot:new Map(results.flatMap((result,index)=>result.status==='fulfilled' ? [[depots[index].id,result.value]] : [])),
      failed:results.some(result=>result.status==='rejected')
    };
  }

  async function writeHistory(project,depot,ticker,history,change,workspace) {
    for(let attempt=0;attempt<3;attempt++) {
      const next=change(history);
      if(!next) return history;
      const response=await purchaseRequest(project,depot,ticker,{
        method:'PUT', headers:{'Content-Type':'application/json','If-Match':String(history.revision)}, body:JSON.stringify(workspace ? {...next,depotRevision:workspace.revision} : next)
      });
      if(response.ok) return response.json();
      if((next.historyOnly || next.transferPurchases) && response.status===400) {
        const {error}=await response.json();
        if(error) throw new Error(error);
      }
      if(response.status!==409 || workspace || next.transferPurchases) break;
      history=(await fetchHistories(project,depot))[ticker] ?? emptyHistory();
    }
    throw new Error('Could not save purchase history. Please try again.');
  }

  const purchaseDecimal=new Intl.NumberFormat('de-DE',{useGrouping:false,maximumSignificantDigits:21});
  function appendPurchases(saved, additions) {
    const decimalOrBlank=value=>value===null ? '' : purchaseDecimal.format(value);
    const rows=additions.map(({price,shares,amount,date,type,historical})=>{
      const fields=[decimalOrBlank(price),purchaseDecimal.format(shares),decimalOrBlank(amount),date];
      if(historical) fields.push(type==='transfer' ? 'transfer' : 'historical');
      return fields.join(';');
    });
    return [saved.trim(),...rows].filter(Boolean).join('\n');
  }

  async function loadPurchaseHistories(project,depot) {
    const histories=await fetchHistories(project,depot);
    const prefix='purchase-history:'+project+':'+(depot==='tech'?'':depot+':');
    let tickers=[];
    try {
      tickers=Object.keys(localStorage).filter(key=>key.startsWith(prefix) && key.endsWith(':buys'))
        .map(key=>key.slice(prefix.length,-5)).filter(ticker=>/^[A-Z0-9][A-Z0-9.^=-]{0,29}$/.test(ticker));
    } catch { /* The cloud copy remains available with browser storage disabled. */ }
    const migrations=await Promise.allSettled(tickers.map(async ticker=>{
      const marker=purchases.purchaseStorageKey(project,ticker,'cloud-migrated',depot);
      if(readStored(marker)==='1') return;
      const legacy=localHistory(project,ticker,depot);
      if(!legacy.buys.trim()) return;
      try {
        histories[ticker]=await writeHistory(project,depot,ticker,histories[ticker] ?? emptyHistory(),current=>{
          if(!current.buys) return legacy;
          const listed=purchases.reviewTrades(current.buys,{rows:[]});
          const known=new Set(listed.map(trade=>trade.storageId));
          const additions=purchases.reviewTrades(legacy.buys,{rows:[]}).filter(trade=>!known.has(trade.storageId));
          const ratings={...current.ratings};
          for(const trade of additions) {
            const rating=legacy.ratings[trade.storageId];
            if(rating) ratings[trade.storageId]=rating;
          }
          if(!additions.length && Object.keys(ratings).length===Object.keys(current.ratings).length) return null;
          return {buys:appendPurchases(current.buys,additions),ratings};
        });
      } catch(error) {
        histories[ticker] ??= legacy;
        throw error;
      }
      try { localStorage.setItem(marker,'1'); } catch { /* Transaction merge is idempotent. */ }
    }));
    return {histories,failed:migrations.some(result=>result.status==='rejected')};
  }

  async function saveHistory(project,depot,ticker,change,workspace) {
    const current=privateProject(project) ? purchaseHistories[ticker] ?? emptyHistory() : localHistory(project,ticker,depot);
    if(privateProject(project)) return writeHistory(project,depot,ticker,current,change,workspace);
    const next=change(current);
    if(next) {
      localStorage.setItem(purchases.purchaseStorageKey(project,ticker,'buys',depot),next.buys);
      localStorage.setItem(purchases.purchaseStorageKey(project,ticker,'ratings',depot),JSON.stringify(next.ratings));
    }
    return next ?? current;
  }

  function reviewHistory(history,market) {
    try {
      const trades=history.buys.trim() ? purchases.reviewTrades(history.buys,market || {rows:[]},history.ratings,chartRatingUpdates?.sentiment) : [];
      const origins=new Map((history.transferOrigins ?? []).map(origin=>[origin.purchaseId,origin]));
      return {trades:trades.map(trade=>origins.has(trade.storageId) ? {...trade,transferOrigin:origins.get(trade.storageId)} : trade),damaged:false};
    }
    catch { return {trades:[],damaged:true}; }
  }

  function summarizePosition(stock,market,{trades,damaged},storedShares) {
    const historical=trades.some(trade=>trade.historical);
    const recordedShares=trades.reduce((sum,trade)=>sum+adjustedBuy(trade).shares,0);
    const fullHistory=!historical || Number.isFinite(storedShares) && Math.abs(recordedShares-storedShares)<1e-8;
    const ledger=fullHistory ? model.ledger(market,trades) : null;
    const quotes=market?.rows.map(({date,close,observedAt,retrievedAt})=>({date,value:close,spent:0,observedAt,retrievedAt})) || [];
    return {stock,market,trades,ledger,quotes,damaged,historical,recordedShares,cagr:model.purchaseCagr(trades,ledger?.at(-1))};
  }

  function buildPosition(stock,market,project,depot) {
    const history=privateProject(project) && purchaseHistories
      ? purchaseHistories[stock.ticker] ?? emptyHistory() : localHistory(project,stock.ticker,depot);
    return summarizePosition(stock,market,reviewHistory(history,market),context.currentShares(stock));
  }

  function buildOverviewPosition(stock,market,next,sources,byDepot) {
    const trades=[];
    let damaged=false, hasStoredShares=false, shares=0;
    for(const {id,stock:sourceStock} of sources) {
      const histories=byDepot?.get(id);
      const history=histories ? histories[stock.ticker] ?? emptyHistory() : localHistory(next.project,stock.ticker,id);
      const source=reviewHistory(history,market);
      damaged ||= source.damaged;
      for(const trade of source.trades) trades.push({...trade,storageId:id+':'+trade.storageId});
      const storedShares=next.currentShares(sourceStock,id);
      hasStoredShares ||= Number.isFinite(storedShares);
      shares+=storedShares ?? source.trades.reduce((sum,trade)=>sum+adjustedBuy(trade).shares,0);
    }
    trades.sort((a,b)=>a.date.localeCompare(b.date));
    const storedShares=hasStoredShares ? shares : null;
    return {...summarizePosition(stock,market,{trades,damaged},storedShares),overviewStoredShares:storedShares};
  }

  const model = window.TreehousePerformanceModel;
  const purchases = window.TreehousePurchases;
  const defaultPeriod = '1d';
  const defaultPositionPeriod = 'max';
  const purchasePreviewSize = 5;
  let section, context, positions = [], selected = '', chart, request = 0, pending = false;
  let chartRatingUpdates;
  let range = defaultPeriod, positionRange = defaultPositionPeriod, positionSort = null, pinned = null;
  let graphMetric = 'gain';
  let focusedBuy = null, availableBuys = [], entry = null;
  let selectedReadout = null;
  const selectedWindow = new Map();
  let purchaseHistories = null, purchaseSyncFailed = false;
  let purchaseVolume, selectedPurchasePeriod, selectedPurchaseBand;
  const scrubPointers = new Map();
  let scrubSeries = [], scrubFrame = 0, suppressScrubClick = false, deferredPaint = null, hoverIndex = null;

  function reset() {
    request++;
    context=null;
    positions=[];
    purchaseHistories=null;
    purchaseSyncFailed=false;
    selected='';
    selectedReadout=null;
    selectedWindow.clear();
    range=defaultPeriod;
    positionRange=defaultPositionPeriod;
    graphMetric='gain';
    positionSort=null;
    pinned=null;
    enabledLayers.clear();
    pending=false;
    if(section) clearScrub();
    chart?.destroy();
    chart=null;
    scrubSeries=[];
    if(!section) return;
    for(const id of ['performance-positions-body','performance-purchases','performance-ratings','performance-benchmark-cards']) $(id).replaceChildren();
    $('performance-purchase-count').textContent='—';
    $('performance-purchase-empty').hidden=true;
    resetPurchaseHistory();
    $('performance-position-table').hidden=true;
    $('performance-overview-depots').hidden=true;
    $('performance-benchmarks').hidden=true;
    renderPurchaseVolume(null);
    $('performance-buy-dialog').close();
    $('performance-entry-dialog').close();
    showReadoutIdentity(null);
    $('performance-stock-identity').replaceChildren();
    $('performance-value-text').textContent='—';
    $('performance-total-value').removeAttribute('title');
    $('performance-amount').textContent='—';
    $('performance-percent').textContent='';
  }

  function options(target,entries,active,label,onChange) {
    if (!target.childElementCount) {
      target.setAttribute('aria-label',label);
      target.append(...entries.map(([value,name])=>{
        const item=button(name,'metric-btn');
        item.dataset.option=value;
        item.addEventListener('click',()=>{
          if (item.getAttribute('aria-pressed')!=='true') onChange(value);
        });
        return item;
      }));
    }
    for (const item of target.children) item.setAttribute('aria-pressed',String(item.dataset.option===active));
  }

  function closestChartPoint(points, x) {
    let left = 0, right = points.length - 1;
    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      if (points[middle].x < x) left = middle + 1;
      else right = middle;
    }
    return left > 0 && x - points[left - 1].x <= points[left].x - x ? left - 1 : left;
  }

  function chartIndexAtPixel(instance, x) {
    return closestChartPoint(instance.data.datasets[0].data, instance.scales.x.getValueForPixel(x));
  }

  function pointerIndexInsidePlot(instance, {clientX,clientY}) {
    const rect = instance.canvas.getBoundingClientRect();
    const x = (clientX-rect.left)*instance.width/rect.width;
    const y = (clientY-rect.top)*instance.height/rect.height;
    const {left,right,top,bottom} = instance.chartArea;
    return x>=left && x<=right && y>=top && y<=bottom ? chartIndexAtPixel(instance,x) : null;
  }

  function showScrubDate(node, point, dateOnly=false) {
    node.dateTime = point.displayDate ?? point.date;
    node.textContent = dateOnly ? dateText(node.dateTime) : pointDate(point);
    node.title = point.displayDate ? 'Price as of · '+quoteDate(point) : '';
  }

  function showScrubMarker({chartArea, scales:{x}, data}, entry, hover=false) {
    const marker = $('performance-scrub-marker');
    marker.style.setProperty('--scrub-top',chartArea.top+'px');
    marker.style.setProperty('--scrub-height',chartArea.height+'px');
    marker.style.setProperty('--scrub-x',x.getPixelForValue(entry.x)+'px');
    marker.toggleAttribute('data-hover',hover);
    showScrubDate(marker.querySelector('time'),entry.point,hover);
    const fear = $('performance-scrub-fear');
    const date = entry.point.displayDate ?? entry.point.date;
    const score = data.datasets.find(dataset=>dataset.layer==='fear')?.scores.get(date);
    const extremeFear = score<extremeFearThreshold;
    marker.toggleAttribute('data-extreme-fear',extremeFear);
    fear.hidden = score===undefined || score>fearThreshold;
    fear.textContent = fear.hidden ? '' : moodTitles[extremeFear ? 'extreme fear' : 'fear']+' · '+Math.round(score);
    marker.hidden = false;
  }

  function updateHover(instance, index) {
    hoverIndex = index;
    const points = instance.data.datasets[0].data;
    if (index===null) {
      $('performance-scrub-marker').hidden = true;
      showPoint(pinned ?? points.at(-1).point,undefined,Boolean(pinned));
      return;
    }
    pinned = null;
    showScrubMarker(instance,points[index],true);
    showPoint(points[index].point,undefined,true);
  }

  function showScrubNumber(node, value, format) {
    node.textContent = Number.isFinite(value) ? format(value) : '—';
    node.dataset.sign = value > 0 ? 'positive' : value < 0 ? 'negative' : '';
  }

  function paintScrub() {
    scrubFrame = 0;
    if (!chart || !scrubPointers.size) return;
    const points = chart.data.datasets[0].data;
    const { chartArea, scales:{x:scale}, canvas } = chart;
    const rect = canvas.getBoundingClientRect();
    if (!points.length || !rect.width) return;
    const [primary,secondary] = scrubPointers.values();
    const pointerIndex = pointer => chartIndexAtPixel(chart,(pointer.x-rect.left)*chart.width/rect.width);
    const current = pointerIndex(primary);
    const desktopDrag = primary.anchor!==null;
    const other = primary.anchor ?? (secondary ? pointerIndex(secondary) : undefined);
    const marker = $('performance-scrub-marker');
    const selection = $('performance-scrub-range');
    const comparing = other !== undefined;
    let description = points[current].point;
    if (comparing) {
      const first = Math.min(current,other), last = Math.max(current,other);
      const start = points[first].point, end = points[last].point;
      const startValue = points[first].y, endValue = points[last].y;
      const change = model.comparePerformanceRange(scrubSeries, first, last, Boolean(selected));
      const intervalGain = !selected && graphMetric==='gain' ? endValue-startValue : change?.gain;
      const valueText = selected ? execution.format : money;
      const left = scale.getPixelForValue(points[first].x);
      const right = scale.getPixelForValue(points[last].x);
      selection.style.setProperty('--scrub-top',chartArea.top+'px');
      selection.style.setProperty('--scrub-height',chartArea.height+'px');
      selection.style.setProperty('--scrub-start-x',left+'px');
      selection.style.setProperty('--scrub-end-x',right+'px');
      selection.toggleAttribute('data-desktop-drag',desktopDrag);
      if (desktopDrag) {
        selection.style.setProperty('--scrub-plot-left',chartArea.left+'px');
        selection.style.setProperty('--scrub-plot-right',chartArea.right+'px');
      }
      showScrubDate($('performance-range-start-date'),start);
      showScrubDate($('performance-range-end-date'),end);
      $('performance-range-start-value').textContent = Number.isFinite(startValue) ? valueText(startValue) : '—';
      $('performance-range-end-value').textContent = Number.isFinite(endValue) ? valueText(endValue) : '—';
      showScrubNumber($('performance-range-percent'),change?.returnRate,percent.format);
      showScrubNumber($('performance-range-amount'),intervalGain,selected ? signedExecution.format : signedMoney);
      if (!desktopDrag) description = end;
    } else {
      showScrubMarker(chart,points[current]);
    }
    showPoint(description, description, true);
    marker.hidden = comparing;
    selection.hidden = !comparing;
  }

  function scheduleScrub() {
    if (!scrubFrame) scrubFrame = requestAnimationFrame(paintScrub);
  }

  function hideScrub() {
    if (scrubFrame) cancelAnimationFrame(scrubFrame);
    scrubFrame = 0;
    $('performance-scrub-marker').hidden = true;
    $('performance-scrub-range').hidden = true;
  }

  function clearScrub() {
    const captured = [...scrubPointers.keys()];
    scrubPointers.clear();
    deferredPaint = null;
    suppressScrubClick = false;
    hideScrub();
    const canvas = $('performance-chart');
    for (const id of captured) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function openBuyAt(event, instance) {
    const pointer=event.native ? event : Chart.helpers.getRelativePosition(event,instance);
    let marker, distance=Infinity;
    for (const hit of instance.getElementsAtEventForMode(event,'point',{intersect:true},false)) {
      if (hit.datasetIndex!==1) continue;
      const gap=(hit.element.x-pointer.x)**2+(hit.element.y-pointer.y)**2;
      if (gap<distance) {
        marker=hit;
        distance=gap;
      }
    }
    if (!marker) return false;
    const dots = instance.data.datasets[1].data;
    const buy = dots[marker.index];
    const sameDay = dots.filter(dot=>dot.trade.date===buy.trade.date).map(dot=>dot.trade);
    if (event.type==='pointerup') {
      // Let the browser dispatch any compatibility click while the canvas is still its target.
      const currentContext = context;
      requestAnimationFrame(()=>{
        if (context===currentContext && !section.hidden) openBuy(buy.trade,sameDay);
      });
    } else openBuy(buy.trade,sameDay);
    return true;
  }

  function purchasePeriodAt(instance,{x,y}) {
    if (!purchaseVolume) return null;
    const index=instance.data.datasets.findIndex(dataset=>dataset.layer==='purchases');
    if (index<0 || y<instance.chartArea.top || y>instance.chartArea.bottom+3) return null;
    const bars=instance.getDatasetMeta(index).data;
    let nearest, distance=Infinity;
    bars.forEach((bar,i)=>{
      if (bar.hidden) return;
      const gap=Math.abs(bar.x-x);
      if (y>=bar.y-4 && gap<=Math.max(6,bar.width/2) && gap<distance) {
        nearest=instance.data.datasets[index].data[i];
        distance=gap;
      }
    });
    return nearest ? purchaseVolume.groups.find(group=>group.start===nearest.start) ?? null : null;
  }

  function activateChartPurchase(event,instance) {
    if (selected && openBuyAt(event,instance)) {
      if (selectedPurchaseBand) selectPurchasePeriod(selectedPurchasePeriod);
      return true;
    }
    if (!purchaseVolume) return false;
    const pointer=event.native ? event : Chart.helpers.getRelativePosition(event,instance);
    const group=purchasePeriodAt(instance,pointer);
    const handled=Boolean(group || selectedPurchasePeriod || selectedPurchaseBand);
    if (handled) selectPurchasePeriod(group===selectedPurchasePeriod ? null : group);
    return handled;
  }

  function mountScrub(canvas) {
    canvas.addEventListener('pointerdown',event=>{
      if (!scrubPointers.size) suppressScrubClick = false;
      if (event.button !== 0 || !chart?.chartArea) return;
      const mouse = event.pointerType==='mouse' && !touchInput.matches;
      if (!mouse && event.pointerType!=='touch' && !touchChart()) return;
      const active = scrubPointers.values().next().value;
      if (active && (event.pointerType!=='touch' || active.anchor!==null)) return;
      const anchor = mouse ? pointerIndexInsidePlot(chart,event) : null;
      if (mouse && anchor===null) return;
      if (!mouse) event.preventDefault();
      pinned = null;
      scrubPointers.set(event.pointerId,{x:event.clientX,startX:event.clientX,startY:event.clientY,anchor});
      if (scrubPointers.size > 1) suppressScrubClick = true;
      if (hoverIndex!==null) {
        hoverIndex = null;
        chart.draw();
      }
      canvas.setPointerCapture(event.pointerId);
      scheduleScrub();
    });
    canvas.addEventListener('pointermove',event=>{
      const pointer = scrubPointers.get(event.pointerId);
      if (!pointer) return;
      pointer.x = event.clientX;
      if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) >= 4) suppressScrubClick = true;
      scheduleScrub();
    });
    function finishScrub(event) {
      const pointer = scrubPointers.get(event.pointerId);
      if (!pointer) return;
      scrubPointers.delete(event.pointerId);
      if (scrubPointers.size) { scheduleScrub(); return; }
      hideScrub();
      showPoint(chart?.data.datasets[0].data.at(-1)?.point);
      if (chart && event.type==='pointerup' && event.pointerType==='touch' && !suppressScrubClick) {
        // A touch release can be delivered without a following compatibility click.
        suppressScrubClick = activateChartPurchase(event,chart);
      }
      if (deferredPaint !== null) {
        const rebuild = deferredPaint;
        deferredPaint = null;
        paint(rebuild);
      }
      if (pointer.anchor!==null && event.type==='pointerup' && chart && !touchChart() && !section.hidden) {
        const index = pointerIndexInsidePlot(chart,event);
        if (index!==null) {
          updateHover(chart,index);
          chart.draw();
        }
      }
    }
    for (const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,finishScrub);
    canvas.addEventListener('click',event=>{
      if (suppressScrubClick) event.stopImmediatePropagation();
    },true);
  }

  function mount(root) {
    section=root;
    document.body.append($('performance-entry-dialog'));
    window.addEventListener('storage',event=>{
      if(!root.hidden && context && !privateProject(context.project) && event.key?.startsWith('purchase-history:'+context.project+':')) {
        positions=positions.map(item=>buildPosition(item.stock,item.market,context.project,context.depot));
        paint();
      }
    });
    mountBuyDialog();
    mountEntryDialog();
    $('performance-purchase-toggle').addEventListener('click',event=>{
      if(event.currentTarget.getAttribute('aria-expanded')==='true') resetPurchaseHistory();
      else showPurchaseHistory(true);
    });
    const legend=$('performance-purchase-volume-legend');
    legend.replaceChildren(...model.purchaseSentimentBands.map(({key,label})=>{
      const filter=button(null);
      filter.dataset.sentiment=key;
      filter.setAttribute('aria-pressed','false');
      filter.append(el('strong',null,label),' ',el('span'));
      return filter;
    }));
    legend.addEventListener('click',event=>{
      const band=event.target.closest('button[data-sentiment]')?.dataset.sentiment;
      if (!band || !purchaseVolume) return;
      selectedPurchaseBand=band===selectedPurchaseBand ? null : band;
      refreshPurchaseSelection();
    });
    $('performance-overview-depots').addEventListener('click',event=>{
      const control=event.target.closest('button[data-overview-depot]');
      if(control) context?.setDepotIncluded?.(control.dataset.overviewDepot,control.getAttribute('aria-pressed')!=='true');
    });
    $('performance-position-table').querySelector('thead').addEventListener('click',event=>{
      const key=event.target.closest('button[data-position-sort]')?.dataset.positionSort;
      if(!key) return;
      if(positionSort?.key!==key) positionSort={key,direction:'descending'};
      else if(positionSort.direction==='descending') positionSort={key,direction:'ascending'};
      else positionSort=null;
      paint();
    });
    $('performance-layers').addEventListener('click',event=>{
      const key=event.target.closest('button[data-layer]')?.dataset.layer;
      if(!key) return;
      if(enabledLayers.has(key)) enabledLayers.delete(key);
      else enabledLayers.add(key);
      paint(false);
    });
    const canvas=$('performance-chart');
    const clearPurchaseSelectionOutside=event=>{
      if ((selectedPurchasePeriod || selectedPurchaseBand) && event.target!==canvas &&
        !event.target.closest('#performance-purchase-volume-legend > button')) selectPurchasePeriod(null);
    };
    document.addEventListener('click',clearPurchaseSelectionOutside,true);
    document.addEventListener('pointerup',event=>{
      if (event.pointerType==='touch') clearPurchaseSelectionOutside(event);
    },true);
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape' && (selectedPurchasePeriod || selectedPurchaseBand)) selectPurchasePeriod(null);
    });
    const refreshChart = () => {
      if (mobileChart.matches) selectedPurchaseBand=null;
      if (!root.hidden && context) paint(false);
    };
    mobileChart.addEventListener('change',refreshChart);
    touchInput.addEventListener('change',refreshChart);
    mountScrub(canvas);
    root.querySelector('.performance-graph').addEventListener('contextmenu',event=>{
      if(touchChart() && !event.target.closest('button,a,input,select,textarea')) event.preventDefault();
    });
    canvas.addEventListener('pointerleave',()=>{
      if (scrubPointers.size) return;
      $('performance-scrub-marker').hidden = true;
      showPoint(pinned ?? chart?.data.datasets[0]?.data.at(-1)?.point, undefined, Boolean(pinned));
    });
    canvas.addEventListener('keydown',event=>{
      const points=chart?.data.datasets[0]?.data;
      if (purchaseVolume && (event.key==='Enter' || event.key===' ')) {
        const point=pinned ?? points?.[hoverIndex]?.point;
        const date=point?.displayDate ?? point?.date;
        const group=date ? purchaseVolume.groups.find(item=>date>=item.start && date<=item.end) : selectedPurchasePeriod;
        if (group) {
          event.preventDefault();
          selectPurchasePeriod(group===selectedPurchasePeriod ? null : group);
        }
        return;
      }
      if(!points?.length || !['ArrowLeft','ArrowRight','Home','End','Escape'].includes(event.key)) return;
      event.preventDefault();
      const last=points.length-1;
      const index=pinned ? points.findIndex(entry=>entry.point===pinned) : last;
      const next=event.key==='Home'?0: ['End','Escape'].includes(event.key)?last:
        Math.max(0,Math.min(last,index+(event.key==='ArrowLeft'?-1:1)));
      pinned=event.key==='Escape'?null:points[next].point;
      showPoint(pinned ?? points[last].point, undefined, Boolean(pinned));
    });
    $('performance-add-purchase').addEventListener('click',event=>{
      const item=positions.find(item=>item.stock.ticker===selected);
      if(item) openEntry(item,event.currentTarget);
    });
  }

  function renderOverviewDepotFilters(depots=[]) {
    const group=$('performance-overview-depots');
    group.hidden=depots.length===0;
    if(group.children.length!==depots.length || depots.some(({id},index)=>group.children[index].dataset.overviewDepot!==id)) {
      group.replaceChildren(...depots.map(({id})=>{
        const control=button(null);
        control.dataset.overviewDepot=id;
        control.setAttribute('aria-controls','performance-chart performance-position-table');
        return control;
      }));
    }
    depots.forEach(({name,included},index)=>{
      const control=group.children[index];
      if(control.textContent!==name)control.textContent=name;
      control.setAttribute('aria-pressed',String(included));
    });
  }

  async function update(next) {
    const change=!context || context.project!==next.project || context.depot!==next.depot;
    if (change) {
      clearScrub();
      selectedPurchasePeriod=null;
      selectedPurchaseBand=null;
      $('performance-entry-dialog').close();
      $('performance-buy-dialog').close();
      focusedBuy=null;
      availableBuys=[];
      selected='';
      resetPurchaseHistory();
    }
    if(change) purchaseHistories=null;
    context=next;
    renderOverviewDepotFilters(next.overviewDepots);
    loadBenchmarks(next.refreshes?.at(-1)?.retrieved_at);
    purchaseSyncFailed=false;
    const generation=++request;
    const sources=new Map();
    for(const {id,stocks} of next.depots ?? []) for(const stock of stocks) {
      if(!sources.has(stock.ticker)) sources.set(stock.ticker,[]);
      sources.get(stock.ticker).push({id,stock});
    }
    const fromScope=(stock,market,byDepot)=>next.readOnly
      ? buildOverviewPosition(stock,market,next,sources.get(stock.ticker) ?? [],byDepot)
      : buildPosition(stock,market,next.project,next.depot);
    positions=next.stocks.map(stock=>fromScope(stock,null));
    pending=true;
    paint();
    try {
      const [markets,sync,updates,demoMarkets]=await Promise.all([
        Promise.all(next.stocks.map(stock=>marketFor(stock,model,next.quoteEUR))),
        privateProject(next.project) ? (next.readOnly ? fetchOverviewHistories(next.project,next.depots)
          : loadPurchaseHistories(next.project,next.depot).catch(()=>({failed:true}))) : null,
        purchases.loadRatingUpdates(),
        next.project==='open' && next.demoPositions ? window.OpenProjectDemo.loadMarkets() : null
      ]);
      if(generation!==request) return;
      chartRatingUpdates=updates;
      if(sync?.histories) {
        for(const [ticker,local] of Object.entries(purchaseHistories ?? {})) {
          if(local.revision>(sync.histories[ticker]?.revision ?? 0)) sync.histories[ticker]=local;
        }
        purchaseHistories=sync.histories;
      }
      purchaseSyncFailed=Boolean(sync?.failed);
      const byTicker=new Map(next.stocks.map((stock,index)=>{
        const supplemental = demoMarkets?.get(stock.ticker);
        const source = markets[index] ?? (supplemental?.currency === stock.currency && supplemental?.priceCurrency === 'EUR'
          ? purchases.normalizeMarket(supplemental) : null);
        const market=model.withLatestQuote(source,stock,next.quoteEUR(stock),next.fxRate);
        return [stock.ticker,purchases.mergeMarketRatings(market,updates)];
      }));
      seedDemoPurchases(next,byTicker,sources);
      positions=next.stocks.map(stock=>fromScope(stock,byTicker.get(stock.ticker),sync?.byDepot));
    } finally {
      if(generation===request) { pending=false; paint(); }
    }
  }

  function showReadoutIdentity(stock) {
    const identity=$('performance-stock-identity');
    identity.hidden=!stock;
    $('performance-value-label').hidden=Boolean(stock);
    $('performance-total-value').hidden=Boolean(stock);
    if (!stock) return;
    const previous=identity.firstElementChild;
    const head=context.cardHead(stock,previous,true);
    if (!previous) identity.append(head);
  }

  function showPoint(point, portfolioPoint=point, inspecting=false) {
    const target=$('performance-amount');
    let readout=point;
    if (selected) {
      readout=inspecting && point ? selectedWindow.get(point.date) ?? {...point,perShare:true} : selectedReadout;
    }
    const gain=readout?.gain;
    target.textContent=money(gain);
    target.dataset.sign=gain<0 ? 'negative' : gain>0 ? 'positive' : '';
    if (!selected) {
      $('performance-value-text').textContent=money(portfolioPoint?.value);
      $('performance-total-value').title=portfolioPoint ? $('performance-value-label').textContent+' · '+quoteDate(portfolioPoint) : '';
    }
    const rate=readout?.returnRate;
    $('performance-percent').textContent=rate==null ? '' : growthPercent.format(rate);
    $('performance-percent').dataset.sign=rate<0 ? 'negative' : rate>0 ? 'positive' : '';
    target.title=readout ? (readout.perShare ? 'Per share · ' : '')+pointDate(readout) : '';
  }

  function renderPurchaseVolumeLegend(volume) {
    const legend=$('performance-purchase-volume-legend');
    for (const filter of legend.children) {
      const key=filter.dataset.sentiment;
      filter.setAttribute('aria-pressed',String(key===selectedPurchaseBand));
      filter.lastElementChild.textContent=volume?.classifiedTotal>0
        ? share.format(volume.breakdown[key]/volume.classifiedTotal) : volume ? '—' : '';
    }
    const coverage=$('performance-purchase-volume-coverage');
    coverage.hidden=!purchaseVolume || purchaseVolume.total-purchaseVolume.classifiedTotal<0.005;
    coverage.textContent=volume && volume.total-volume.classifiedTotal>=0.005
      ? 'Fear data covers '+share.format(volume.classifiedTotal/volume.total)+' of purchase volume.' : '';
  }

  function applyPurchaseBand(days,bars) {
    bars.forEach((bar,index)=>{
      const day=days[index];
      bar.hidden=Boolean(selectedPurchaseBand && (day.band!==selectedPurchaseBand ||
        (selectedPurchasePeriod && day.start!==selectedPurchasePeriod.start)));
    });
  }

  function refreshPurchaseSelection() {
    renderPurchaseVolumeLegend(selectedPurchasePeriod ?? purchaseVolume);
    const index=chart?.data.datasets.findIndex(dataset=>dataset.layer==='purchases') ?? -1;
    if (index<0) return;
    applyPurchaseBand(chart.data.datasets[index].data,chart.getDatasetMeta(index).data);
    chart.draw();
  }

  function selectPurchasePeriod(group) {
    selectedPurchasePeriod=group;
    selectedPurchaseBand=null;
    refreshPurchaseSelection();
  }

  function renderPurchaseVolume(volume,show=false) {
    const panel=$('performance-purchase-volume');
    panel.parentElement.toggleAttribute('data-incomplete-purchases',Boolean(volume && volume.total-volume.classifiedTotal>=0.005));
    purchaseVolume=show ? volume : null;
    selectedPurchasePeriod=purchaseVolume?.groups.find(group=>
      group.start===selectedPurchasePeriod?.start && group.end===selectedPurchasePeriod?.end) ?? null;
    panel.hidden=!purchaseVolume;
    if (!purchaseVolume) selectedPurchaseBand=null;
    refreshPurchaseSelection();
  }

  function sentimentScoreFor(items) {
    const history = new Map();
    const valid = score=>Number.isFinite(score) && score>=0 && score<=100;
    for (const {market} of items) {
      for (const {date,fear} of market?.rows ?? []) if (valid(fear) && !history.has(date)) history.set(date,fear);
    }
    return date=>{
      const score = chartRatingUpdates?.sentiment?.[date]?.[0];
      return valid(score) ? score : history.get(date);
    };
  }

  function extraLines(rows,current,portfolioTrades,chartPoints,scoreForDay,volume,max,now,priceHistory) {
    const controls=$('performance-layers');
    controls.hidden=!chartPoints.length;
    if(controls.hidden) return [];
    const dates=new Map(rows.filter(point=>!point.displayDate).map(point=>[point.date,point]));
    const series=[];
    for(const control of controls.querySelectorAll('button')) {
      const key=control.dataset.layer, layer=layers[key];
      const isBenchmark=Object.hasOwn(benchmarks,key);
      const purchaseLayer=key==='purchases';
      control.hidden=!current && !isBenchmark && !purchaseLayer && key!=='fear';
      if (control.hidden) continue;
      const ink=getComputedStyle(control).getPropertyValue('--layer-ink').trim();
      if (purchaseLayer) {
        control.disabled=!volume?.total;
        control.title=control.disabled ? 'No recorded purchases for this period.' : 'Daily recorded purchases in EUR';
        const active=!control.disabled && enabledLayers.has(key);
        control.setAttribute('aria-pressed',String(active));
        if (active) {
          const largest=volume.days.reduce((amount,day)=>Math.max(amount,day.total),0);
          const data=volume.days.map(day=>({...day,
            x:Date.parse(day.date),y:purchaseBarLimit*day.total/largest
          }));
          series.push({label:layer.label,layer:key,data,yAxisID:layer.axis,type:'bar',grouped:false,base:0,
            order:1,clip:0,maxBarThickness:6,minBarLength:2,backgroundColor:ink,hoverBackgroundColor:ink});
        }
        continue;
      }
      const fear=key==='fear' ? model.fearBars(chartPoints,scoreForDay,fearThreshold,max) : null;
      let data, benchmarkBasis;
      if (isBenchmark) {
        const benchmark=benchmarkSeries[key], mark=model.benchmarkIntradayQuote(benchmark,now);
        if (current) {
          benchmarkBasis='normalized to the same starting price';
          data=model.benchmarkLine(chartPoints,benchmark?.rows,mark);
        } else {
          benchmarkBasis='same recorded purchases in EUR';
          data=priceHistory ? [] : model.benchmarkPortfolioLine(chartPoints,portfolioTrades,benchmark?.rows,range,graphMetric,mark);
          if (data.length<2 && (priceHistory || context.readOnly)) {
            benchmarkBasis='normalized to the depot value in EUR on the first shared date, without later purchases';
            data=model.benchmarkOpeningValueLine(rows,benchmark?.rows,graphMetric,mark);
          }
        }
      } else {
        data=fear?.data ?? (current.market?.rows ?? []).filter(row=>dates.has(row.date)).map(row=>({
          x:xTime(dates.get(row.date)),y:row[key] ?? null,point:dates.get(row.date),detail:row
        }));
      }
      const available=fear ? fear.scores.size>0 || data.length>0 : isBenchmark ? data.length>=2 : data.some(row=>Number.isFinite(row.y));
      control.disabled=!available;
      const last=data.at(-1);
      const benchmarkAsOf=isBenchmark && available ? (last.observedAt ? intraday.format(last.observedAt) : dateText(last.quoteDate)) : '';
      control.title=available ? (isBenchmark ? layer.label+' · '+benchmarkBasis+
        ' · as of '+benchmarkAsOf : layer.label) : isBenchmark
        ? 'No comparable EUR prices for '+layer.label+' in this period.' : 'No '+layer.label+' data for this selection.';
      if (isBenchmark) control.setAttribute('aria-description',control.title);
      const active=available && enabledLayers.has(key);
      control.setAttribute('aria-pressed',String(active));
      if (!active) continue;
      const dataset={label:layer.label,layer:key,data,yAxisID:layer.axis ?? 'y'};
      if (fear) {
        const color=ink+'99';
        series.push({
          ...dataset,type:'bar',scores:fear.scores,base:0,order:1,clip:0,maxBarThickness:6,grouped:false,
          backgroundColor:color,hoverBackgroundColor:color
        });
      } else {
        series.push({
          ...dataset,borderColor:ink,borderWidth:1.15,borderDash:isBenchmark ? [5,3] : [],
          pointRadius:data.length===1 ? 2 : 0,pointHoverRadius:0,tension:0,spanGaps:false
        });
      }
    }
    return series;
  }

  function drawInsidePriceTicks({ctx, chartArea, scales:{y}}, size, ink, background) {
    ctx.save();
    ctx.font = size + 'px ' + Chart.defaults.font.family;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = ink;
    ctx.strokeStyle = background;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    const x = chartArea.left;
    for (const tick of y.ticks) {
      const labelY = y.getPixelForValue(tick.value) - 3;
      const label=axisAmount.format(Math.abs(tick.value)).toUpperCase();
      ctx.strokeText(label,x,labelY);
      ctx.fillText(label,x,labelY);
    }
    ctx.restore();
  }

  function draw(rows,history,current,portfolioClose,now,portfolioTrades,priceHistory) {
    chart?.destroy();
    chart=null;
    scrubSeries=[];
    pinned=hoverIndex=null;
    hideScrub();
    const canvas=$('performance-chart');
    const graphLabel=current ? 'Share Price' : graphMetric==='value' ? 'Depot Value' : priceHistory ? 'Price Change' : 'Return';
    canvas.hidden=rows.length===0 || !window.Chart;
    $('performance-chart-empty').hidden=rows.length>0 && Boolean(window.Chart);
    $('performance-sync-status').hidden=!purchaseSyncFailed;
    $('performance-chart-empty').textContent=context.overviewDepots?.length && context.depots.length===0 ? 'Select a depot to view its performance.'
      : pending ? 'Loading price history …'
      : !window.Chart ? 'Could not load the chart.'
      : priceHistory ? 'Comparable EUR prices for every holding are needed for this period.'
      : range==='1d' && (current?.quotes.length || portfolioClose) ? 'Two comparable price snapshots are needed for the 1D view.'
      : selected ? 'Price history is unavailable for this period.'
      : 'The depot chart needs recorded purchases and price history.';
    const closing=rows.at(-1);
    $('performance-value-label').textContent=priceHistory ? 'Value of current holdings' : 'Depot value';
    showReadoutIdentity(current?.stock);
    showPoint(closing, closing ?? portfolioClose);
    const marketRows=rows.filter(point=>!point.displayDate);
    const chartPoints=priceHistory ? rows : model.extendChartToToday(rows,range,now);
    const bounds=model.performanceBounds(range,now,chartPoints);
    const min=bounds?.min ?? xTime(chartPoints[0] ?? {});
    const max=bounds?.max ?? xTime(chartPoints.at(-1) ?? {});
    const scoreForDay=sentimentScoreFor(current ? [current] : positions);
    const volume=canvas.hidden ? null : model.purchaseVolumeByPeriod(history,min,max,range,scoreForDay);
    const overlays=extraLines(rows,current,portfolioTrades,chartPoints,scoreForDay,volume,max,now,priceHistory);
    const showPurchases=overlays.some(dataset=>dataset.layer==='purchases');
    canvas.setAttribute('aria-label',graphLabel+' in euros. Use the arrow keys to navigate by date.'+
      (showPurchases ? ' Press Enter to select a purchase period.' : ''));
    canvas.style.cursor='';
    if (canvas.hidden) { renderPurchaseVolume(null); return; }
    const colors=getComputedStyle(canvas);
    const theme=name=>colors.getPropertyValue(name).trim();
    const accent=theme('--performance-chart-ink');
    const foreground=theme('--text');
    const mobile=mobileChart.matches;
    const tickSize=mobile ? 10 : 12;
    const keys=Object.keys(purchases.ratings);
    const seriesKey=current ? 'value' : graphMetric;
    scrubSeries=chartPoints;
    const lines=chartPoints.map(point=>({x:xTime(point),y:point[seriesKey],point}));
    const carry=chartPoints.at(-1).displayDate ? lines.at(-1) : null;
    const purchaseDates=new Set(volume?.days.map(day=>day.date));
    const dots=current ? history.flatMap(trade=>{
      if (!purchaseDates.has(trade.date)) return [];
      const y=trade.chartPrice>0 ? trade.chartPrice
        : (marketRows.find(point=>point.date>=trade.date) ?? marketRows.at(-1))?.value;
      return Number.isFinite(y) ? [{x:Date.parse(trade.date),y,trade}] : [];
    }) : [];
    const maxAmount=dots.reduce((max,{trade})=>Math.max(max,trade.amount),0);
    const annualRange=['1y','3y','5y','max'].includes(range);
    const yearTicks=[];
    if(annualRange) {
      const min=lines[0].x,max=lines.at(-1).x;
      for(let year=new Date(min).getUTCFullYear();year<=new Date(max).getUTCFullYear();year++){
        const value=Date.UTC(year,0,1);
        if(value>=min&&value<=max)yearTicks.push({value});
      }
    }
    const dateStyle=range!=='1d' && rows.length>75 ? months : compact;
    const yearLabel=value=>mobile ? '’'+shortYears.format(value) : months.format(value);
    const purchaseColor=ctx=>purchases.ratings[keys.includes(ctx.raw?.trade.key)?ctx.raw.trade.key:'missing'].color;
    chart=new Chart(canvas,{type:'line',data:{datasets:[
      {label:graphLabel,data:lines,borderColor:accent,borderWidth:2,
        backgroundColor:ctx=>{
          if(!ctx.chart.chartArea) return 'transparent';
          const {top,bottom}=ctx.chart.chartArea;
          const gradient=ctx.chart.ctx.createLinearGradient(0,top,0,bottom);
          gradient.addColorStop(0,accent+'32');
          gradient.addColorStop(1,accent+'02');
          return gradient;
        },
        fill:'origin',pointRadius:lines.length===1 ? 3 : 0,pointHoverRadius:0,pointHitRadius:14},
      {type:'scatter',label:'Purchases',data:dots,pointRadius:ctx=>3+3.5*Math.sqrt((ctx.raw?.trade.amount||0)/(maxAmount||1)),
        pointHoverRadius:6.5,pointHitRadius:8,pointBackgroundColor:purchaseColor,pointHoverBackgroundColor:purchaseColor,
        pointBorderWidth:0,pointHoverBorderWidth:0,order:-1},
      ...overlays
    ]},plugins:[{
      id:'performance-guides',
      afterDatasetUpdate(instance,{index,meta}) {
        const {data,layer}=instance.data.datasets[index];
        if (layer!=='purchases' && layer!=='fear') return;
        const {chartArea:{left,right},scales:{x}}=instance;
        const dayWidth=(right-left)*dayMs/(x.max-x.min);
        const width=Math.max(layer==='purchases'?1.25:0.5,Math.min(6,dayWidth*0.4));
        for (const bar of meta.data) {
          // Keep the bar centered on its date and compensate for clipping at the plot edges.
          const edgeDistance=Math.min(bar.x-left,right-bar.x);
          bar.width=width+Math.max(0,width-2*edgeDistance);
        }
        if (layer==='purchases') applyPurchaseBand(data,meta.data);
      },
      afterEvent(instance,args) {
        const {event,inChartArea}=args;
        if(touchChart() || scrubPointers.size || event.native?.pointerType==='touch' || !['mousemove','mouseout'].includes(event.type)) return;
        const next=inChartArea && event.type==='mousemove' ? chartIndexAtPixel(instance,event.x) : null;
        if(next!==hoverIndex) {
          updateHover(instance,next);
          args.changed=true;
        }
        canvas.style.cursor=next!==null && purchasePeriodAt(instance,event) ? 'pointer' : '';
      },
      afterDatasetsDraw(instance) {
        drawInsidePriceTicks(instance,tickSize,foreground,theme('--surface'));
        const point=instance.getDatasetMeta(0).data[hoverIndex];
        if(!point || point.skip) return;
        const {ctx}=instance;
        ctx.save();
        ctx.beginPath();
        ctx.arc(point.x,point.y,2.5,0,Math.PI*2);
        ctx.fillStyle='#fff';
        ctx.fill();
        ctx.restore();
      }
    }],options:{
      responsive:true,maintainAspectRatio:false,animation:false,parsing:false,
      events:touchChart() ? ['click'] : ['mousemove','mouseout','click'],
      layout:{autoPadding:false,padding:{top:tickSize+6}},
      interaction:{mode:'nearest',axis:'x',intersect:false},
      onClick(event,_items,instance){
        activateChartPurchase(event,instance);
      },
      scales:{
        x:{type:'linear',offset:false,min:bounds?.min ?? (lines.length>1 ? lines[0].x : undefined),max:bounds?.max ?? (lines.length>1 ? lines.at(-1).x : undefined),
          afterBuildTicks(scale) {
            if(yearTicks.length) scale.ticks=yearTicks;
            else if(bounds) {
              const offsets=range==='1d' ? [0,1] : [0,2/7,4/7,1];
              scale.ticks=offsets.map(fraction=>({value:Math.round(bounds.min+fraction*(bounds.max-bounds.min))}));
            } else if(lines.length<=2) scale.ticks=lines.map(point=>({value:point.x}));
            else if(carry) scale.ticks.splice(-1,1,{value:carry.x});
          },
          afterFit(scale) {
            // Inside-aligned labels can use the full plot width.
            scale.paddingLeft=scale.paddingRight=0;
          },
          ticks:{maxTicksLimit:Math.max(7,yearTicks.length),autoSkip:mobile || !yearTicks.length,align:'inner',font:{size:tickSize},
            ...(mobile ? {maxRotation:0} : {}),color:foreground,
            callback:value=>yearTicks.length ? yearLabel(value) : carry?.x===value && range!=='1d' ? compact.format(value) : dateStyle.format(value)},grid:{display:false}},
        y:{border:{display:false},ticks:{display:false,maxTicksLimit:6},grid:{drawTicks:false,color:theme('--line-soft')}},
        reference:{axis:'y',display:false,beginAtZero:true},
        fear:{axis:'y',display:false,min:0,max:fearThreshold*2}
      },
      plugins:{legend:{display:false},tooltip:{enabled:false}}
    }});
    renderPurchaseVolume(volume,showPurchases);
  }

  function positionHoldings(item) {
    const storedShares=context.readOnly ? item.overviewStoredShares : context.currentShares(item.stock);
    const fromTrades=storedShares===null && item.trades.length>0 && Boolean(item.market || !pending);
    return {shares:fromTrades ? item.recordedShares : storedShares,storedShares,fromTrades};
  }

  function isConfirmedEmpty(item,shares) {
    return shares===0 || shares===null && !pending && !purchaseSyncFailed && !item.damaged && !item.trades.length;
  }

  function currentHoldingQuotes(item) {
    const {shares}=positionHoldings(item);
    return {shares:isConfirmedEmpty(item,shares) ? 0 : shares,quotes:item.quotes};
  }

  function positionMetrics(item,through,now,depotPriceOnly) {
    const returns=context.marketReturns(item.stock);
    const useLedger=Boolean(item.ledger && !depotPriceOnly);
    const valuationRows=useLedger ? item.ledger : item.quotes;
    const aligned=positionRange!=='1d' && through && valuationRows.at(-1)?.date>through ? valuationRows.filter(row=>row.date<=through) : valuationRows;
    const latest=aligned.at(-1);
    const refreshed=positionRange==='1d' ? model.refreshWindow(context.refreshes,[item],context.fxRate,now,!useLedger) : [];
    const quoteTime=positionRange==='1d' && !useLedger ? undefined : now;
    const rows=refreshed.length ? refreshed
      : positionRange==='1d' && model.hasEURListing([item],now) && !item.market?.priceHistoryArchive ? []
      : model.performanceWindow(aligned,positionRange,!useLedger,quoteTime);
    const point=rows.at(-1);
    const fallback=['1d','1w'].includes(positionRange) || point || returns?.source_status!=='live' || returns.currency!=='EUR'
      ? null : returns.periods?.[positionRange==='max' ? 'all' : positionRange];
    const fallbackYears=fallback?.annualized ? (Date.parse(fallback.end)-Date.parse(fallback.start))/86400000/365.2425 : 1;
    const eurReturn=Number.isFinite(fallback?.value) && fallbackYears>0 ? (1+fallback.value/100)**fallbackYears-1 : null;
    const growth=point?.returnRate ?? eurReturn;
    const {shares,storedShares,fromTrades}=positionHoldings(item);
    const liveEuro=context.quoteEUR(item.stock)?.value;
    const positionValue=storedShares!==null ? storedShares*(liveEuro ?? item.quotes.at(-1)?.value ?? NaN)
      : item.ledger ? latest?.value : Number.isFinite(shares) ? shares*(latest?.value ?? liveEuro ?? NaN) : null;
    const profits=useLedger ? point?.gain : Number.isFinite(shares) && Number.isFinite(point?.gain) ? shares*point.gain : null;
    const annualPeriod=['1y','3y','5y','max'].includes(positionRange) ? positionRange : '1y';
    const annualRows=useLedger ? [] : annualPeriod===positionRange ? rows : model.performanceWindow(aligned,annualPeriod,true,now);
    const cagr=useLedger ? (latest!==item.ledger.at(-1) ? model.purchaseCagr(item.trades,latest) : item.cagr)
      : model.priceCagr(annualRows[0],annualRows.at(-1));
    const changeStart=rows[0]?.date ?? fallback?.start;
    const changeEnd=point?.date ?? fallback?.end;
    const allocationBasis=isConfirmedEmpty(item,shares) ? 0 : positionValue ?? NaN;
    const recordedPurchases=item.trades.filter(trade=>trade.type!=='transfer');
    const purchaseCount=recordedPurchases.length;
    const perfect=recordedPurchases.filter(trade=>trade.key==='perfect').length;
    const strikeRate=!pending && purchaseCount ? perfect/purchaseCount : null;
    return {item,name:item.stock.name,useLedger,growth,shares,fromTrades,positionValue,allocationBasis,profits,cagr,latest,
      purchaseCount,perfect,strikeRate,
      annualStart:annualRows[0]?.date,annualEnd:annualRows.at(-1)?.date,changeStart,changeEnd};
  }

  function positionTableRow(row,{item,useLedger,growth,shares,fromTrades,positionValue,allocation,profits,cagr,latest,
    purchaseCount,perfect,strikeRate,annualStart,annualEnd,changeStart,changeEnd}) {
    const {ticker,name}=item.stock;
    const dates=(start,end)=>start && end ? ' · '+dateText(start)+' – '+dateText(end) : '';
    const priceDates=dates(changeStart,changeEnd);
    const archiveBasis=positionRange==='max' && item.market?.priceHistoryArchive ? ' · '+item.market.basis : '';
    const values=[
      [money(positionValue), latest ? 'EUR price as of · '+dateText(latest.date) : 'Market value in EUR'],
      [growth==null ? '—' : percent.format(growth), (useLedger?'Return on recorded purchases':'Change in share price in EUR')+priceDates+archiveBasis, growth],
      [signedMoney(profits), (useLedger?'Gain on recorded purchases':'Price change in EUR at current share count')+priceDates, profits],
      [cagr==null ? '—' : percent.format(cagr), useLedger?'Annualized money-weighted return (XIRR) from recorded purchases.':'Annualized price return in EUR'+dates(annualStart,annualEnd)],
      [strikeRate===null ? '—' : share.format(strikeRate), pending ? 'Loading purchase ratings' : purchaseCount
        ? perfect+' of '+purchaseCount+' recorded purchases rated Perfect' : 'No purchases recorded'],
      [Number.isFinite(shares) ? quantity.format(shares) : '—', fromTrades ? 'Split-adjusted share count from recorded purchases.' : 'Share count from Outlook.'],
      [allocation===null ? '—' : growthPercent.format(allocation), 'Share of the total current EUR market value of these positions.']
    ];
    if (!row) {
      row=el('tr');
      row.dataset.ticker=ticker;
      const identity=el('th');
      identity.scope='row';
      identity.append(button(null,'performance-position-trigger'));
      row.append(identity,...values.map(()=>el('td')),el('td','performance-position-action-cell'));
      row.addEventListener('click',event=>{
        if(event.target.closest('.performance-position-action-cell')) return;
        const rowTop=mobileChart.matches ? row.getBoundingClientRect().top : null;
        selected=selected===ticker ? '' : ticker;
        selectedPurchasePeriod=null;
        selectedPurchaseBand=null;
        resetPurchaseHistory();
        paint(false);
        if(rowTop!==null) {
          const shift=row.getBoundingClientRect().top-rowTop;
          if(Math.abs(shift)>1) window.scrollBy({top:shift,behavior:'instant'});
        }
      });
    }
    const focusButton=row.cells[0].firstElementChild;
    const previousHead=focusButton.firstElementChild;
    const head=context.cardHead(item.stock,previousHead);
    if(!previousHead) focusButton.append(head);
    focusButton.setAttribute('aria-label',name+' in the performance chart');
    values.forEach(([value,title,signed],index)=>{
      const cell=row.cells[index+1];
      if(cell.textContent!==value) cell.textContent=value;
      cell.title=title;
      if(signed<0 || signed>0) cell.dataset.sign=signed<0 ? 'negative' : 'positive';
      else delete cell.dataset.sign;
    });
    const actions=row.lastElementChild;
    actions.hidden=Boolean(context.readOnly);
    if(!actions.hidden && !actions.firstElementChild) {
      const add=button('+','performance-position-add position-card-add');
      add.title='Add Shares';
      add.setAttribute('aria-label','Add Shares · '+name);
      add.setAttribute('aria-haspopup','dialog');
      add.setAttribute('aria-controls','performance-entry-dialog');
      add.addEventListener('click',()=>context.addShares(item.stock,add));
      actions.append(add);
    }
    return row;
  }

  function renderPositions(body,rows) {
    $('performance-position-table').hidden=!rows.length;
    $('performance-position-actions').hidden=Boolean(context.readOnly);
    for (const control of $('performance-position-table').querySelectorAll('thead button[data-position-sort]')) {
      const heading=control.closest('th');
      if (control.dataset.positionSort===positionSort?.key) heading.setAttribute('aria-sort',positionSort.direction);
      else heading.removeAttribute('aria-sort');
    }
    const previous=new Map(Array.from(body.rows,row=>[row.dataset.ticker,row]));
    const tickers=new Set(rows.map(({item})=>item.stock.ticker));
    for(const [ticker,row] of previous) if(!tickers.has(ticker)) row.remove();
    const totalValue=rows.reduce((sum,row)=>sum+row.allocationBasis,0);
    const canAllocate=Number.isFinite(totalValue) && totalValue>0;
    const metrics=rows.map(row=>({...row,allocation:canAllocate ? row.allocationBasis/totalValue : null}));
    const sorted=model.sortPositions(metrics,positionSort?.key ?? 'positionValue',positionSort?.direction);
    context.orderPositions(body,sorted.map(row=>positionTableRow(previous.get(row.item.stock.ticker),row)));
  }

  function openEntry(item,trigger) {
    if(!context || context.readOnly) return;
    entry={item,trigger,project:context.project,depot:context.depot,mode:'single',draft:null};
    const form=$('performance-entry-form');
    form.reset();
    $('performance-entry-title').textContent=item.stock.name+' · Add Shares';
    const holding=context.holding(item.stock);
    $('performance-holding-shares').value=holding.shares ?? '';
    $('performance-holding-allocation').value=holding.allocation ?? '';
    $('performance-holding-allocation').parentElement.hidden=!holding.showAllocation;
    $('performance-holding-included').checked=holding.included;
    $('performance-entry-history').hidden=!privateProject(context.project) || !(context.currentShares(item.stock)>0);
    $('performance-entry-convert').hidden=$('performance-entry-history').hidden || pending || purchaseSyncFailed ||
      !item.trades.some(trade=>trade.type==='transfer');
    setEntryMode(trigger.classList.contains('position-card-add')?'holding':'single');
    $('performance-entry-dialog').showModal();
  }

  async function openPurchase(next,ticker,trigger) {
    if(next.readOnly) return;
    if(!section.hidden && (next.project!=='open' || !pending) && context?.project===next.project && context.depot===next.depot) {
      const current=positions.find(position=>position.stock.ticker===ticker);
      if(current){openEntry(current,trigger);return;}
    }
    await update(next);
    if(context!==next || !trigger.getClientRects().length) return;
    const item=positions.find(position=>position.stock.ticker===ticker);
    if(item)openEntry(item,trigger);
  }

  function setEntryMode(mode) {
    if(!entry||entry.saving)return;
    entry.mode=mode;
    for(const [key,button] of [['single','one'],['bulk','many'],['holding','holding-mode'],['history','history'],['convert','convert']]){
      $('performance-entry-'+button).setAttribute('aria-pressed',String(mode===key));
    }
    const historical=mode==='history', converting=mode==='convert';
    $('performance-entry-single').hidden=mode!=='single';
    $('performance-entry-bulk').hidden=mode!=='bulk' && !historical && !converting;
    $('performance-entry-holding').hidden=mode!=='holding';
    $('performance-entry-history-help').hidden=!historical;
    $('performance-entry-convert-help').hidden=!converting;
    $('performance-entry-text').placeholder=historical ? 'date;shares;price;value;type'
      : converting ? 'date;shares;price;value' : '2026-01-12: 10 shares at €123.45';
    if(converting) {
      const from=entry.item.market?.from;
      const transfers=entry.item.trades.filter(trade=>trade.type==='transfer').map(trade=>[
        from && trade.date<from ? from : trade.date,purchaseDecimal.format(trade.shares),
        trade.amount===null ? '' : purchaseDecimal.format(trade.amount/trade.shares),
        trade.amount===null ? '' : purchaseDecimal.format(trade.amount)
      ].join(';'));
      $('performance-entry-text').value=['date;shares;price;value',...transfers].join('\n');
    }
    $('performance-entry-split').parentElement.hidden=historical || converting || mode==='holding' || !entry.item.market?.splits?.length;
    for (const field of $('performance-entry-form').querySelectorAll('[data-form-hint]')) window.ResearchStudioAppearance.setFieldError(field);
    clearEntryPreview();
  }

  function clearEntryPreview() {
    if(!entry || entry.saving) return;
    entry.draft=null;
    $('performance-entry-preview').replaceChildren();
    $('performance-entry-error').hidden=true;
    const save=$('performance-entry-save');
    save.disabled=false;
    save.textContent=['history','bulk','convert'].includes(entry.mode) ? 'Preview' : 'Save';
  }

  function asExecution(trade) {
    if(!$('performance-entry-split').checked) return trade;
    const factor=(entry.item.market?.splits ?? []).reduce((product,split)=>
      split.date>trade.date ? product*split.factor : product,1);
    return {...trade,price:trade.price*factor,shares:trade.shares/factor};
  }

  function excludeImported(trades,saved) {
    const key=trade=>[trade.date,Math.round(trade.shares*1e8),trade.amount===null ? '' : Math.round(trade.amount*100),trade.type ?? 'purchase'].join(':');
    const seen=new Map();
    for(const trade of purchases.parseTrades(saved)) seen.set(key(trade),(seen.get(key(trade))??0)+1);
    return trades.filter(trade=>{
      const id=key(trade), count=seen.get(id)??0;
      if(count) seen.set(id,count-1);
      return !count;
    });
  }

  function readEntryRows() {
    const {setFieldError}=window.ResearchStudioAppearance;
    if(entry.mode==='bulk' || entry.mode==='history' || entry.mode==='convert') {
      const field=$('performance-entry-text');
      try {
        const rows=purchases.parseImportRows(field.value);
        if(rows.length>1500) throw new Error('You can import up to 1,500 purchases at a time.');
        if(entry.mode!=='history' && rows.some(trade=>trade.type==='transfer')) throw new Error(entry.mode==='bulk'
          ? 'Use Import history to record transfers.' : 'Enter purchases in this mode.');
        setFieldError(field);
        return rows;
      } catch(error) {
        setFieldError(field,error.message || 'Check the purchase list.');
        return null;
      }
    }
    const dateField=$('performance-entry-date'), sharesField=$('performance-entry-shares'), priceField=$('performance-entry-price');
    const dateText=dateField.value.trim();
    const date=purchases.parseDate(dateText), shares=sharesField.valueAsNumber, price=priceField.valueAsNumber;
    const amount=shares*price;
    const dateError=date ? '' : dateText ? 'Invalid date' : 'Enter a date';
    const sharesError=shares>0 ? '' : sharesField.value ? 'Enter shares > 0' : 'Enter shares';
    let priceError='';
    if(!(price>0)) priceError=priceField.value ? 'Enter a price > 0' : 'Enter a price';
    else if(shares>0 && !Number.isFinite(amount)) priceError='Amount too large';
    else if(shares>0 && amount===0) priceError='Amount too small';
    setFieldError(dateField,dateError);
    setFieldError(sharesField,sharesError);
    setFieldError(priceField,priceError);
    return dateError || sharesError || priceError ? null : [{date,shares,price,amount}];
  }

  function previewEntry(rows,matched,saved) {
    entry.draft={saved};
    const converting=entry.mode==='convert', historical=entry.mode==='history' || converting;
    const root=$('performance-entry-preview');
    const skipped=rows.length-matched.length;
    const label=historical ? ['history entry','history entries'] : ['purchase','purchases'];
    const summary=converting ? matched.length+(matched.length===1 ? ' modeled purchase' : ' modeled purchases')
      : matched.length+' new '+label[matched.length===1 ? 0 : 1]+(skipped ? ' · '+skipped+' already recorded' : '');
    const listing=el('ul');
    for(const trade of rows) listing.append(el('li',null,
      [historical ? (trade.type==='transfer' ? 'Transfer' : 'Purchase') : null, dateText(trade.date),(historical ? lotQuantity : quantity).format(trade.shares)+' shares',
        trade.amount===null ? 'Cost unavailable' : execution.format(trade.amount)+' total · '+(historical ? costPerShare.format(purchases.unitCost(trade)) : execution.format(trade.price))+' per share'].filter(Boolean).join(' · ')
    ));
    root.replaceChildren(el('strong',null,summary),listing);
    $('performance-entry-save').textContent=converting ? 'Save modeled purchases' : historical ? 'Save history only' : 'Import Purchases';
    $('performance-entry-save').disabled=!matched.length;
  }

  function readHolding() {
    const {setFieldError}=window.ResearchStudioAppearance;
    const shares=$('performance-holding-shares'), allocation=$('performance-holding-allocation');
    const hasAllocation=!allocation.parentElement.hidden;
    const sharesError=!shares.validity.valid, allocationError=hasAllocation&&!allocation.validity.valid;
    setFieldError(shares,sharesError?'Enter a valid share count':'');
    setFieldError(allocation,allocationError?'Enter an allocation from 0 to 100':'');
    if(sharesError||allocationError)return null;
    return {shares:shares.valueAsNumber,allocation:hasAllocation?allocation.valueAsNumber:null,included:$('performance-holding-included').checked};
  }

  function mountEntryDialog() {
    const dialog=$('performance-entry-dialog');
    const form=$('performance-entry-form');
    const save=$('performance-entry-save');
    $('performance-entry-one').addEventListener('click',()=>{
      setEntryMode('single');
    });
    $('performance-entry-many').addEventListener('click',()=>{
      setEntryMode('bulk');
    });
    $('performance-entry-history').addEventListener('click',()=>setEntryMode('history'));
    $('performance-entry-convert').addEventListener('click',()=>setEntryMode('convert'));
    $('performance-entry-holding-mode').addEventListener('click',()=>setEntryMode('holding'));
    form.addEventListener('input',clearEntryPreview);
    dialog.addEventListener('close',()=>{
      const previous=entry;
      entry=null;
      save.disabled=false;
      if(previous?.trigger.isConnected) previous.trigger.focus({preventScroll:true});
      else if(previous && context?.project===previous.project && context.depot===previous.depot) {
        const ticker=CSS.escape(previous.item.stock.ticker);
        const selector=previous.trigger.dataset.catalogTicker
          ? '[data-catalog-ticker="'+ticker+'"]'
          : `:is([data-ticker="${ticker}"], [data-future-ticker="${ticker}"]) .position-card-add`;
        const target=[...document.querySelectorAll(selector)].find(element=>element.getClientRects().length);
        (target ?? $('future-catalog-search'))?.focus({preventScroll:true});
      }
    });
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(save.disabled || !entry || entry.saving || context?.readOnly || entry.project!==context?.project || entry.depot!==context?.depot) return;
      const editing=entry, {project,depot}=editing, ticker=editing.item.stock.ticker;
      try {
        $('performance-entry-error').hidden=true;
        if(editing.mode==='holding'){
          const holding=readHolding();
          if(!holding)return;
          editing.saving=true;
          save.disabled=true;
          await context.saveHolding(editing.item.stock,holding);
          if(entry===editing)dialog.close();
          return;
        }
        const rows=readEntryRows();
        if(!rows) return;
        if(privateProject(project) && (pending || purchaseSyncFailed || !purchaseHistories)) throw new Error('Wait for purchase history to load.');
        const saved=(privateProject(project) ? purchaseHistories[ticker] : localHistory(project,ticker,depot))?.buys ?? '';
        const converting=editing.mode==='convert';
        let transferPurchases;
        if(converting) {
          const transfers=purchases.parseTrades(saved).filter(trade=>trade.type==='transfer');
          if(!transfers.length || transfers.length!==rows.length || transfers.some((trade,index)=>trade.shares!==rows[index].shares)) {
            throw new Error('Enter one purchase in the same order and with the same share count as each transfer.');
          }
          if(transfers.some((trade,index)=>trade.amount!==null && Math.round(trade.amount*100)!==Math.round(rows[index].amount*100))) {
            throw new Error('Keep each documented transfer cost.');
          }
          const firstQuote=editing.item.market?.from;
          if(!firstQuote || rows.some(row=>row.date<firstQuote)) throw new Error('Use dates within the available EUR price history.');
          transferPurchases=transfers.map((trade,index)=>({id:trade.id,date:rows[index].date,amount:rows[index].amount}));
          if(!editing.draft || editing.draft.saved!==saved) {
            previewEntry(rows,rows,saved);
            return;
          }
        }
        const historical=editing.mode==='history';
        const importing=historical || editing.mode==='bulk';
        const incoming=converting ? [] : historical ? rows.map(trade=>({...trade,historical:true})) : rows.map(asExecution);
        const additions=importing ? excludeImported(incoming,saved) : incoming;
        if(importing && (!editing.draft || editing.draft.saved!==saved)) {
          previewEntry(rows,additions,saved);
          return;
        }
        if(!converting && !additions.length) return;
        editing.saving=true;
        save.disabled=true;
        if(historical || converting) await window.ProjectWorkspaces.flush();
        const workspace=privateProject(project) && !historical && !converting ? await window.ProjectWorkspaces.purchaseState(project) : null;
        const updated=await saveHistory(project,depot,ticker,current=>{
          if(converting) {
            if(current.buys!==saved) throw new Error('The purchase history has changed. Reopen the form and preview again.');
            return {...current,transferPurchases};
          }
          const toAdd=importing ? excludeImported(incoming,current.buys) : additions;
          if(!toAdd.length) return null;
          const buys=appendPurchases(current.buys,toAdd);
          purchases.parseTrades(buys);
          return {...current,buys,...(historical ? {historyOnly:true} : {})};
        },workspace);
        if(context?.project!==project || context?.depot!==depot) return;
        if(workspace && updated.state) {
          if(!workspace.accept(updated.state)) throw new Error('The depot has changed. Please reload.');
          context.applyPurchase(ticker,updated.state.settings);
        } else if(!historical && !converting && !workspace) {
          context.applyPurchase(ticker,null,additions.reduce((sum,trade)=>sum+trade.shares,0),
            purchases.parseTrades(saved).reduce((sum,trade)=>sum+trade.shares,0));
        }
        if(privateProject(project) && purchaseHistories)
          purchaseHistories[ticker]={buys:updated.buys,ratings:updated.ratings,revision:updated.revision,transferOrigins:updated.transferOrigins};
        positions=positions.map(item=>item.stock.ticker===ticker
          ? buildPosition(item.stock,item.market,context.project,context.depot) : item);
        paint();
        if(entry===editing) dialog.close();
      } catch(error) {
        if(entry!==editing) return;
        $('performance-entry-error').textContent=error.message || (editing.mode==='holding'?'Could not save the position.':'Could not save purchases.');
        $('performance-entry-error').hidden=false;
      } finally {
        editing.saving=false;
        if(entry===editing) save.disabled=false;
      }
    });
  }

  function adjustedBuy(trade) {
    if(trade.historical) return {price:purchases.unitCost(trade),shares:trade.shares};
    const price=trade.chartPrice>0 ? trade.chartPrice : trade.price;
    return {price,shares:trade.shares*(trade.price/price)};
  }

  function showBuy(trade) {
    focusedBuy=trade;
    const {shares,price}=adjustedBuy(trade);
    $('performance-buy-title').textContent=trade.stockName;
    $('performance-buy-figures').replaceChildren(
      el('span',null,dateText(trade.date)),
      el('span',null,quantity.format(shares)+' shares'),
      el('span',null,execution.format(trade.amount))
    );
    const day=trade.day;
    const compare=(actual,reference,format,missingActual='—')=>{
      const actualText=actual>0 ? format(actual) : missingActual;
      const referenceText=reference>0 ? format(reference) : '—';
      const values=actualText+' VS. '+referenceText;
      if(!(actual>0 && reference>0)) return [values,''];
      const gap=actual/reference-1;
      const direction=Math.abs(gap)<0.00005 ? 'At reference value' : percent.format(Math.abs(gap)).replace(/^\+/,'')+' '+(gap<0?'below':'above');
      return [values,direction];
    };
    const nonpositiveEarnings=Number.isFinite(day?.eps) && day.eps<=0;
    const [peValues,peDifference]=compare(trade.pe,day?.reference,multiple,nonpositiveEarnings?'N/M':'—');
    const details=[
      ['Purchase P/E VS. Historic P/E',peValues,nonpositiveEarnings?'Nonpositive earnings':peDifference],
      ['Purchase Price VS. Fair Value',...compare(price,day?.fair,execution.format)],
      ['Fear & Greed',sentiment(day),'']
    ];
    $('performance-buy-context').replaceChildren(...details.map(([label,value,difference])=>{
      const row=el('div');
      row.append(el('dt',null,label),el('dd',null,value));
      if(difference) row.lastElementChild.append(el('small',null,difference));
      if(day?.date && day.date!==trade.date) row.title='Last available trading session · '+dateText(day.date);
      return row;
    }));
    const rating=$('performance-buy-rating');
    rating.className='performance-rating '+trade.key;
    rating.textContent=purchases.ratings[trade.key].label;
    rating.title=trade.key!=='missing' ? '' : nonpositiveEarnings
      ? 'A P/E comparison requires positive earnings.'
      : 'A reliable historical P/E benchmark is unavailable for this purchase date.';
    const comment=$('performance-buy-comment');
    $('performance-buy-manual').hidden=!trade.manual;
    comment.textContent=trade.manual?.comment ?? '';
    comment.hidden=!comment.textContent;
    $('performance-buy-rank').value=purchases.ratedKeys.includes(trade.key) ? trade.key : '';
    $('performance-buy-note').value=trade.manual?.comment ?? '';
    $('performance-buy-reset').hidden=!trade.manual;
    $('performance-buy-error').hidden=true;
    $('performance-buy-form').hidden=true;
    const edit=$('performance-buy-edit');
    edit.hidden=context.readOnly===true;
    edit.setAttribute('aria-expanded','false');
  }

  function openBuy(trade,group=[trade]) {
    availableBuys=group;
    $('performance-buy-picker').hidden=group.length<2;
    const picker=$('performance-buy-select');
    picker.replaceChildren(...group.map((buy,index)=>new Option(
      dateText(buy.date)+' · '+quantity.format(adjustedBuy(buy).shares)+' shares · '+execution.format(buy.amount),index
    )));
    picker.value=String(group.indexOf(trade));
    showBuy(trade);
    if(!$('performance-buy-dialog').open) $('performance-buy-dialog').showModal();
  }

  async function saveBuyRating(override) {
    if(!focusedBuy || !context || context.readOnly) return;
    const {ticker,storageId,stockName}=focusedBuy;
    const {project,depot}=context;
    const form=$('performance-buy-form');
    const buttons=[...form.querySelectorAll('button')];
    if(buttons.some(button=>button.disabled)) return;
    buttons.forEach(button=>{button.disabled=true;});
    try {
      if(privateProject(project) && (pending || purchaseSyncFailed || !purchaseHistories)) throw new Error('Loading purchase history.');
      const updated=await saveHistory(project,depot,ticker,current=>{
        const ratings={...current.ratings};
        if(override) ratings[storageId]=override;
        else delete ratings[storageId];
        return {...current,ratings};
      });
      if(context?.project!==project || context?.depot!==depot) return;
      if(privateProject(project) && purchaseHistories) purchaseHistories[ticker]=updated;
    } catch {
      if(context?.project===project && context?.depot===depot) $('performance-buy-error').hidden=false;
      return;
    } finally { buttons.forEach(button=>{button.disabled=false;}); }
    positions=positions.map(item=>item.stock.ticker===ticker
      ? buildPosition(item.stock,item.market,context.project,context.depot) : item);
    const trades=positions.find(item=>item.stock.ticker===ticker).trades;
    availableBuys=availableBuys.map(buy=>({...trades.find(item=>item.storageId===buy.storageId),ticker,stockName}));
    const refreshed=availableBuys.find(buy=>buy.storageId===storageId && buy.date);
    if(refreshed) showBuy(refreshed);
    else $('performance-buy-dialog').close();
    paint();
    $('performance-buy-edit').focus();
  }

  function mountBuyDialog() {
    const form=$('performance-buy-form');
    const rank=$('performance-buy-rank');
    rank.replaceChildren(new Option('Select Rating',''),...purchases.ratedKeys.map(key=>new Option(purchases.ratings[key].label,key)));
    $('performance-buy-select').addEventListener('change',event=>showBuy(availableBuys[Number(event.target.value)]));
    $('performance-buy-edit').addEventListener('click',event=>{
      if(context?.readOnly) return;
      form.hidden=!form.hidden;
      event.currentTarget.setAttribute('aria-expanded',String(!form.hidden));
      if(!form.hidden) rank.focus();
    });
    $('performance-buy-reset').addEventListener('click',()=>saveBuyRating(null));
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(purchases.ratedKeys.includes(rank.value)) saveBuyRating({key:rank.value,comment:$('performance-buy-note').value.trim()});
    });
  }

  function showPurchaseHistory(expanded) {
    const control=$('performance-purchase-toggle');
    const rows=$('performance-purchases').rows;
    const canExpand=rows.length>purchasePreviewSize;
    expanded=expanded && canExpand;
    control.disabled=!canExpand;
    control.setAttribute('aria-expanded',String(expanded));
    $('performance-purchase-table').toggleAttribute('data-expanded',expanded);
  }

  function resetPurchaseHistory() {
    showPurchaseHistory(false);
    $('performance-purchase-scroll').scrollTop=0;
  }

  function renderPurchases(history,scope) {
    const byTicker=new Map(scope.map(item=>{
      const {shares}=positionHoldings(item);
      const quote=context.quoteEUR(item.stock)?.value ?? item.quotes.at(-1)?.value;
      return [item.stock.ticker,{stock:item.stock,value:Number.isFinite(shares) ? shares*quote : null}];
    }));
    $('performance-purchases').replaceChildren(...history.map(trade=>{
      const row=el('tr');
      row.setAttribute('role','row');
      const {price,shares}=adjustedBuy(trade);
      const transfer=trade.type==='transfer';
      const {stock,value}=byTicker.get(trade.ticker);
      const ofStock=!transfer && Number.isFinite(trade.amount) && Number.isFinite(value) && value>0
        ? trade.amount/value : null;
      const position=el('th');
      position.scope='row';
      const identity=el('span','performance-purchase-identity');
      identity.title=stock.name;
      identity.append(context.companyLogo(stock.ticker,'stock-symbol performance-purchase-logo'),
        el('span','treehouse-table-stock-name',stock.name));
      position.append(identity);
      row.append(position);
      for(const value of [dateText(trade.date),
        (trade.historical ? lotQuantity : quantity).format(shares),
        price===null ? '—' : (trade.historical ? costPerShare : execution).format(price),
        trade.amount===null ? '—' : execution.format(trade.amount),
        Number.isFinite(ofStock) ? share.format(ofStock) : '—']) {
        row.append(el('td',null,value));
      }
      if(transfer) {
        row.children[1].title='Acquisition date recorded by the broker';
        row.append(el('td',null,'—'));
        return row;
      }
      if(trade.transferOrigin) row.children[1].title='Modeled purchase from a transfer';
      const cell=el('td');
      const rating=button(purchases.ratings[trade.key].label,'performance-rating '+trade.key);
      rating.setAttribute('aria-label',(context.readOnly?'View purchase':'Edit rating')+' · '+trade.stockName+' · '+dateText(trade.date));
      rating.addEventListener('click',()=>openBuy(trade));
      cell.append(rating);
      if(trade.manual?.comment) cell.title=trade.manual.comment;
      row.append(cell);
      return row;
    }));
    const historyUnavailable=!history.length && (pending || purchaseSyncFailed);
    $('performance-purchase-empty').hidden=history.length>0 || historyUnavailable;
    $('performance-purchase-count').textContent=historyUnavailable ? '—' : String(history.length);
    showPurchaseHistory($('performance-purchase-toggle').getAttribute('aria-expanded')==='true');
  }

  function renderRatings(history,current) {
    const {groups,total}=purchases.purchaseRanking(history);
    const root=$('performance-ratings');
    const preferred=context.project==='floyd' ? floydRatingStocks : null;
    const scope=current ? [current] : positions;
    const byStock=new Map(scope.filter(({stock})=>stock.asset_type!=='etf')
      .map(({stock})=>[stock.ticker,{stock,total:0,counts:new Map()}]));
    for (const trade of history) {
      const entry=byStock.get(trade.ticker);
      if (!entry) continue;
      entry.total++;
      entry.counts.set(trade.key,(entry.counts.get(trade.key) ?? 0)+1);
    }
    root.replaceChildren(...purchases.ratedKeys.map(key=>{
      const group=groups[key];
      const label=purchases.ratings[key].label;
      const volume=total ? share.format(group.volume/total) : '—';
      const card=el('article','performance-score');
      card.dataset.rating=key;
      card.setAttribute('aria-label',label+' purchases');
      const purchaseCount = quantity.format(group.count)+(group.count===1 ? ' purchase' : ' purchases');
      const lead = el('p','performance-score-lead');
      if (total) {
        lead.title='Share of recorded purchase volume'+(groups.missing.count
          ? ' · '+groups.missing.count+' unrated' : '');
        lead.append(el('strong','performance-score-number performance-score-highlight',volume),
          ' of all purchases by value rated ');
      } else {
        lead.append('Purchase volume unavailable for ');
      }
      lead.append(el('strong','performance-score-rating performance-score-highlight',label.toLowerCase()),'.');
      const detail = el('p','performance-score-detail');
      detail.append("That's ",el('strong','performance-score-number',money(group.volume)),
        ' across '+purchaseCount+'.');
      const scoreKey=preferred ? 'perfect' : key;
      const scoreLabel=purchases.ratings[scoreKey].label;
      const rateLabel=preferred ? 'Strike Rate' : label+' purchase rate';
      const entries=preferred ? preferred[key].map(ticker=>byStock.get(ticker)).filter(Boolean)
        : [...byStock.values()].filter(entry=>entry.counts.has(key));
      const ranked=entries.map(({stock,total,counts})=>{
        const count=counts.get(scoreKey) ?? 0;
        return {stock,total,count,rate:!pending && total ? count/total : null};
      });
      const sorted=preferred ? model.sortPositions(ranked,'rate')
        : ranked.sort((a,b)=>b.rate-a.rate || b.count-a.count || a.stock.ticker.localeCompare(b.stock.ticker));
      const list=el('ol','performance-score-list');
      list.setAttribute('aria-label',label+' positions · '+rateLabel);
      for (const [index,{stock,total,count,rate}] of sorted.slice(0,3).entries()) {
        const row=el('li','performance-score-stock');
        row.dataset.ticker=stock.ticker;
        const rank=el('span','performance-score-rank',`${index+1}.`);
        rank.setAttribute('aria-hidden','true');
        const score=el('span','performance-score-rate',rate===null ? '—' : share.format(rate));
        score.title=pending ? 'Loading purchase ratings' : total
          ? rateLabel+' · '+count+' of '+total+' recorded purchases rated '+scoreLabel : 'No purchases recorded';
        row.append(rank,el('span','performance-score-name',stock.name),score);
        list.append(row);
      }
      const empty=preferred ? 'No matching positions' : 'No matching purchases';
      card.append(lead,detail,el('h3','performance-score-top-title','Top 3 Strike Rates'),
        ranked.length ? list : el('small','performance-score-empty',empty));
      return card;
    }));
  }

  function renderBenchmarks(current) {
    const section=$('performance-benchmarks'), root=$('performance-benchmark-cards');
    section.hidden=!current;
    if (!current) {root.replaceChildren();return;}
    const open=new Set([...root.querySelectorAll('details[open]')].map(node=>node.dataset.key));
    const rate=value=>Number.isFinite(value) ? percent.format(value) : '—';
    const difference=(value,format)=>{
      const node=el('span',null,format(value));
      if (value) node.dataset.sign=value>0 ? 'positive' : 'negative';
      return node;
    };
    const signedPoints=value=>Number.isFinite(value) ? (value>0 ? '+' : '')+decimal.format(value*100)+' pp' : '—';
    root.replaceChildren(...Object.entries(benchmarks).map(([key,{label,ticker,source}])=>{
      const card=el('article','performance-score performance-benchmark-card');
      const summary=el('div','performance-benchmark-summary');
      const name=el('a','performance-benchmark-name',label);
      name.href=source;
      name.target='_blank';
      name.rel='noopener noreferrer';
      name.title=ticker+' · Xetra, EUR';
      summary.append(name);
      card.append(summary);
      const comparison=model.benchmarkComparison(current.ledger,current.trades,benchmarkSeries[key]?.rows);
      if (!comparison) {
        summary.append(el('small',null,pending ? 'Loading data …'
          : current.trades.some(trade=>trade.type==='transfer') ? 'Comparison needs dated purchase cash flows.'
          : !current.trades.length ? 'No purchases yet.' : 'No overlapping price history for these purchases.'));
        return card;
      }
      const {covered,years,stockCagr,etfCagr}=comparison;
      const cagrGap=stockCagr===null || etfCagr===null ? null : stockCagr-etfCagr;
      const figures=el('dl','performance-benchmark-figures');
      for (const [title,value] of [
        ['Stock CAGR',rate(stockCagr)],
        ['ETF CAGR',rate(etfCagr)],
        ['CAGR Difference',difference(cagrGap,signedPoints)]
      ]) {
        const metric=el('div');
        const detail=el('dd');
        detail.append(value);
        metric.append(el('dt',null,title),detail);
        figures.append(metric);
      }
      const details=el('details','performance-benchmark-years');
      details.dataset.key=current.stock.ticker+':'+key;
      details.open=open.has(details.dataset.key);
      const table=el('table');
      const headers=el('tr');
      for (const title of ['Year','Stock','ETF','Δ']) {
        const header=el('th',null,title);
        header.scope='col';
        headers.append(header);
      }
      const head=el('thead'), body=el('tbody');
      head.append(headers);
      for (const row of years) {
        const tr=el('tr');
        const heading=el('th',null,row.year);
        heading.scope='row';
        const delta=el('td');
        delta.append(difference(row.stock===null || row.etf===null ? null : row.stock-row.etf,signedPoints));
        tr.append(heading,el('td',null,rate(row.stock)),el('td',null,rate(row.etf)),delta);
        body.append(tr);
      }
      table.append(head,body);
      details.append(el('summary','position-card-toggle','Comparison'));
      if (covered<current.trades.length) {
        details.append(el('small',null,covered+' of '+current.trades.length+' purchases included'));
      }
      details.append(table);
      summary.append(figures);
      card.append(details);
      return card;
    }));
  }

  function paint(rebuildPositions=true) {
    if(!context || section.hidden) return;
    if(scrubPointers.size) {
      deferredPaint=Boolean(deferredPaint || rebuildPositions);
      return;
    }
    if(selected && !positions.some(item=>item.stock.ticker===selected)){
      selected='';
      selectedPurchasePeriod=null;
      selectedPurchaseBand=null;
    }
    const current=positions.find(item=>item.stock.ticker===selected);
    const tracked=positions.filter(item=>item.ledger);
    const depotPriceOnly=positions.some(item=>item.historical && !item.ledger);
    const priceHistory=!current && depotPriceOnly;
    const holdingsHistory=priceHistory ? model.currentHoldingsHistory(positions.map(currentHoldingQuotes)) : [];
    const portfolioLedger=priceHistory ? holdingsHistory : model.combinedLedger(tracked.map(item=>item.ledger));
    const portfolioClose=portfolioLedger.at(-1);
    const ledger=current ? current.quotes : portfolioLedger;
    $('performance-migration-note').hidden=pending || !privateProject(context.project) || (context.readOnly && !positions.length) || positions.some(item=>item.trades.length);
    const purchaseScope=current ? [current] : positions;
    const historical=purchaseScope.flatMap(item=>item.trades.map(trade=>({...trade,stockName:item.stock.name,ticker:item.stock.ticker})))
      .sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id);
    const recordedPurchases=historical.filter(trade=>trade.type!=='transfer');
    $('performance-add-purchase').hidden=!current || context.readOnly===true;
    const metrics=$('performance-graph-metric');
    metrics.hidden=false;
    options(metrics,[['value','Depot Value'],['gain','Return']],current?'gain':graphMetric,
      'Chart metric',value=>{graphMetric=value;paint(false);});
    metrics.querySelector('[data-option="value"]').hidden=Boolean(current);
    const changeMetric=metrics.querySelector('[data-option="gain"]');
    changeMetric.textContent=priceHistory ? 'Price Change' : 'Return';
    changeMetric.setAttribute('aria-disabled',String(Boolean(current)));
    options($('performance-periods'),model.periods,range,'Chart time period',value=>{range=value;paint(false);});
    options($('performance-card-periods'),model.periods,positionRange,'Position time period',value=>{positionRange=value;paint();});
    const now=Date.now();
    const chartPositions=current ? [current] : priceHistory ? [] : tracked;
    const refreshed=range==='1d' ? model.refreshWindow(context.refreshes,chartPositions,context.fxRate,now,Boolean(current)) : [];
    const comparableEUR=range==='1d' && model.hasEURListing(chartPositions,now);
    const closeToClose=range==='1d' && (priceHistory || current?.market?.priceHistoryArchive);
    const chartTime=closeToClose ? undefined : now;
    const chartRows=refreshed.length ? refreshed : comparableEUR && !closeToClose ? [] : range==='1d' && !current && !priceHistory
      ? model.combinedDailyWindow(tracked.map(item=>item.ledger),now) : model.performanceWindow(ledger,range,Boolean(current) || priceHistory,chartTime);
    const closing=chartRows.at(-1);
    const matchingRefreshes=refreshed.length ? context.refreshes.filter(snapshot=>chartRows.some(row=>row.date===snapshot.date)) : [];
    const stockWindow=current?.ledger && !depotPriceOnly ? (refreshed.length
      ? model.refreshWindow(matchingRefreshes,[current],context.fxRate,now)
      : model.performanceWindow(current.ledger,range,false,now)) : [];
    selectedWindow.clear();
    for(const row of stockWindow) selectedWindow.set(row.date,row);
    selectedReadout=stockWindow.at(-1) ?? (current && closing ? {...closing,perShare:true} : null);
    const portfolioTrades=current || priceHistory ? [] : tracked.flatMap(item=>item.trades).sort((a,b)=>a.date.localeCompare(b.date));
    draw(chartRows,priceHistory ? [] : recordedPurchases,current,portfolioClose,now,portfolioTrades,priceHistory);
    const body=$('performance-positions-body');
    if(rebuildPositions){
      const rows=positions.map(item=>positionMetrics(item,depotPriceOnly ? undefined : portfolioClose?.date,now,depotPriceOnly));
      renderPositions(body,rows);
    }
    for(const row of body.rows){
      const active=row.dataset.ticker===selected;
      row.classList.toggle('selected',active);
      row.querySelector('.performance-position-trigger').setAttribute('aria-pressed',String(active));
    }
    renderPurchases(historical,purchaseScope);
    renderRatings(recordedPurchases,current);
    renderBenchmarks(current);
  }

  window.TreehousePerformance=Object.freeze({mount,update,reset,openPurchase,marketFor});
})();
