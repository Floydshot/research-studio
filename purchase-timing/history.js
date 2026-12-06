'use strict';

const UTC_DAY = 86400000;
const MIN_CHART_SPAN = 14 * UTC_DAY;
const toTime = day => Date.parse(day + 'T00:00:00Z');
const euro = new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});
const whole = new Intl.NumberFormat('de-DE',{maximumFractionDigits:4});
const decimal = new Intl.NumberFormat('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
const percent = new Intl.NumberFormat('de-DE',{style:'percent',signDisplay:'exceptZero',maximumFractionDigits:1});
const sharePercent = new Intl.NumberFormat('de-DE',{style:'percent',maximumFractionDigits:1});
const dayFormat = new Intl.DateTimeFormat('de-DE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'UTC'});
const shortDate = new Intl.DateTimeFormat('de-DE',{month:'short',year:'2-digit',timeZone:'UTC'});
const dayAndMonth = new Intl.DateTimeFormat('de-DE',{day:'numeric',month:'short',timeZone:'UTC'});
const showDate = day => day ? dayFormat.format(toTime(day)) : '—';
const showMoney = value => value == null ? '—' : euro.format(value);
const showPE = value => value == null ? '—' : decimal.format(value) + '×';
const moodTitle = {'extreme fear':'Extreme Fear',fear:'Fear',neutral:'Neutral',greed:'Greed','extreme greed':'Extreme Greed'};
const ratings = {
  perfect: {label:'Perfect',rank:0,color:'#168060',fill:'#b9e5d4'},
  good: {label:'Good',rank:1,color:'#9b740d',fill:'#fcf0c7'},
  'not-cool': {label:'Not cool',rank:2,color:'#a93445',fill:'#f2bfc7'},
  missing: {label:'Daten fehlen',rank:3,color:'#657080',fill:'#e5e9ef'},
};
const ratedKeys = ['perfect','good','not-cool'];

function parseMoney(source) {
  const clean = source.trim().replace(/[\s€]/g,'');
  const normalized = clean.includes(',') ? clean.replaceAll('.','').replace(',','.')
    : /^\d{1,3}(?:\.\d{3})+$/.test(clean) ? clean.replaceAll('.','') : clean;
  return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
}

function parseDate(source) {
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(source);
  const day = german ? german[3]+'-'+german[2].padStart(2,'0')+'-'+german[1].padStart(2,'0') : source;
  const time = toTime(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === day ? day : null;
}

function parseTrades(source) {
  const tokens = source.trim().split(/[;\t\n\\]+/).map(token=>token.trim()).filter(Boolean);
  if (!tokens.length) return [];
  const headers = ['price','amount','value','date'];
  if (tokens.slice(0,4).every((token,index)=>token.toLowerCase()===headers[index])
      || /^preis$/i.test(tokens[0]) && /datum/i.test(tokens[3])) tokens.splice(0,4);
  if (tokens.length%4) throw new Error('Jeder Kauf braucht Preis, Stückzahl, Betrag und Datum.');
  const trades = [];
  for (let i=0;i<tokens.length;i+=4) {
    const [price,shares,amount] = tokens.slice(i,i+3).map(parseMoney);
    const date = parseDate(tokens[i+3]);
    if (date === null || ![price,shares,amount].every(value=>Number.isFinite(value)&&value>0)) {
      throw new Error('Bitte Preis, Stückzahl, Kaufbetrag und Datum im Eintrag '+(i/4+1)+' prüfen.');
    }
    trades.push({id:i/4+1,date,price,shares,amount});
  }
  return trades.sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);
}

function splitAdjustedPurchasePrice(trade, market) {
  if (!market.splits) return trade.price;
  if (trade.date < market.from) return null;
  return market.splits.reduce((price,split)=>split.date>trade.date ? price/split.factor : price,trade.price);
}

function assessTrade(trade, byDate, chartPrice=trade.price) {
  const day = byDate.get(trade.date);
  const purchasePE = day?.eps > 0 && day.fx > 0 ? chartPrice*day.fx/day.eps : NaN;
  const pe = Number.isFinite(purchasePE) && purchasePE > 0 ? purchasePE : null;
  const fair = day?.fair;
  if (!(chartPrice>0) || !Number.isFinite(fair) || fair<=0) return {...trade,chartPrice,day,pe,gap:null,key:'missing'};
  const gap = chartPrice/fair-1;
  const key = chartPrice<fair ? 'perfect' : chartPrice===fair ? 'good' : 'not-cool';
  return {...trade,chartPrice,day,pe,gap,key};
}

function purchasePerformance(trade, latest) {
  const days=(toTime(latest.date)-toTime(trade.date))/UTC_DAY;
  const price=trade.chartPrice===undefined ? trade.price : trade.chartPrice;
  if (!Number.isFinite(days) || days<0 || !(latest.close>0) || !(price>0)) return {growth:null,cagr:null};
  const multiple=latest.close/price;
  return {growth:multiple-1,cagr:days>0 ? multiple**(365.2425/days)-1 : null};
}

function purchaseRanking(trades) {
  const groups=Object.fromEntries(Object.keys(ratings).map(key=>[key,{count:0,volume:0}]));
  let total=0;
  for (const trade of trades) {
    groups[trade.key].count++;
    groups[trade.key].volume+=trade.amount;
    total+=trade.amount;
  }
  return {groups,total};
}

function markerRadius(amount, largest) {
  return largest > 0 ? 20 * Math.sqrt(amount/largest) : 0;
}

function fitChartRange(start, end, bounds) {
  const [first,last] = bounds;
  const span = Math.min(last-first,Math.max(MIN_CHART_SPAN,end-start));
  const left = Math.max(first,Math.min(last-span,(start+end-span)/2));
  return [left,left+span];
}

function presetRange(preset, bounds) {
  if (preset==='all') return bounds;
  const last = bounds[1];
  const start = new Date(last);
  const month = start.getUTCMonth();
  start.setUTCFullYear(start.getUTCFullYear()-Number(preset));
  if (start.getUTCMonth()!==month) start.setUTCDate(0);
  return fitChartRange(start.getTime(),last,bounds);
}

if (typeof module!=='undefined') module.exports={parseTrades,assessTrade,markerRadius,fitChartRange,presetRange,purchasePerformance,purchaseRanking,splitAdjustedPurchasePrice};
if (typeof document!=='undefined') init();

async function init() {
  const get = id=>document.getElementById(id);
  const node = (tag,text,className)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;if(className)element.className=className;return element;};
  const params=new URLSearchParams(location.search);
  const chartOnly=params.get('chart')==='1';
  const project=params.get('scope');
  const privateScope=chartOnly && ['floyd','ts'].includes(project);
  if (chartOnly) {
    const theme=params.get('theme');
    if (window.ResearchStudioAppearance) {
      window.ResearchStudioAppearance.apply(params.get('background') || theme, params.get('font'));
    } else {
      document.documentElement.dataset.theme=theme==='dark' ? 'dark' : 'light';
    }
    document.body.classList.add('chart-only');
    for (const element of document.querySelectorAll('.brand,.heading,.stats,.ranking,.rank-note,.tabs,.sources')) element.hidden=true;
    get('chart-view').removeAttribute('role');
    get('chart-view').setAttribute('aria-labelledby','chart-title');
    get('chart-import').hidden=false;
    const closeChart=()=>window.parent.postMessage({type:'purchase-history:close'},location.origin);
    if (window.parent!==window) {
      get('chart-close').addEventListener('click',closeChart);
      document.addEventListener('keydown',event=>{
        if (event.key==='Escape' && !document.querySelector('dialog[open]')) closeChart();
      });
    } else get('chart-close').hidden=true;
  } else window.ResearchStudioAppearance?.restore();
  const status=message=>{
    if (chartOnly) document.body.classList.add('chart-unavailable');
    else get('chart-view').hidden=true;
    get('load-error').textContent=message;
    get('load-error').hidden=false;
  };
  if (privateScope) {
    try {
      const response=await fetch('/api/projects/'+project+'/session',{credentials:'same-origin',cache:'no-store'});
      const session=response.ok ? await response.json() : null;
      if (session?.authenticated!==true || session.project!==project) {
        status('Melde dich im Projekt an, um die Kaufhistorie zu öffnen.');
        return;
      }
    } catch {
      status('Die Anmeldung konnte nicht geprüft werden.');
      return;
    }
  }
  let market, trades = [], input = '', chart, activeId, largest = 0, overrides = {};
  try {
    market=JSON.parse(get('market-data').textContent);
    input=JSON.parse(get('buy-data').textContent);
    if (!market?.rows?.length) throw new Error('Für diese Aktie sind noch keine historischen Kursdaten verfügbar.');
    if (Array.isArray(market.rows[0])) {
      market.rows=market.rows.map(([date,close,fear,mood])=>({date,close,fear,mood}));
    }
  } catch (error) {
    status(error.message);
    return;
  }
  const ticker=market.ticker || 'AMD';
  if (chartOnly && params.get('ticker') && params.get('ticker')!==ticker) {
    status('Für diese Aktie sind noch keine historischen Kursdaten verfügbar.');
    return;
  }
  const storagePrefix=['purchase-history',chartOnly ? privateScope ? project : 'open' : 'standalone',ticker].join(':');
  function readStored(key) {
    try {return localStorage.getItem(storagePrefix+':'+key);} catch {return null;}
  }
  function writeStored(key,value) {
    try {localStorage.setItem(storagePrefix+':'+key,value);} catch { /* The open chart still retains the edit. */ }
  }
  try {overrides=JSON.parse(readStored('ratings')) || {};} catch { /* Ignore stale stored data. */ }
  if (typeof overrides!=='object' || Array.isArray(overrides)) overrides={};
  if (chartOnly) input=readStored('buys') ?? input;

  const byDate = new Map(market.rows.map(row=>[row.date,row]));
  const hasPE = market.rows.some(row=>row.reference>0);
  const hasFair = market.rows.some(row=>row.fair>0);
  const exchange=market.exchange || (ticker==='AMD' ? 'Nasdaq' : '');
  const closeLabel=exchange ? exchange+'-Schlusskurs' : 'Schlusskurs';
  const sentiment = row=>row?.fear==null ? '—' : decimal.format(row.fear)+' · '+(moodTitle[row.mood]||row.mood);
  const values = market.rows.map(row=>({...row,x:toTime(row.date)}));
  const latest = market.rows.at(-1);
  const chartStyles=getComputedStyle(document.documentElement);
  const color=property=>chartStyles.getPropertyValue(property).trim();
  const canvas = get('history');
  const range = get('range');
  const zoomIn = get('zoom-in');
  const zoomOut = get('zoom-out');
  const expand = get('expand-chart');
  const layers=Object.fromEntries(['price','pe','fair','fear','buys'].map(key=>[key,get('layer-'+key)]));
  const layerOn=key=>layers[key].getAttribute('aria-pressed')==='true';
  const buyDataset=instance=>instance.data.datasets.find(dataset=>dataset.id==='buys');
  let bounds = [toTime(market.from),toTime(market.through)], view = bounds;
  let frame = null, drag, suppressBuyClick = false;
  document.title=ticker+' · Kaufhistorie';
  get('market-brand').textContent=exchange ? ticker+' · '+exchange : ticker;
  get('page-title').textContent='Timing deiner '+ticker+'-Käufe';
  get('chart-title').textContent=ticker+' in Euro';
  layers.price.textContent=ticker;
  layers.price.title=closeLabel+' in EUR';
  layers.pe.textContent='Hist. KGV';
  get('import-title').textContent=ticker+'-Kauf hinzufügen';
  get('import-split-note').hidden=!market.splits?.length;
  get('import-bulk').hidden=chartOnly;
  for (const [layer,available] of [[layers.pe,hasPE],[layers.fair,hasFair],[layers.fear,market.rows.some(row=>Number.isFinite(row.fear))]]) {
    layer.disabled=!available;
    if (!available) layer.title='Keine Daten für '+layer.textContent+' verfügbar.';
  }
  if (market.sources?.[0]) {
    const source=get('price-source');
    [source.title,source.href]=market.sources[0];
    source.hidden=false;
  }
  get('coverage').textContent='Schlusskurse bis '+showDate(market.through);
  renderMethod();

  const buyGuides = {
    id:'buyGuides',
    afterDatasetsDraw(instance) {
      const area=instance.chartArea, ctx=instance.ctx;
      const dataset=buyDataset(instance), datasetIndex=instance.data.datasets.indexOf(dataset);
      if (!instance.isDatasetVisible(datasetIndex)) return;
      const buys=dataset.data;
      const points=instance.getDatasetMeta(datasetIndex).data;
      const index=buys.findIndex(buy=>buy.id===activeId);
      const point=points[index];
      if (!point || point.x<area.left || point.x>area.right || point.y<area.top || point.y>area.bottom) return;
      ctx.save();
      ctx.strokeStyle=color('--buy-guide') || '#396d9570';
      ctx.setLineDash([3,5]);
      ctx.beginPath();ctx.moveTo(point.x,area.top);ctx.lineTo(point.x,area.bottom);ctx.stroke();
      ctx.setLineDash([]);
      ctx.font='600 10px '+chartStyles.fontFamily;ctx.textBaseline='middle';
      const left=Math.max(area.left,Math.min(point.x-16,area.right-32));
      const top=Math.max(area.top+10,point.y-markerRadius(buys[index].amount,largest)-11);
      ctx.fillStyle=color('--buy-flag') || '#194e79';ctx.beginPath();ctx.roundRect(left,top-8,32,16,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.fillText('BUY',left+6,top);ctx.restore();
    }
  };

  const quarters = {
    id:'quarters',
    beforeDatasetsDraw({ctx,chartArea:area,scales:{x}}) {
      const start=new Date(x.min);
      const boundary=new Date(Date.UTC(start.getUTCFullYear(),Math.floor(start.getUTCMonth()/3)*3,1));
      const showLabels=x.getPixelForValue(x.min+90*UTC_DAY)-x.getPixelForValue(x.min)>=35;
      ctx.save();
      ctx.strokeStyle=color('--line');
      ctx.fillStyle=color('--muted');
      ctx.font='10px '+chartStyles.fontFamily;
      ctx.textBaseline='top';
      ctx.beginPath();
      while (boundary.getTime()<=x.max) {
        const pixel=x.getPixelForValue(boundary.getTime());
        if (pixel>=area.left && pixel<=area.right) {
          ctx.moveTo(pixel,area.top);
          ctx.lineTo(pixel,area.bottom);
          if (showLabels && pixel<=area.right-20) ctx.fillText('Q'+(boundary.getUTCMonth()/3+1),pixel+4,area.top+3);
        }
        boundary.setUTCMonth(boundary.getUTCMonth()+3);
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  function drawChart() {
    const [min,max] = view;
    get('visible-range').textContent=dayFormat.format(min)+' – '+dayFormat.format(max);
    zoomIn.disabled=max-min<=MIN_CHART_SPAN+1;
    zoomOut.disabled=max-min>=bounds[1]-bounds[0]-1;
    if (!window.Chart) {
      get('load-error').textContent='Der Kurschart ist gerade nicht verfügbar. Die Timing-Übersicht enthält alle Käufe.';
      get('load-error').hidden=false;
      return;
    }
    // Include a nearby close on either edge to keep the curve continuous while panning.
    const displayed = values.filter(row=>row.x>=min-7*UTC_DAY && row.x<=max+7*UTC_DAY);
    const price=layerOn('price'), pe=hasPE && layerOn('pe'), fair=hasFair && layerOn('fair'), fear=layerOn('fear');
    const line=(key,label,color,axis='price',hidden=false,dash=[])=>({
      type:'line',label,data:displayed.map(row=>({x:row.x,y:row[key]})),yAxisID:axis,
      borderColor:color,borderDash:dash,borderWidth:1.75,pointRadius:0,pointHoverRadius:0,pointHitRadius:0,
      spanGaps:false,hidden,order:1
    });
    const data={datasets:[
      line('close',ticker+' · '+closeLabel,color('--price'),'price',!price),
      line('reference','Hist. KGV',color('--hist-pe') || '#c39057','valuation',!pe),
      line('fair','Fair Value',color('--fair'),'price',!fair,[5,3]),
      line('fear','Fear & Greed',color('--fear'),'sentiment',!fear),
      {id:'buys',type:'scatter',label:'BUY',hidden:!layerOn('buys'),yAxisID:'price',data:trades.filter(trade=>trade.chartPrice>0).map(trade=>({...trade,x:toTime(trade.date),y:trade.chartPrice})).filter(trade=>trade.x>=min && trade.x<=max),order:0,
        pointRadius:context=>markerRadius(context.raw?.amount,largest),pointHitRadius:6,
        pointHoverRadius:context=>markerRadius(context.raw?.amount,largest)+2,
        pointBackgroundColor:context=>ratings[context.raw?.key||'missing'].fill+'e8',
        pointBorderColor:context=>ratings[context.raw?.key||'missing'].color,
        pointBorderWidth:context=>context.raw?.id===activeId ? 2.8 : 1.4
      }
    ]};
    Chart.defaults.font.family=chartStyles.fontFamily;
    const options={
      responsive:true,maintainAspectRatio:false,parsing:false,animation:false,
      layout:{padding:{top:15,right:6,left:4,bottom:3}},interaction:{mode:'nearest',intersect:true},
      scales:{
        x:{type:'linear',min,max,grid:{display:false},border:{color:color('--line')},ticks:{color:color('--muted'),maxTicksLimit:8,callback:value=>(max-min<100*UTC_DAY ? dayAndMonth : shortDate).format(value)}},
        price:{type:'linear',position:'left',display:price||fair||(layerOn('buys')&&trades.length>0),grid:{color:color('--line')},border:{color:color('--line')},ticks:{color:color('--muted'),maxTicksLimit:8,callback:value=>whole.format(value)+' €'}},
        valuation:{type:'linear',position:'right',display:pe,grid:{drawOnChartArea:false},border:{color:color('--line')},ticks:{color:color('--hist-pe') || '#c39057',maxTicksLimit:8,callback:value=>whole.format(value)+'×'}},
        sentiment:{type:'linear',position:'right',min:0,max:100,display:fear,grid:{drawOnChartArea:false},border:{color:color('--line')},ticks:{color:color('--muted'),stepSize:25}}
      },
      plugins:{legend:{display:false},tooltip:{filter:item=>item.dataset.id==='buys',usePointStyle:true,callbacks:{
        title:items=>showDate(items[0]?.raw.date),
        label:item=>showMoney(item.raw.amount),
        labelPointStyle:()=>({pointStyle:'circle',rotation:0}),
        labelColor:item=>({backgroundColor:ratings[item.raw.key].fill,borderColor:ratings[item.raw.key].color})
      }}}
    };
    if (chart) {chart.data=data;chart.options=options;chart.update('none');}
    else chart=new Chart(canvas,{type:'line',data,options,plugins:[quarters,buyGuides]});
  }

  function setRange(start,end,preset='custom') {
    range.value=preset;
    const next=fitChartRange(start,end,bounds);
    if (next[0]===view[0] && next[1]===view[1]) return;
    view=next;
    if (frame!==null) return;
    frame=requestAnimationFrame(()=>{
      frame=null;
      drawChart();
    });
  }

  function zoom(factor,anchor=.5) {
    const [min,max]=view;
    const focus=min+(max-min)*anchor;
    setRange(focus+(min-focus)*factor,focus+(max-focus)*factor);
  }

  function pan(fraction) {
    const [min,max]=view;
    const shift=(max-min)*fraction;
    setRange(min+shift,max+shift);
  }

  function selectBuy(id) {
    if (activeId===id) return;
    activeId=id;
    get('buy-select').value=String(id??'');
    renderDetail();
    const picked = trades.find(trade=>trade.id===id);
    const date=picked ? toTime(picked.date) : null;
    if (date!==null && (date<view[0] || date>view[1])) {
      const half=(view[1]-view[0])/2;
      setRange(date-half,date+half);
    } else chart?.update('none');
  }

  function renderRanking() {
    const {groups,total}=purchaseRanking(trades);
    const share=(value,sum)=>sharePercent.format(sum ? value/sum : 0);
    for (const key of ratedKeys) get(key+'-count').textContent=whole.format(groups[key].count);
    const missing=groups.missing.count;
    const note=get('rank-note');
    note.textContent=whole.format(missing)+(missing===1 ? ' Kauf ohne Bewertung' : ' Käufe ohne Bewertung');
    note.hidden=!missing || chartOnly;
    const overview=get('buy-overview');
    overview.replaceChildren();
    if (trades.length===0) {
      overview.append(node('p','Käufe einfügen, um die Kaufhistorie zu sehen.','copy'));
      return;
    }
    overview.append(node('p',whole.format(trades.length)+' Käufe · '+showMoney(total)+' investiert','copy'));
    if (!hasFair) overview.append(node('p','Die historische KGV-Reihe für automatische Bewertungen fehlt.','copy'));
    for (const key of missing ? [...ratedKeys,'missing'] : ratedKeys) {
      const {count,volume}=groups[key];
      const row=node('section',undefined,'summary-row'), heading=node('h4'), metrics=node('dl');
      heading.append(node('span',ratings[key].label,'pill '+key));
      metrics.append(
        node('dt','Käufe'),node('dd',whole.format(count)+' · '+share(count,trades.length)),
        node('dt','Investiert'),node('dd',showMoney(volume)+' · '+share(volume,total))
      );
      row.append(heading,metrics);overview.append(row);
    }
  }

  function renderDetail() {
    const trade = trades.find(item=>item.id===activeId);
    const badge = get('rating'), metrics=get('buy-metrics'), performance=get('buy-performance');
    badge.hidden=!trade;
    get('detail-title').textContent=trade ? 'Kaufdetails' : 'Kaufübersicht';
    get('buy-detail').hidden=!trade;
    get('buy-overview').hidden=Boolean(trade);
    if (!trade) return;
    metrics.replaceChildren();
    performance.replaceChildren();
    badge.className='pill '+trade.key;
    badge.textContent=ratings[trade.key].label;
    badge.setAttribute('aria-label',ratings[trade.key].label+' · Ranking ändern');
    get('buy-description').textContent=whole.format(trade.shares)+' Stück zu '+showMoney(trade.price);
    const row=trade.day;
    const fields=[['Fear & Greed',sentiment(row)]];
    if (hasFair) fields.push(
      ['KGV beim Kauf',showPE(trade.pe)],['Hist. KGV',showPE(row?.reference)],
      ['Abstand zur Referenz',trade.gap===null?'—':percent.format(trade.gap)]
    );
    for (const [label,value] of fields) metrics.append(node('dt',label),node('dd',value));
    const {growth,cagr}=purchasePerformance(trade,latest);
    const showReturn=value=>value===null ? '—' : percent.format(value);
    performance.append(
      node('dt','CAGR seit Kauf'),node('dd',showReturn(cagr)),
      node('dt','Growth seit Kauf'),node('dd',showReturn(growth))
    );
    get('performance-date').textContent=trade.chartPrice===null ? 'Kauf vor Beginn der Kurshistorie.' : closeLabel+' vom '+showDate(latest.date)+' in EUR';
    const manualNote=get('manual-note');
    manualNote.replaceChildren();
    manualNote.hidden=!trade.manual;
    if (trade.manual) {
      manualNote.append(node('strong','manually changed'));
      if (trade.manual.comment) manualNote.append(node('br'),'„'+trade.manual.comment+'“');
    }
  }

  function renderTable() {
    const sort=get('sort').value;
    const order=(a,b)=>sort==='amount' ? b.amount-a.amount
      : sort==='timing' ? ratings[a.key].rank-ratings[b.key].rank||(a.gap??0)-(b.gap??0)
        : b.date.localeCompare(a.date)||b.id-a.id;
    get('buys').replaceChildren(...trades.slice().sort(order).map(trade=>{
      const row=node('tr'), volume=node('td'), vol=node('div',undefined,'vol'), track=node('span',undefined,'volbar'), bar=node('i');
      track.setAttribute('aria-hidden','true');bar.style.width=trade.amount/largest*100+'%';track.append(bar);
      vol.append(track,node('span',showMoney(trade.amount)));volume.append(vol);
      row.append(node('td',showDate(trade.date)),node('td',showMoney(trade.price)),node('td',whole.format(trade.shares)),volume,node('td',sentiment(trade.day)),
        node('td',showPE(trade.pe)),node('td',showPE(trade.day?.reference)),node('td',trade.gap===null?'—':percent.format(trade.gap)));
      const timing=node('td');timing.append(node('span',ratings[trade.key].label,'pill '+trade.key));row.append(timing);
      return row;
    }));
    get('empty-table').hidden=trades.length>0;
  }

  function loadTrades(text) {
    const occurrences=new Map();
    const next=parseTrades(text).map(trade=>{
      const result=assessTrade(trade,byDate,splitAdjustedPurchasePrice(trade,market));
      const identity=JSON.stringify([trade.date,trade.price,trade.shares,trade.amount]);
      const occurrence=(occurrences.get(identity)||0)+1;
      occurrences.set(identity,occurrence);
      const storageId=identity+'#'+occurrence;
      const override=overrides[storageId];
      const manual=ratedKeys.includes(override?.key) && typeof override.comment==='string' ? override : null;
      return {...result,storageId,automaticKey:result.key,manual,key:manual?.key??result.key};
    });
    get('load-error').hidden=true;
    input=text;trades=next;largest=Math.max(0,...trades.map(trade=>trade.amount));
    const total=trades.reduce((sum,trade)=>sum+trade.amount,0), shares=trades.reduce((sum,trade)=>sum+trade.shares,0);
    get('count').textContent=whole.format(trades.length);
    get('total').textContent=showMoney(total);
    get('average').textContent=showMoney(shares ? total/shares : null);
    const dropdown=get('buy-select');dropdown.disabled=!trades.length;
    const duplicates=new Map();
    for (const trade of trades) duplicates.set(trade.date,(duplicates.get(trade.date)||0)+1);
    dropdown.replaceChildren(new Option('Alle Käufe',''),...trades.slice().reverse().map(trade=>{
      const label=showDate(trade.date)+(duplicates.get(trade.date)>1?' · '+showMoney(trade.amount):'');
      const option=node('option',label);option.value=trade.id;return option;
    }));
    activeId=undefined;
    dropdown.value='';
    bounds=[
      Math.min(toTime(market.from),trades.length ? toTime(trades[0].date) : Infinity),
      Math.max(toTime(market.through),trades.length ? toTime(trades.at(-1).date) : -Infinity)
    ];
    view=bounds;
    range.value='all';
    renderRanking();renderDetail();renderTable();drawChart();
  }

  function updateRating(manual) {
    const trade=trades.find(item=>item.id===activeId);
    if (!trade) return;
    trade.manual=manual;
    trade.key=manual?.key??trade.automaticKey;
    if (manual) overrides[trade.storageId]=manual;
    else delete overrides[trade.storageId];
    writeStored('ratings',JSON.stringify(overrides));
    get('rating-dialog').close();
    renderRanking();renderDetail();renderTable();drawChart();
  }

  function renderMethod() {
    const block=get('method'), links=node('ul');
    block.append(
      node('p','BUY zeigt den gemeldeten Ausführungspreis in EUR. Die Blasenfläche entspricht dem Kaufbetrag. Zwei Ausführungen am selben Tag bleiben getrennt. Der Durchschnittspreis basiert auf dem gemeldeten Kaufbetrag und der Stückzahl.'),
      node('p',market.currency==='EUR' ? closeLabel+' in EUR.' : closeLabel+' in EUR zum jüngsten verfügbaren EZB-Referenzkurs des jeweiligen Handelstags.'),
      node('p','CNN Fear & Greed liefert Tageswerte zur US-Marktstimmung.'),
      node('p','Growth seit Kauf vergleicht den letzten verfügbaren EUR-Schlusskurs mit dem Ausführungspreis. Die CAGR rechnet dieses Kurswachstum auf ein Jahr um. Dividenden und Gebühren fließen dabei nicht ein.')
    );
    if (market.splits?.length) block.append(node('p','Chart und Performance rechnen veröffentlichte Aktiensplits um. Die angezeigten Stückzahlen und Kaufbeträge stammen aus deiner Liste.'));
    if (hasFair) block.append(
      node('p','KGV beim Kauf = Euro-Ausführungspreis × USD je Euro ÷ Summe der letzten vier bereits am Vortag veröffentlichten verwässerten GAAP-Quartals-EPS. Die historische Referenz ist der Median früherer positiver Tages-KGVs aus höchstens fünf Jahren, mindestens 252 Beobachtungen. Die Fair-Value-Linie ist das damals bekannte TTM-EPS × dieser Median, umgerechnet in EUR. Zeiträume mit negativem EPS bleiben offen.'),
      node('p','Käufe unter der Fair-Value-Linie zählen als Perfect, Käufe auf der Linie als Good und Käufe über der Linie als Not cool. Tage ohne Referenzkurs bleiben ohne Bewertung.')
    );
    if (ticker==='AMD') block.append(node('p','AMDs einmaliger Steuervorteil 2020 und die Abschreibungen nach der Xilinx-Übernahme können historische GAAP-Multiples verzerren.'));
    const sources = [...market.sources,...(market.splits||[]).map(split=>['Aktiensplit · '+showDate(split.date),split.sourceUrl])];
    for (const [label,url] of sources) {
      const li=node('li'), a=node('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';li.append(a);links.append(li);
    }
    block.append(links);
  }

  const tabs=[get('chart-tab'),get('table-tab')];
  function setView(active) {
    for (const tab of tabs) {
      tab.setAttribute('aria-selected',String(active===tab));tab.tabIndex=active===tab?0:-1;
      get(tab.getAttribute('aria-controls')).hidden=active!==tab;
    }
    if (active===tabs[0]) chart?.resize();
  }
  for (const tab of tabs) {
    tab.addEventListener('click',()=>setView(tab));
    tab.addEventListener('keydown',event=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const next=event.key==='Home'?tabs[0]:event.key==='End'?tabs[1]:tabs.find(item=>item!==tab);
      setView(next);next.focus();
    });
  }
  for (const [key,layer] of Object.entries(layers)) layer.addEventListener('click',()=>{
    layer.setAttribute('aria-pressed',String(!layerOn(key)));
    if (key==='buys' && !layerOn(key)) selectBuy();
    drawChart();
  });
  range.addEventListener('change',()=>{
    const preset=range.value;
    setRange(...presetRange(preset,bounds),preset);
  });
  zoomIn.addEventListener('click',()=>zoom(.65));
  zoomOut.addEventListener('click',()=>zoom(1/.65));
  expand.addEventListener('click',()=>{
    const expanded=get('chart-view').classList.toggle('chart-expanded');
    expand.setAttribute('aria-pressed',String(expanded));
    expand.textContent=expanded ? 'Chart verkleinern' : 'Chart vergrößern';
    chart?.resize();
  });
  canvas.addEventListener('wheel',event=>{
    const area=chart?.chartArea;
    if (!area) return;
    const rect=canvas.getBoundingClientRect();
    const x=event.clientX-rect.left, y=event.clientY-rect.top;
    if (x<area.left || x>area.right || y<area.top || y>area.bottom) return;
    event.preventDefault();
    const factor=event.deltaMode===1 ? 16 : event.deltaMode===2 ? rect.height : 1;
    if (event.shiftKey || Math.abs(event.deltaX)>Math.abs(event.deltaY)) {
      pan((event.deltaX||event.deltaY)*factor/(area.right-area.left));
    } else {
      const delta=Math.max(-.5,Math.min(.5,event.deltaY*factor*.0025));
      zoom(Math.exp(delta),(x-area.left)/(area.right-area.left));
    }
  },{passive:false});
  canvas.addEventListener('pointerdown',event=>{
    if (!chart?.chartArea || !event.isPrimary || event.button!==0) return;
    const {left,right,top,bottom}=chart.chartArea;
    const rect=canvas.getBoundingClientRect();
    const x=event.clientX-rect.left, y=event.clientY-rect.top;
    suppressBuyClick=false;
    if (x<left || x>right || y<top || y>bottom) return;
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,width:right-left,view};
  });
  canvas.addEventListener('pointermove',event=>{
    if (drag?.id!==event.pointerId) return;
    const delta=event.clientX-drag.x;
    if (!suppressBuyClick) {
      if (Math.abs(delta)<5 || Math.abs(delta)<Math.abs(event.clientY-drag.y)) return;
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('is-dragging');
      suppressBuyClick=true;
    }
    const [min,max]=drag.view;
    const shift=delta/drag.width*(max-min);
    setRange(min-shift,max-shift);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture','pointerleave']) {
    canvas.addEventListener(type,event=>{
      if (drag?.id!==event.pointerId) return;
      drag=null;
      canvas.classList.remove('is-dragging');
    });
  }
  canvas.addEventListener('keydown',event=>{
    const actions={
      '+':()=>zoom(.65),'=':()=>zoom(.65),'-':()=>zoom(1/.65),
      ArrowLeft:()=>pan(-.2),ArrowRight:()=>pan(.2),Home:()=>setRange(...bounds,'all')
    };
    if (!Object.hasOwn(actions,event.key)) return;
    event.preventDefault();
    actions[event.key]();
  });
  canvas.addEventListener('click',event=>{
    if (!chart || suppressBuyClick) return;
    const points=chart.getElementsAtEventForMode(event,'nearest',{intersect:true},false);
    const dataset=buyDataset(chart), datasetIndex=chart.data.datasets.indexOf(dataset);
    const point=points.find(item=>item.datasetIndex===datasetIndex);
    selectBuy(point ? dataset.data[point.index].id : undefined);
  });
  get('buy-select').addEventListener('change',event=>selectBuy(event.target.value ? Number(event.target.value) : undefined));
  get('rating').addEventListener('click',()=>{
    const trade=trades.find(item=>item.id===activeId);
    if (!trade) return;
    get('manual-rating').value=ratedKeys.includes(trade.key) ? trade.key : '';
    get('manual-comment').value=trade.manual?.comment??'';
    get('reset-rating').hidden=!trade.manual;
    get('rating-dialog').showModal();
  });
  get('rating-form').addEventListener('submit',event=>{
    event.preventDefault();
    const key=get('manual-rating').value;
    if (ratedKeys.includes(key)) updateRating({key,comment:get('manual-comment').value.trim()});
  });
  get('reset-rating').addEventListener('click',()=>updateRating(null));
  get('cancel-rating').addEventListener('click',()=>get('rating-dialog').close());
  get('sort').addEventListener('change',renderTable);
  const form=get('import-form'), bulk=get('import-bulk'), importError=get('import-error');
  const dateField=get('trade-date'), sharesField=get('trade-shares'), priceField=get('trade-price');
  const tradeFields=[dateField,sharesField,priceField];
  const ungrouped=new Intl.NumberFormat('de-DE',{useGrouping:false,maximumSignificantDigits:21});
  const isPositive=value=>Number.isFinite(value)&&value>0;
  for (const field of tradeFields) field.addEventListener('input',()=>{
    field.removeAttribute('aria-invalid');
    importError.hidden=true;
  });
  for (const id of ['open-import','chart-import']) get(id).addEventListener('click',()=>{
    form.reset();
    bulk.open=false;
    if (!chartOnly) get('import-text').value=input;
    importError.hidden=true;
    for (const field of tradeFields) field.removeAttribute('aria-invalid');
    get('import-dialog').showModal();
    dateField.focus();
  });
  get('cancel-import').addEventListener('click',()=>get('import-dialog').close());
  form.addEventListener('submit',event=>{
    event.preventDefault();
    try {
      if (!chartOnly && bulk.open) {
        loadTrades(get('import-text').value);
      } else {
        const date=parseDate(dateField.value), shares=sharesField.valueAsNumber, price=priceField.valueAsNumber;
        const fields=[
          [dateField,Boolean(date),'Bitte ein gültiges Kaufdatum eingeben.'],
          [sharesField,isPositive(shares),'Bitte eine Stückzahl größer als null eingeben.'],
          [priceField,isPositive(price),'Bitte einen Kaufpreis größer als null eingeben.']
        ];
        for (const [field,valid,message] of fields) {
          if (valid) continue;
          field.setAttribute('aria-invalid','true');
          field.focus();
          throw new Error(message);
        }
        const amount=price*shares;
        if (!isPositive(amount)) throw new Error('Bitte Kaufpreis und Stückzahl prüfen.');
        const latestInput=chartOnly ? readStored('buys') ?? input : input;
        const row=[ungrouped.format(price),ungrouped.format(shares),ungrouped.format(amount),date].join(';');
        loadTrades([latestInput.trim(),row].filter(Boolean).join('\n'));
        if (chartOnly) writeStored('buys',input);
        if (!layerOn('buys')) {
          layers.buys.setAttribute('aria-pressed','true');
          drawChart();
        }
        selectBuy(trades.length);
      }
      get('import-dialog').close();
    }
    catch(error){importError.textContent=error.message;importError.hidden=false;}
  });
  try {loadTrades(input);} catch(error) {get('load-error').textContent=error.message;get('load-error').hidden=false;}
  document.fonts.ready.then(()=>chart?.update('none'));
}
