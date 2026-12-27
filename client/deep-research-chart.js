(() => {
  'use strict';

  const metrics = {
    revenue: ['Umsatz'], subscriptionRevenue: ['Abonnementumsatz'], grossProfit: ['Bruttogewinn'], operatingIncome: ['EBIT'], netIncome: ['Gewinn'],
    totalCosts: ['Gesamtkosten'], incomeBeforeTax: ['Ergebnis vor Steuern'], ebitda: ['EBITDA'], operatingCashFlow: ['Operativer Cashflow'],
    freeCashFlow: ['Free Cashflow'], capitalExpenditures: ['Investitionen'],
    capexWithLeases: ['Investitionen inkl. Leasingtilgung'], investingCashFlow: ['Investitionscashflow'],
    financingCashFlow: ['Finanzierungscashflow'], repurchases: ['Aktienrückkäufe'], dividendsPaid: ['Dividenden'],
    longTermDebt: ['Langfristige Schulden', 'money', 'closing'], netDebt: ['Nettoschulden', 'money', 'closing'],
    cashAndEquivalents: ['Liquide Mittel', 'money', 'closing'], workingCapital: ['Working Capital', 'money', 'closing'],
    currentAssets: ['Umlaufvermögen', 'money', 'closing'], currentLiabilities: ['Kurzfristige Verbindlichkeiten', 'money', 'closing'],
    totalAssets: ['Bilanzsumme', 'money', 'closing'], equity: ['Eigenkapital', 'money', 'closing'],
    dilutedEps: ['Verwässertes EPS', 'per-share'], dividendsPerShare: ['Dividende je Aktie', 'per-share'],
    dilutedShares: ['Verwässerte Aktienzahl', 'shares', 'average'], sharesOutstanding: ['Ausstehende Aktien', 'shares', 'closing'],
    grossMarginPct: ['Bruttomarge', 'percent'], operatingMarginPct: ['EBIT-Marge', 'percent'],
    netMarginPct: ['Nettomarge', 'percent'], freeCashFlowMargin: ['Free-Cashflow-Marge', 'percent'],
    roicPct: ['ROIC', 'percent'], returnOnAssetsPct: ['ROA', 'percent'],
    revenueGrowth: ['Umsatzwachstum', 'percent'], earningsGrowth: ['Gewinnwachstum', 'percent'],
    cashConversion: ['Free Cashflow / Gewinn', 'percent'], leverage: ['Nettoschulden / EBITDA', 'multiple']
  };
  const presets = [
    ['Ergebnis', ['revenue', 'operatingIncome', 'netIncome']],
    ['Umsatz und Marge', ['revenue', 'operatingMarginPct']],
    ['Wachstum', ['revenueGrowth', 'earningsGrowth']],
    ['Margen', ['grossMarginPct', 'operatingMarginPct', 'netMarginPct', 'freeCashFlowMargin']],
    ['Cashflow', ['operatingCashFlow', 'freeCashFlow', 'cashConversion']],
    ['Rückkäufe und Dividenden', ['repurchases', 'dividendsPaid']],
    ['Kapitalallokation', ['freeCashFlow', 'capitalExpenditures', 'repurchases', 'dividendsPaid']],
    ['Schulden und EBITDA', ['netDebt', 'ebitda', 'leverage']],
    ['Kapitalrendite', ['roicPct', 'returnOnAssetsPct']],
    ['Je Aktie', ['dilutedEps', 'dividendsPerShare']],
    ['Aktienzahl', ['dilutedShares', 'sharesOutstanding']],
    ['Working Capital', ['workingCapital', 'currentAssets', 'currentLiabilities']]
  ];
  const seriesColors = ['coral', 'mint', 'azure', 'gold', 'lilac', 'cyan', 'lime', 'rose'];
  const dateFormat = new Intl.DateTimeFormat('de-DE', { timeZone:'UTC', dateStyle:'medium' });
  const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits:2 });
  const compact = new Intl.NumberFormat('de-DE', { notation:'compact', maximumFractionDigits:1 });
  const day = value => Date.parse(value + 'T00:00:00Z');
  const valid = value => typeof value === 'number' && Number.isFinite(value);
  const quotient = (numerator, denominator) => valid(numerator) && valid(denominator) && denominator !== 0
    ? numerator / denominator : null;
  const sum = values => values.every(valid) ? values.reduce((total, value) => total + value, 0) : null;
  const pct = (numerator, denominator) => {
    const value = quotient(numerator, denominator);
    return value === null ? null : value * 100;
  };
  const growth = (current, previous) => valid(current) && previous > 0 ? 100 * (current / previous - 1) : null;
  const el = (tag, style = '', value) => {
    const item = document.createElement(tag);
    if (style) item.className = style;
    if (value !== undefined) item.textContent = value;
    return item;
  };
  function button(label, action, style = 'deep-research-action') {
    const item = el('button', style, label);
    item.type = 'button';
    item.addEventListener('click', action);
    return item;
  }
  function select(label, entries, value, action) {
    const control = el('select', 'research-chart-select');
    control.setAttribute('aria-label', label);
    for (const [key, title] of entries) {
      const item = el('option', '', title);
      item.value = key;
      control.append(item);
    }
    control.value = value;
    control.addEventListener('change', () => action(control.value));
    return control;
  }
  function toggles(label, entries, current, onSelect) {
    const group = el('div', 'dashboard-toggle-group research-chart-toggles');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [key, value] of entries) {
      const item = button(value, () => {
        for (const other of group.children) other.setAttribute('aria-pressed', String(other === item));
        onSelect(key);
      }, '');
      item.setAttribute('aria-pressed', String(current === key));
      group.append(item);
    }
    return group;
  }
  function financialRows(filing, interval) {
    const source = interval === 'annual' ? filing?.annual : filing?.quarters;
    const reported = [...(source ?? [])].filter(row => Number.isFinite(day(row.periodEnd))).sort((a,b) => a.periodEnd.localeCompare(b.periodEnd));
    let rows = reported.map(row => ({ ...row, date:row.periodEnd, label:interval === 'annual' ? String(row.year) : row.period }));
    if (interval === 'ttm') {
      const catalogue = metricCatalog(filing);
      rows = rows.flatMap((last,index,all) => {
        const window = all.slice(index - 3, index + 1);
        if (window.length !== 4 || window.some((row,i) => i && (day(row.date) - day(window[i-1].date) < 70*86400000 || day(row.date) - day(window[i-1].date) > 110*86400000))) return [];
        const ttm = { date:last.date, label:'TTM bis ' + last.label };
        for (const key of Object.keys(last)) {
          const field = catalogue[key];
          if (!valid(last[key]) || ['percent','multiple'].includes(field?.[1])) continue;
          const rule = field?.[2];
          if (rule === 'closing' || ['customerLoans','customerDeposits','riskWeightedAssets','contractualServiceMargin','equityAttributable'].includes(key)) ttm[key] = last[key];
          else {
            const total = sum(window.map(row => row[key]));
            ttm[key] = rule === 'average' && total !== null ? total / 4 : total;
          }
        }
        return [ttm];
      });
    }
    return rows.map((row,index) => {
      const prior = rows.slice(0,index).findLast(candidate => {
        const elapsed = day(row.date) - day(candidate.date);
        return elapsed >= 355*86400000 && elapsed <= 375*86400000;
      });
      const grossProfit = row.grossProfit ?? (valid(row.revenue) && valid(row.costOfRevenue) ? row.revenue - row.costOfRevenue : null);
      const ebitda = sum([row.operatingIncome,row.depreciationAndAmortization]);
      const workingCapital = valid(row.currentAssets) && valid(row.currentLiabilities) ? row.currentAssets - row.currentLiabilities : null;
      const cash = valid(row.cashAndEquivalents) ? row.cashAndEquivalents : null;
      const debt = valid(row.totalDebt) ? row.totalDebt : null;
      const netDebt = debt !== null && cash !== null ? debt - cash : null;
      return {
        ...row, grossProfit, ebitda, workingCapital, netDebt, leverage:quotient(netDebt, ebitda),
        grossMarginPct:row.grossMarginPct ?? pct(grossProfit,row.revenue),
        operatingMarginPct:row.operatingMarginPct ?? pct(row.operatingIncome,row.revenue),
        netMarginPct:row.netMarginPct ?? pct(row.netIncome,row.revenue),
        freeCashFlowMargin:pct(row.freeCashFlow,row.revenue),
        cashConversion:pct(row.freeCashFlow,row.netIncome),
        revenueGrowth:growth(row.revenue,prior?.revenue), earningsGrowth:growth(row.netIncome,prior?.netIncome)
      };
    });
  }
  function metricCatalog(filing) {
    const custom = window.TreehouseResearchChartData?.reportMetrics(filing) ?? {};
    const catalog = { ...metrics,...Object.fromEntries(Object.entries(custom).map(([key,{label,unit}])=>[key,[label,unit]])) };
    for (const [key, label] of [['segments','Segment'], ['revenueSources',filing?.revenueSourceLabel ?? 'Produkt'], ['geography','Region']]) {
      (filing?.[key] ?? []).forEach((item,index) => { catalog[key + ':' + index] = [label + ' · ' + item.name, 'money']; });
    }
    return catalog;
  }
  function financialValue(filing,row,key) {
    if (!key.includes(':')) return valid(row[key]) ? row[key] : null;
    const [group,index] = key.split(':');
    if (!valid(row.year)) return null;
    const value = filing[group]?.[Number(index)]?.values?.[row.year];
    return valid(value) ? value : null;
  }
  function forecastRows(filing,key) {
    const guidance = filing?.annualGuidance;
    if (!guidance || !valid(guidance.year)) return null;
    let range = guidance[key];
    const components = key === 'revenue' ? [guidance.nineMonthRevenue,guidance.q4Revenue] :
      key === 'operatingIncome' ? [guidance.nineMonthOperatingIncome,guidance.q4OperatingIncome] : [];
    if (valid(components[0]) && Array.isArray(components[1]) && components[1].every(valid)) {
      range = components[1].map(value => components[0] + value);
    }
    if (!Array.isArray(range) || range.length !== 2 || !range.every(valid)) return null;
    return { date:guidance.periodEnd ?? guidance.year + '-12-31', label:guidance.year + 'E', range, source:guidance.sourceUrl };
  }
  function formatValue(value, unit, currency, short = false) {
    if (!valid(value)) return '—';
    const number = (short ? compact : decimal).format(value);
    if (unit === 'percent') return number + ' %';
    if (unit === 'multiple') return number + '×';
    if (unit === 'money' || unit === 'per-share') return number + ' ' + currency;
    if (unit === 'shares') return number + (short ? '' : ' Aktien');
    return number;
  }
  const normalizedKey = (unit,currency) => unit + (unit === 'money' || unit === 'per-share' ? ':' + currency : '');
  function csvField(value) {
    return '"' + String(value ?? '').replaceAll('"','""') + '"';
  }
  function downloadCsv(series,ticker) {
    const rows = [['Ticker','Kennzahl','Datum','Wert','Einheit','Währung','Typ']];
    for (const item of series) for (const point of item.points) {
      rows.push([item.ticker,item.label,point.date,point.value,item.unit,item.currency,item.estimate ? 'Ausblick' : 'Historisch']);
    }
    const text = '\ufeff' + rows.map(row => row.map(csvField).join(';')).join('\r\n');
    const href = URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
    const link = el('a');
    link.href = href;
    link.download = ticker + '-charting.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(href),1000);
  }
  function draw(canvas, series) {
    const Chart = window.Chart;
    if (!Chart) return null;
    const color = key => getComputedStyle(canvas).getPropertyValue('--research-chart-' + key).trim();
    const axisText = getComputedStyle(canvas).color;
    const font = getComputedStyle(canvas).fontFamily;
    const keys = [...new Set(series.map(item => normalizedKey(item.unit,item.currency)))];
    const datasets = series.map(item => {
      const axis = keys.indexOf(normalizedKey(item.unit,item.currency));
      const paint = color(seriesColors[item.color % seriesColors.length]);
      const common = {label:item.label,data:item.points.map(row => ({x:day(row.date),y:row.value})),
        yAxisID:'scale' + axis, borderColor:paint, backgroundColor:paint,
        pointHoverRadius:5, pointStyle:item.estimate ? 'triangle' : 'circle',
        pointRadius:item.estimate ? 5 : item.points.length > 100 ? 0 : 3, borderWidth:2,
        borderDash:item.estimate ? [4,4] : undefined, type:item.type, spanGaps:false};
      return item.type === 'bar' ? {...common, borderWidth:0, maxBarThickness:34} : common;
    });
    const dateLabels = new Map(series.flatMap(item => item.points.map(row => [day(row.date),row.label ?? dateFormat.format(day(row.date))])));
    const dates = [...dateLabels.keys()].sort((a,b)=>a-b);
    const shortPeriod = dates.at(-1)-dates[0]<=90*86400000;
    const axisDate = new Intl.DateTimeFormat('de-DE',{timeZone:'UTC',month:'short',...(shortPeriod ? {day:'numeric'} : {year:'2-digit'})});
    const scales = { x:{type:'linear', bounds:'data', grid:{display:false},
      afterBuildTicks:axis=>{
        const count = Math.min(dates.length,7);
        axis.ticks = Array.from({length:count},(_,index)=>({value:dates[count===1 ? 0 : Math.round(index*(dates.length-1)/(count-1))]}));
      },ticks:{maxTicksLimit:7, color:axisText,font:{family:font,size:11},
        callback:value=>series[0].isPrice ? axisDate.format(value) : dateLabels.get(value) ?? axisDate.format(value)}} };
    for (const [i,key] of keys.entries()) {
      const item = series.find(seriesItem => normalizedKey(seriesItem.unit,seriesItem.currency) === key);
      scales['scale'+i] = {position:i % 2 ? 'right' : 'left', grid:{color:color('grid'),drawOnChartArea:i===0},
        ticks:{color:axisText,maxTicksLimit:5,font:{family:font,size:11},
          callback:value=>formatValue(value,item.unit,item.currency,true)}};
    }
    const chart = new Chart(canvas,{type:'line',data:{datasets},options:{
      responsive:true,maintainAspectRatio:false,animation:false,resizeDelay:40,
      interaction:{mode:'nearest',axis:'x',intersect:false},scales,
      plugins:{legend:{display:false},tooltip:{
        backgroundColor:color('tip'),titleColor:color('tip-text'),bodyColor:color('tip-text'),
        callbacks:{title:items=>dateLabels.get(items[0]?.parsed.x) ?? '',
          label:item=>{const entry = series[item.datasetIndex];return entry.label + '  ' +
            formatValue(item.parsed.y,entry.unit,entry.currency,entry.unit==='money');}}
      }}
    }});
    let keyDate = -1;
    const ordered = dates;
    canvas.addEventListener('keydown',event => {
      if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
      event.preventDefault();
      keyDate = event.key === 'Home' ? 0 : event.key === 'End' ? ordered.length-1 :
        Math.max(0,Math.min(ordered.length-1,keyDate+(event.key === 'ArrowRight' ? 1 : -1)));
      const active = datasets.flatMap((dataset,datasetIndex)=>{
        const index = dataset.data.findIndex(point=>point.x===ordered[keyDate]);
        return index < 0 ? [] : [{datasetIndex,index}];
      });
      const first = active[0];
      const coordinates = first && chart.getDatasetMeta(first.datasetIndex).data[first.index];
      if (!coordinates) return;
      chart.setActiveElements(active);
      chart.tooltip.setActiveElements(active,{x:coordinates.x,y:coordinates.y});
      chart.update('none');
      canvas.parentElement.querySelector('.research-chart-readout').textContent =
        [dateLabels.get(ordered[keyDate]), ...active.map(({datasetIndex,index})=>{
          const item = series[datasetIndex];
          return item.label + ' ' + formatValue(datasets[datasetIndex].data[index].y,item.unit,item.currency,item.unit==='money');
        })].join(' · ');
    });
    return chart;
  }
  const cleanups = new WeakMap();

  function render({stock,holdings=[],project,financials,fxRate}) {
    const source = window.TreehouseResearchChartData;
    const host = el('div','research-chart');
    const availablePeers = [...new Map(holdings.filter(item=>item.ticker!==stock.ticker).map(item=>[item.ticker,item])).values()]
      .sort((a,b)=>a.name.localeCompare(b.name,'de'));
    const peerIndex = new Map(availablePeers.map(item=>[item.ticker,item]));
    const actions = el('div','research-chart-actions');
    const searchPanel = el('div','research-chart-controls');
    const metricPanel = el('div','research-chart-controls');
    const chips = el('div','research-chart-series');
    const comparePanel = el('div','research-chart-compare');
    const display = el('div','research-chart-display');
    const note = el('p','research-chart-note deep-research-muted');
    const message = el('p','deep-research-muted');
    message.setAttribute('role','status');
    note.hidden = true;
    const bounds = el('div','research-chart-range');
    const sourceList = el('div','research-chart-sources deep-research-muted');
    const tables = el('div','research-chart-data');
    const controller = new AbortController();
    const priceLoads = new Map();
    const filingLoads = new Map();
    const pending = new Set();
    const failed = new Set();
    const filings = new Map([[stock.ticker,financials ?? null]]);
    const prices = new Map();
    const initial = () => {
      const history = financials?.annual?.length || financials?.quarters?.length;
      const custom = Object.keys(window.TreehouseResearchChartData?.reportMetrics(financials) ?? {});
      const latest = (financials?.annual?.at(-1) ?? financials?.quarters?.at(-1)) ?? {};
      const headline = ['revenue','operatingIncome','netIncome'];
      const preferred = headline.every(key=>valid(latest[key])) ? headline : [...custom,...headline,'incomeBeforeTax','dilutedEps'];
      const keys = [...new Set(preferred)].filter(key=>valid(latest[key])).slice(0,3);
      return {mode:history?'financials':'price',interval:financials?.annual?.length?'annual':'quarter',
        years:'5',range:'1y', view:'combined',priceType:'line',keys:keys.length?keys:['revenue','operatingIncome','netIncome'],
        peers:[],estimates:false,bounds:null,formula:null,overrides:{}};
    };
    const key = 'treehouse-chart:' + project + ':' + stock.ticker;
    let settings = initial();
    const safeSettings = raw => {
      const next = initial();
      if (!raw || typeof raw !== 'object') return next;
      for (const [field,options] of Object.entries({
        mode:['price','financials'],interval:['annual','quarter','ttm'],years:['5','10','20','max'],
        range:['1d','1w','1m','3m','6m','ytd','1y','3y','5y','10y','max'],view:['combined','separate'],priceType:['line','bar']
      })) if (options.includes(raw[field])) next[field] = raw[field];
      if (financials?.fund) next.mode='price';
      next.peers = [...new Set(Array.isArray(raw.peers) ? raw.peers.filter(item=>peerIndex.has(item)) : [])].slice(0,4);
      const catalog = metricCatalog(financials);
      if (Array.isArray(raw.keys) && raw.keys.length) next.keys = [...new Set(raw.keys.filter(item=>Object.hasOwn(catalog,item)))].slice(0,8);
      next.estimates = raw.estimates === true;
      if (Array.isArray(raw.bounds) && raw.bounds.length===2 && raw.bounds.every(item=>typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item))) next.bounds = raw.bounds;
      if (raw.formula && Object.hasOwn(catalog,raw.formula.left) && Object.hasOwn(catalog,raw.formula.right) && ['+','−','÷','%'].includes(raw.formula.op)) next.formula = raw.formula;
      for (const id of next.keys) if (raw.overrides?.[id] === 'bar') next.overrides[id] = 'bar';
      return next;
    };
    try {
      const shared = new URLSearchParams(location.hash.slice(1)).get('chart');
      settings = safeSettings(JSON.parse(shared || localStorage.getItem(key) || 'null'));
    } catch (_) {}

    let charts = [];
    let records = [];
    let stopped = false;
    let expanded = false;
    let lastDateSet = [];

    function paintStatus() {
      const hasData = records.length > 0;
      const selectedStockData = settings.mode === 'financials' ? filings : prices;
      const missing = settings.peers.filter(ticker=>selectedStockData.has(ticker) && !records.some(item=>item.ticker===ticker));
      let text = '';
      if (pending.size) text = 'Chartdaten werden geladen …';
      else if (!hasData) text = settings.mode === 'price' && settings.peers.length
        ? 'Für diesen Zeitraum liegen keine vergleichbaren EUR-Kurse vor.'
        : settings.mode === 'financials' ? 'Für diese Auswahl liegen keine vergleichbaren Abschlussdaten vor.' : 'Für diese Auswahl liegen keine EUR-Kurse vor.';
      else if (missing.length) text = 'Keine passenden Daten für ' + missing.join(', ') + '.';
      if (failed.size && !text) text = 'Ein Teil der Chartdaten konnte nicht geladen werden.';
      message.textContent = text;
      message.hidden = !text;
    }

    function startLoad(item,mode) {
      const isPrice = mode === 'price';
      const map = isPrice ? priceLoads : filingLoads;
      if (map.has(item.ticker) || !source) return;
      const token = mode + ':' + item.ticker;
      const result = Promise.resolve().then(()=>isPrice ? source.load(item,{fxRate,signal:controller.signal}) :
        (source.chartFinancials ?? source.financials)(item,{signal:controller.signal}));
      pending.add(token);
      map.set(item.ticker,result);
      const cache = isPrice ? prices : filings;
      result.then(data=>cache.set(item.ticker,data ?? cache.get(item.ticker) ?? null)).catch(()=>{
        failed.add(token);
        if (!cache.has(item.ticker)) cache.set(item.ticker,null);
      }).finally(()=>{
        pending.delete(token);
        if (!stopped) update();
      });
    }

    function formulaDefinition() {
      const catalog = metricCatalog(filings.get(stock.ticker));
      const formula = settings.formula;
      if (!formula) return null;
      const left = catalog[formula.left], right = catalog[formula.right];
      if (!left || !right || (left[1] ?? 'money') !== (right[1] ?? 'money')) return null;
      return { ...formula,label:left[0] + ' ' + formula.op + ' ' + right[0],
        unit:formula.op === '%' ? 'percent' : formula.op === '÷' ? 'multiple' : left[1] ?? 'money' };
    }
    function fundamentalSeries() {
      const output = [];
      const links = [];
      const itemTickers = [stock.ticker,...settings.peers];
      if (!filings.get(stock.ticker)) return {series:output,links};
      const custom = formulaDefinition();
      const formatter = itemTickers.length > 1 ? (caption,ticker) => caption + ' · ' + ticker : caption => caption;
      for (const ticker of itemTickers) {
        const filing = filings.get(ticker);
        if (!filing) continue;
        const rows = financialRows(filing,settings.interval);
        const limit = settings.years==='max' ? rows.length : Number(settings.years) * (settings.interval==='annual'?1:4);
        const catalog = metricCatalog(filing);
        const comparable = keys => ticker === stock.ticker || keys.every(id=>!id.includes(':'));
        const ids = settings.keys.filter(id=>catalog[id] && comparable([id]));
        const currency = filing.currency;
        for (const [index,id] of ids.entries()) {
          const [label,unit='money'] = catalog[id];
          if (ticker !== stock.ticker && (unit==='money' || unit==='per-share') && currency !== filings.get(stock.ticker).currency) continue;
          const points = rows.slice(-limit).flatMap(row=>{
            const value = financialValue(filing,row,id);
            return valid(value) ? [{ date:row.date, label:row.label, value }] : [];
          });
          const item = {ticker,metric:id,label:formatter(label,ticker),unit,currency,points,type:settings.overrides[id] ?? 'line',color:index + itemTickers.indexOf(ticker)*3};
          if (points.length) output.push(item);
          if (!settings.estimates || settings.interval !== 'annual') continue;
          const projected = forecastRows(filing,id);
          if (projected && !points.some(point=>point.date===projected.date)) {
            for (const [index,value] of projected.range.entries()) {
              output.push({...item,label:item.label + (index ? ' · Ausblick bis' : ' · Ausblick ab'),
                type:'line',estimate:true,points:[{...projected,value}]});
            }
            if (projected.source) links.push([ticker + ' · Ausblick',projected.source]);
          }
        }
        const comparableFormula = ticker===stock.ticker || currency===filings.get(stock.ticker).currency ||
          !['money','per-share'].includes(custom?.unit);
        if (custom && comparableFormula && comparable([custom.left,custom.right])) {
          const points = rows.slice(-limit).flatMap(row=>{
            const left = financialValue(filing,row,custom.left), right = financialValue(filing,row,custom.right);
            const value = custom.op==='÷' ? quotient(left,right) : custom.op==='%' ? pct(left,right) :
              !valid(left) || !valid(right) ? null : custom.op==='+' ? left+right : left-right;
            return valid(value) ? [{date:row.date,label:row.label,value}] : [];
          });
          if (points.length) output.push({ticker,metric:'formula',label:formatter(custom.label,ticker),unit:custom.unit,currency,
            points,type:'line',color:seriesColors.length-1});
        }
        const reports = Array.isArray(filing.sources) ? filing.sources : [filing.sources];
        for (const report of reports) if (report?.url) links.push([report.label || ticker + ' · Geschäftsbericht',report.url]);
      }
      return {series:output,links};
    }
    function priceSeries(rangeBounds) {
      const matching = [stock.ticker,...settings.peers].map(ticker=>prices.get(ticker)).filter(item=>item?.rows?.length);
      if (!matching.length || matching[0].ticker !== stock.ticker) return {series:[],links:[]};
      const normalizing = settings.peers.length > 0;
      const view = source.view(matching,{range:settings.range,normalized:normalizing,from:rangeBounds?.[0],through:rangeBounds?.[1]});
      return {series:(view?.series ?? []).map((item,index)=>({ticker:item.ticker,label:item.ticker,isPrice:true,unit:normalizing?'percent':'money',
        currency:item.currency,points:item.rows,type:settings.priceType,color:index})),links:matching.flatMap(item=>item.sources ?? [])};
    }
    const exportButton = button('CSV exportieren',()=>downloadCsv(records,stock.ticker));
    const shareButton = button('Link kopieren',async()=>{
      const url = new URL(location.href);
      url.hash = new URLSearchParams({chart:JSON.stringify(settings)}).toString();
      try {
        await navigator.clipboard.writeText(url.href);
        actionMessage.textContent = 'Chart-Link kopiert.';
      } catch (_) {
        actionMessage.textContent = 'Der Browser hat den Zugriff auf die Zwischenablage abgelehnt.';
      }
    });
    const saveButton = button('Speichern',()=>{
      try {
        localStorage.setItem(key,JSON.stringify(settings));
        actionMessage.textContent = 'Ansicht gespeichert.';
      } catch (_) {
        actionMessage.textContent = 'Die Ansicht konnte in diesem Browser nicht gespeichert werden.';
      }
    });
    const resetButton = button('Zurücksetzen',()=>{
      settings = initial();
      try { localStorage.removeItem(key); } catch (_) {}
      const url = new URL(location.href);
      if (new URLSearchParams(url.hash.slice(1)).has('chart')) {
        url.hash = '';
        history.replaceState(history.state,'',url);
      }
      actionMessage.textContent = 'Standardansicht wiederhergestellt.';
      controls();
      update();
    });
    const expandButton = button('Vollbild',()=>{
      if (document.fullscreenElement===host) {
        document.exitFullscreen().catch(()=>{});
      } else if (expanded) {
        endExpanded();
      } else if (host.requestFullscreen) {
        host.requestFullscreen().catch(()=>{
          expanded = true;
          host.classList.add('is-expanded');
          expandButton.textContent = 'Vollbild schließen';
          drawCharts();
        });
      }
    });
    const actionMessage = el('span','deep-research-muted research-chart-action-message');
    actionMessage.setAttribute('role','status');

    function endExpanded() {
      expanded = false;
      host.classList.remove('is-expanded');
      expandButton.textContent = 'Vollbild';
      drawCharts();
    }
    const onFullscreen = () => { expandButton.textContent = document.fullscreenElement === host ? 'Vollbild schließen' : 'Vollbild'; };
    document.addEventListener('fullscreenchange',onFullscreen);
    host.addEventListener('keydown',event=>{ if (event.key === 'Escape' && expanded) endExpanded(); });
    actions.append(exportButton,expandButton,shareButton,saveButton,resetButton,actionMessage);

    function change(next, resetBounds = true) {
      const current = document.activeElement;
      const label = current?.getAttribute('aria-label');
      const buttonText = current?.tagName==='BUTTON' ? current.textContent : null;
      const group = current?.parentElement?.getAttribute('aria-label');
      Object.assign(settings,next);
      if (resetBounds) settings.bounds = null;
      controls();
      update();
      if (label || buttonText) {
        [...host.querySelectorAll('button,select')].find(item=>
          label ? item.getAttribute('aria-label')===label : item.textContent===buttonText &&
            item.parentElement?.getAttribute('aria-label')===group)?.focus({preventScroll:true});
      }
    }
    function renderComparison() {
      const field = el('input','research-chart-compare-input');
      const list = el('div','research-chart-compare-options');
      const selected = el('div','research-chart-peers');
      const box = el('div','research-chart-compare-search');
      const inputId = 'research-chart-compare-' + stock.ticker;
      list.id = inputId + '-results';
      list.hidden = true;
      list.setAttribute('role','listbox');
      field.id = inputId;
      field.type = 'search';
      field.placeholder = 'Name oder Ticker';
      field.setAttribute('aria-controls',list.id);
      field.setAttribute('role','combobox');
      field.setAttribute('aria-autocomplete','list');
      field.setAttribute('aria-expanded','false');
      field.autocomplete = 'off';
      const label = el('label','deep-research-muted','Aktien vergleichen');
      label.htmlFor = field.id;
      const hide = () => {
        list.hidden = true;
        field.setAttribute('aria-expanded','false');
      };
      function renderOptions() {
        const query = field.value.trim().toLocaleLowerCase('de');
        const matches = availablePeers.filter(item=>!settings.peers.includes(item.ticker) &&
          (item.name.toLocaleLowerCase('de').includes(query) || item.ticker.toLowerCase().includes(query)));
        list.replaceChildren(...matches.map(item=>{
          const option = button(item.name + ' · ' + item.ticker,()=>{
            change({peers:[...settings.peers,item.ticker]});
            const next = host.querySelector('.research-chart-compare-input');
            if (next && !next.disabled) next.focus({preventScroll:true});
          },'research-chart-compare-option');
          option.setAttribute('role','option');
          option.setAttribute('aria-selected','false');
          return option;
        }));
        if (!matches.length) {
          const empty = el('span','deep-research-muted','Keine passende Position.');
          empty.setAttribute('role','option');
          empty.setAttribute('aria-disabled','true');
          list.append(empty);
        }
        list.hidden = false;
        field.setAttribute('aria-expanded','true');
      }
      field.addEventListener('input',renderOptions);
      field.addEventListener('focus',renderOptions);
      field.addEventListener('keydown',event=>{
        if (event.key==='ArrowDown' && !list.hidden) {event.preventDefault();list.querySelector('button')?.focus();}
        if (event.key==='Escape') hide();
        if (event.key==='Enter' && !list.hidden) {event.preventDefault();list.querySelector('button')?.click();}
      });
      list.addEventListener('keydown',event=>{
        if (event.key==='Escape') {event.preventDefault();field.focus();hide();return;}
        if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        const choices = [...list.querySelectorAll('button')];
        const index = choices.indexOf(event.target) + (event.key==='ArrowDown' ? 1 : -1);
        if (index<0) field.focus();
        else choices[index]?.focus();
      });
      box.addEventListener('focusout',event=>{if (!box.contains(event.relatedTarget)) hide();});
      for (const ticker of settings.peers) {
        const item = button(ticker + ' ×',()=>change({peers:settings.peers.filter(value=>value!==ticker)}),'research-chart-chip');
        item.setAttribute('aria-label',ticker + ' aus Vergleich entfernen');
        selected.append(item);
      }
      field.disabled = settings.peers.length >= 4 || !availablePeers.length;
      if (field.disabled) field.placeholder = settings.peers.length >= 4 ? 'Vier Vergleiche ausgewählt' : 'Keine Vergleichsposition vorhanden';
      box.append(field,list);
      comparePanel.replaceChildren(label,box,selected);
    }
    function renderMetrics() {
      metricPanel.replaceChildren();
      chips.replaceChildren();
      if (settings.mode!=='financials') return;
      const filing = filings.get(stock.ticker);
      const catalog = metricCatalog(filing);
      const rows = financialRows(filing,settings.interval);
      const keys = Object.keys(catalog).filter(id=>rows.some(row=>valid(financialValue(filing,row,id))) ||
        settings.interval==='annual' && settings.estimates && forecastRows(filing,id));
      const breakdowns = [['Segmente','segments'],['Produkte / Umsatzarten','revenueSources'],['Regionen','geography']]
        .map(([name,type])=>[name,keys.filter(id=>id.startsWith(type+':'))]);
      const availablePresets = [...presets, ...breakdowns].map(([label,ids])=>[label,ids.filter(id=>keys.includes(id))]).filter(([,ids])=>ids.length);
      const activePreset = availablePresets.findIndex(([,items])=>items.length===settings.keys.length &&
        items.every((item,index)=>item===settings.keys[index]));
      const preset = select('Chart-Preset',[['','Preset auswählen'],...availablePresets.map(([label],index)=>[String(index),label])],
        activePreset<0 ? '' : String(activePreset),
        index=>{ if (index!=='') change({ keys:availablePresets[Number(index)][1].slice(0,8),formula:null,overrides:{} },false); });
      const additions = keys.filter(id=>!settings.keys.includes(id));
      const addMetric = select('Kennzahl hinzufügen',[['','Kennzahl hinzufügen'],...additions.map(id=>[id,catalog[id][0]])],'',
        id=>{if (id && settings.keys.length<8) change({keys:[...settings.keys,id]},false);});
      const addLabel = el('span','deep-research-muted','Kennzahlen');
      if (availablePresets.length) metricPanel.append(addLabel,preset);
      if (additions.length && settings.keys.length<8) metricPanel.append(addMetric);
      for (const id of settings.keys) {
        if (!catalog[id] || !keys.includes(id)) continue;
        const row = el('div','research-chart-series-control');
        const name = el('span','',catalog[id][0]);
        const chartType = select('Darstellung für ' + catalog[id][0],[['line','Linie'],['bar','Säulen']],settings.overrides[id] ?? 'line',type=>
          change({overrides:{...settings.overrides,[id]:type}},false));
        const remove = button('×',()=>change({keys:settings.keys.filter(value=>value!==id)},false),'research-chart-series-remove');
        remove.setAttribute('aria-label',catalog[id][0] + ' entfernen');
        row.append(name,chartType,remove);
        chips.append(row);
      }
      if (keys.length>1) {
        const editor = el('details','research-chart-formula');
        const summary = el('summary','',settings.formula ? 'Eigene Kennzahl bearbeiten' : 'Eigene Kennzahl');
        const options = keys.map(id=>[id,catalog[id][0]]);
        const left = select('Erste Kennzahl',options,settings.formula?.left ?? keys[0],()=>{});
        const op = select('Rechenoperation',[['+','+'],['−','−'],['÷','÷'],['%','Anteil (%)']],settings.formula?.op ?? '÷',()=>{});
        const right = select('Zweite Kennzahl',options,settings.formula?.right ?? keys[1],()=>{});
        const formulaError = el('span','deep-research-muted');
        formulaError.setAttribute('role','status');
        const form = el('div','research-chart-controls');
        form.append(left,op,right,button('Anwenden',()=>{
          if ((catalog[left.value]?.[1] ?? 'money') !== (catalog[right.value]?.[1] ?? 'money')) {
            formulaError.textContent = 'Wähle zwei Kennzahlen mit derselben Einheit.';
            return;
          }
          change({formula:{left:left.value,right:right.value,op:op.value}},false);
        }),formulaError);
        if (settings.formula) form.append(button('Entfernen',()=>change({formula:null},false)));
        editor.append(summary,form);
        metricPanel.append(editor);
      }
    }
    function controls() {
      searchPanel.replaceChildren();
      if (!financials?.fund) searchPanel.append(
        toggles('Chart-Daten',[['financials','Fundamentaldaten'],['price','Aktienkurs']],settings.mode, mode=>{
          const report = filings.get(stock.ticker);
          if (mode === 'financials' && report?.partial && report.quarters?.length) {
            change({mode,interval:'quarter',keys:['dilutedEps']});
          } else change({mode});
        })
      );
      if (settings.mode==='financials') {
        const report = filings.get(stock.ticker);
        const cumulative = window.TreehouseResearchChartData?.interimPeriods(report);
        const periods = [['annual','Jahre'],['quarter',cumulative?'Zwischenberichte':'Quartale']];
        if (!cumulative) periods.push(['ttm','TTM']);
        if (cumulative && settings.interval==='ttm') settings.interval='quarter';
        searchPanel.append(
          toggles('Berichtsperiode',periods,settings.interval,interval=>change({interval})),
          toggles('Jahreszeitraum',[['5','5J'],['10','10J'],['20','20J'],['max','MAX']],settings.years,years=>change({years})),
          toggles('Diagramme',[['combined','Kombiniert'],['separate','Getrennt']],settings.view,view=>change({view},false))
        );
        if (settings.interval==='annual' && filings.get(stock.ticker)?.annualGuidance) {
          const label = el('label','research-chart-check deep-research-muted');
          const input = el('input');
          input.type = 'checkbox';
          input.checked = settings.estimates;
          input.addEventListener('change',()=>change({estimates:input.checked}));
          label.append(input, 'Unternehmensausblick');
          searchPanel.append(label);
        }
      } else {
        searchPanel.append(toggles('Kurszeitraum',[['1d','1T'],['1w','1W'],['1m','1M'],['3m','3M'],['6m','6M'],['ytd','YTD'],['1y','1J'],
          ['3y','3J'],['5y','5J'],['10y','10J'],['max','MAX']],settings.range,range=>change({range})),
          toggles('Kursdarstellung',[['line','Linie'],['bar','Säulen']],settings.priceType,priceType=>change({priceType},false)));
      }
      renderComparison();
      renderMetrics();
    }

    function drawCharts() {
      for (const chart of charts) chart?.destroy();
      charts = [];
      display.replaceChildren();
      if (!records.length) return;
      const separated = settings.mode==='financials' && settings.view==='separate';
      const panels = new Map();
      const partitionUnits = new Set(records.map(item=>normalizedKey(item.unit,item.currency))).size>2;
      for (const item of records) {
        const id = separated ? item.metric : partitionUnits ? normalizedKey(item.unit,item.currency) : 'all';
        if (!panels.has(id)) panels.set(id,[]);
        panels.get(id).push(item);
      }
      for (const [id,items] of panels) {
        const pane = el('div','research-chart-pane');
        const legend = el('ul','research-chart-legend');
        for (const item of items) {
          const legendItem = el('li');
          const dot = el('span',item.estimate ? 'is-forecast' : '');
          dot.style.color = 'var(--research-chart-' + seriesColors[item.color%seriesColors.length] + ')';
          legendItem.append(dot,item.label);
          legend.append(legendItem);
        }
        const canvas = el('canvas');
        canvas.tabIndex = 0;
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',(id === 'all' ? 'Chart für ' + stock.name : items[0].label) + '. Pfeiltasten zeigen einzelne Datenpunkte.');
        const readout = el('span','sr-only research-chart-readout');
        readout.setAttribute('aria-live','polite');
        const viewport = el('div','research-chart-viewport');
        viewport.append(canvas,readout);
        pane.append(legend,viewport);
        display.append(pane);
        try {
          const chart = draw(canvas,items);
          if (chart) charts.push(chart);
          else viewport.replaceChildren(el('p','deep-research-muted','Diagramm nicht verfügbar. Werte stehen in der Datentabelle.'));
        } catch (_) {
          window.Chart?.getChart(canvas)?.destroy();
          viewport.replaceChildren(el('p','deep-research-muted','Diagramm nicht verfügbar. Werte stehen in der Datentabelle.'));
        }
      }
    }
    function renderTable() {
      if (!records.length) {tables.replaceChildren();return;}
      const detail = el('details');
      detail.append(el('summary','','Chartdaten anzeigen'));
      detail.addEventListener('toggle',()=>{
        if (!detail.open || detail.childElementCount>1) return;
        const scroller = el('div','deep-research-table-scroll');
        scroller.setAttribute('aria-label','Wertetabelle zum Chart');
        scroller.setAttribute('role','region');
        scroller.tabIndex = 0;
        const table = el('table');
        const head = el('thead');
        const header = el('tr');
        for(const label of ['Datum','Ticker','Kennzahl','Wert']){
          const item = el('th','',label);
          item.scope = 'col';
          header.append(item);
        }
        head.append(header);
        const body = el('tbody');
        for(const item of records) for(const point of item.points.slice().reverse()){
          const row = el('tr');
          row.append(el('td','',point.label ?? dateFormat.format(day(point.date))),el('td','',item.ticker),el('td','',item.label),
            el('td','',formatValue(point.value,item.unit,item.currency)));
          body.append(row);
        }
        table.append(head,body);
        scroller.append(table);
        detail.append(scroller);
      });
      tables.replaceChildren(detail);
    }
    function renderBounds() {
      bounds.replaceChildren();
      if (lastDateSet.length<3) return;
      const legend = el('span','deep-research-muted','Zeitraum eingrenzen');
      const [from,through] = settings.bounds ?? [lastDateSet[0],lastDateSet.at(-1)];
      const left = el('input');
      const right = el('input');
      for(const [item,label,start] of [[left,'Von',from],[right,'Bis',through]]){
        const wrap = el('label','deep-research-muted');
        const text = el('span','',label + ' ' + dateFormat.format(day(start)));
        item.type = 'range';
        item.min = '0';
        item.max = String(lastDateSet.length-1);
        item.value = String(Math.max(0,lastDateSet.indexOf(start)));
        item.setAttribute('aria-label',label);
        item.setAttribute('aria-valuetext',dateFormat.format(day(start)));
        item.addEventListener('input',()=>{
          if (item===left && Number(left.value)>=Number(right.value)) left.value = String(Number(right.value)-1);
          if (item===right && Number(right.value)<=Number(left.value)) right.value = String(Number(left.value)+1);
          const date = lastDateSet[Number(item.value)];
          text.textContent = label + ' ' + dateFormat.format(day(date));
          item.setAttribute('aria-valuetext',dateFormat.format(day(date)));
        });
        item.addEventListener('change',()=>{
          settings.bounds = [lastDateSet[Number(left.value)],lastDateSet[Number(right.value)]];
          update(false);
        });
        wrap.append(text,item);
        bounds.append(wrap);
      }
      bounds.prepend(legend);
    }
    function renderSources(links) {
      const named = new Map(links.map(([label,url])=>[url,label]));
      sourceList.replaceChildren();
      for (const [url,label] of named) {
        if (!/^https?:\/\//i.test(url)) continue;
        const a = el('a','',label);
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        sourceList.append(a);
      }
    }
    function update(resetBounds = true) {
      for (const item of [stock,...settings.peers.map(ticker=>peerIndex.get(ticker)).filter(Boolean)]) startLoad(item,settings.mode);
      const primary = filings.get(stock.ticker);
      if (settings.mode==='financials' && primary?.partial && settings.interval==='annual' && settings.keys.every(id=>id!=='dilutedEps')) {
        settings.interval = 'quarter';
        settings.keys = ['dilutedEps'];
        controls();
      }
      const result = settings.mode==='price' ? priceSeries(null) : fundamentalSeries();
      lastDateSet = [...new Set(result.series.flatMap(item=>item.points.map(point=>point.date)))].sort();
      const boundsValue = settings.bounds?.every(value=>lastDateSet.includes(value)) ? settings.bounds : null;
      if (!boundsValue) settings.bounds = null;
      records = boundsValue && settings.mode==='price' ? priceSeries(boundsValue).series :
        boundsValue ? result.series.map(item=>({...item,points:item.points.filter(point=>point.date>=boundsValue[0]&&point.date<=boundsValue[1])})).filter(item=>item.points.length) : result.series;
      if (settings.mode==='financials') renderMetrics();
      const describesTtmEps = settings.mode==='financials' && settings.interval==='ttm' &&
        records.some(item=>item.metric==='dilutedEps');
      note.hidden = !records.length || settings.mode!=='price' && !describesTtmEps;
      note.textContent = describesTtmEps ? 'Das TTM-EPS ist die Summe der vier Quartalswerte.' :
        settings.peers.length ? 'Kursveränderung in EUR ab dem ersten gemeinsamen Handelstag.' :
        (prices.get(stock.ticker)?.basis ?? 'Schlusskurse in EUR.');
      paintStatus();
      exportButton.disabled = !records.length;
      if (resetBounds) renderBounds();
      renderSources(result.links);
      drawCharts();
      renderTable();
    }

    host.append(searchPanel,comparePanel,metricPanel,chips,note,message,display,bounds,actions,tables,sourceList);
    const observer = new MutationObserver(changes=>{
      if (!host.isConnected) {cleanups.get(host)?.();return;}
      if (changes.some(change=>change.type==='attributes')) drawCharts();
    });
    cleanups.set(host,()=>{
      stopped = true;
      controller.abort();
      observer.disconnect();
      document.removeEventListener('fullscreenchange',onFullscreen);
      for (const chart of charts) chart?.destroy();
      cleanups.delete(host);
    });
    queueMicrotask(()=>{
      if (!host.isConnected || stopped) return;
      observer.observe(host.closest('#deep-research-content') ?? host.parentElement,{childList:true});
      observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
      controls();
      update();
    });
    return host;
  }

  window.TreehouseResearchCharting = {render,dispose:host=>cleanups.get(host)?.()};
})();
