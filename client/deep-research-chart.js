(() => {
  'use strict';

  const metrics = {
    revenue: ['Umsatz'], subscriptionRevenue: ['Abonnementumsatz'], grossProfit: ['Bruttogewinn'], operatingIncome: ['EBIT'], netIncome: ['Gewinn'],
    totalCosts: ['Gesamtkosten'], incomeBeforeTax: ['Ergebnis vor Steuern'], ebitda: ['EBITDA'], operatingCashFlow: ['Operativer Cashflow'],
    costOfRevenue: ['Umsatzkosten'], depreciationAndAmortization: ['Abschreibungen'],
    freeCashFlow: ['Free Cashflow'], capitalExpenditures: ['Investitionen'],
    capexWithLeases: ['Investitionen inkl. Leasingtilgung'], investingCashFlow: ['Investitionscashflow'],
    financingCashFlow: ['Finanzierungscashflow'], repurchases: ['Aktienrückkäufe'], dividendsPaid: ['Dividenden'],
    totalDebt: ['Gesamtschulden', 'money', 'closing'], longTermDebt: ['Langfristige Schulden', 'money', 'closing'], netDebt: ['Nettoschulden', 'money', 'closing'],
    cashAndEquivalents: ['Liquide Mittel', 'money', 'closing'], workingCapital: ['Working Capital', 'money', 'closing'],
    currentAssets: ['Umlaufvermögen', 'money', 'closing'], currentLiabilities: ['Kurzfristige Verbindlichkeiten', 'money', 'closing'],
    totalAssets: ['Bilanzsumme', 'money', 'closing'], totalLiabilities: ['Verbindlichkeiten', 'money', 'closing'],
    equity: ['Eigenkapital', 'money', 'closing'], equityRatio: ['Eigenkapitalquote', 'percent'],
    employees: ['Mitarbeiter', 'count', 'closing'],
    dilutedEps: ['Verwässertes EPS', 'per-share'], dividendsPerShare: ['Dividende je Aktie', 'per-share'],
    comparableEps: ['Gemeldetes EPS zum Konsens', 'per-share'], consensusEps: ['EPS-Konsens', 'per-share'],
    dilutedShares: ['Verwässerte Aktienzahl', 'shares', 'average'], sharesOutstanding: ['Ausstehende Aktien', 'shares', 'closing'],
    grossMarginPct: ['Bruttomarge', 'percent'], operatingMarginPct: ['EBIT-Marge', 'percent'],
    netMarginPct: ['Nettomarge', 'percent'], freeCashFlowMargin: ['Free-Cashflow-Marge', 'percent'],
    roicPct: ['ROIC', 'percent'], returnOnAssetsPct: ['ROA', 'percent'],
    revenueGrowth: ['Umsatzwachstum', 'percent'], earningsGrowth: ['Gewinnwachstum', 'percent'],
    cashConversion: ['Free Cashflow / Gewinn', 'percent'], leverage: ['Nettoschulden / EBITDA', 'multiple'],
    ruleOf40: ['Umsatzwachstum + EBIT-Marge', 'percent'],
    revenuePerShare: ['Umsatz je Aktie', 'per-share'], freeCashFlowPerShare: ['Free Cashflow je Aktie', 'per-share'],
    priceEarnings: ['Kurs-Gewinn-Verhältnis', 'multiple'], priceSales: ['Kurs-Umsatz-Verhältnis', 'multiple'],
    priceFreeCashFlow: ['Kurs-Free-Cashflow-Verhältnis', 'multiple'],
    medianPriceEarnings: ['Historisches KGV-Median (5 J.)', 'multiple']
  };
  const presets = [
    ['Ergebnis', ['revenue', 'operatingIncome', 'netIncome']],
    ['Umsatz und Marge', ['revenue', 'operatingMarginPct']],
    ['Wachstum', ['revenueGrowth', 'earningsGrowth']],
    ['Wachstum je Jahr', ['revenueGrowth', 'earningsGrowth'], {interval:'annual'}],
    ['Margen', ['grossMarginPct', 'operatingMarginPct', 'netMarginPct', 'freeCashFlowMargin']],
    ['Cashflow', ['operatingCashFlow', 'freeCashFlow', 'cashConversion']],
    ['Cashflow und Gewinn', ['operatingCashFlow', 'freeCashFlow', 'netIncome', 'cashConversion']],
    ['Rückkäufe und Dividenden', ['repurchases', 'dividendsPaid']],
    ['Kapitalallokation', ['freeCashFlow', 'capitalExpenditures', 'repurchases', 'dividendsPaid']],
    ['Schulden und EBITDA', ['netDebt', 'ebitda', 'leverage']],
    ['Kapitalrendite', ['roicPct', 'returnOnAssetsPct']],
    ['Kapitalrendite und Bewertung', ['roicPct', 'priceEarnings']],
    ['Wachstum und Bewertung', ['revenueGrowth', 'earningsGrowth', 'priceEarnings']],
    ['Bewertung', ['priceEarnings', 'priceSales', 'priceFreeCashFlow']],
    ['KGV und historischer Median', ['priceEarnings', 'medianPriceEarnings']],
    ['Ergebnis gegen Konsens', ['comparableEps','consensusEps'], {interval:'quarter', required:true}],
    ['Je Aktie', ['dilutedEps', 'revenuePerShare', 'freeCashFlowPerShare', 'dividendsPerShare']],
    ['Aktienzahl', ['dilutedShares', 'sharesOutstanding']],
    ['Mitarbeiter', ['employees'], {interval:'annual'}],
    ['Working Capital', ['workingCapital', 'currentAssets', 'currentLiabilities']],
    ['Bilanz und Finanzierung', ['totalAssets','totalLiabilities','equity','equityRatio']],
    ['Rule of 40 mit EBIT-Marge', ['revenueGrowth','operatingMarginPct','ruleOf40']],
    ['Unternehmensausblick und Ist-Werte', ['revenue','operatingIncome'], {estimates:true}]
  ];
  const seriesColors = ['coral', 'mint', 'azure', 'gold', 'lilac', 'cyan', 'lime', 'rose'];
  const maxSeries = 12;
  const dateFormat = new Intl.DateTimeFormat('de-DE', { timeZone:'UTC', dateStyle:'medium' });
  const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits:2 });
  const compact = new Intl.NumberFormat('de-DE', { notation:'compact', maximumFractionDigits:1 });
  const day = value => Date.parse(value + 'T00:00:00Z');
  const dayMs = 86400000;
  const formulaUnits = new Map([
    ['auto','Automatisch'],['count','Zahl'],['percent','Prozent'],['multiple','Multiplikator'],
    ['money','Betrag'],['per-share','Betrag je Aktie'],['shares','Aktien']
  ]);
  const exportFormats = [['png','PNG'],['jpeg','JPEG'],['svg','SVG'],['pdf','PDF'],['xlsx','Excel'],['csv','CSV'],['json','JSON']];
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
    let rows = reported.map(row => {
      const {epsConsensus} = row;
      const observableConsensus = interval === 'quarter' && epsConsensus?.currency === filing?.currency &&
        /^https:\/\//.test(epsConsensus?.sourceUrl ?? '') && valid(epsConsensus?.value) && valid(row.dilutedEps);
      const historicalHeadcount = filing?.profile?.employeeHistory?.find(item=>item.date===row.periodEnd);
      const employees = row.employees ?? historicalHeadcount?.value ??
        (row.periodEnd === filing?.profile?.employeesAsOf ? filing.profile.employees : null);
      return {...row, employees, date:row.periodEnd, annual:interval === 'annual',
        label:interval === 'annual' ? String(row.year) : row.period,
        comparableEps:observableConsensus ? row.dilutedEps : null,
        consensusEps:observableConsensus ? epsConsensus.value : null};
    });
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
      const revenueGrowth = growth(row.revenue,prior?.revenue);
      const operatingMarginPct = row.operatingMarginPct ?? pct(row.operatingIncome,row.revenue);
      return {
        ...row, grossProfit, ebitda, workingCapital, netDebt, leverage:quotient(netDebt, ebitda),
        totalLiabilities: row.totalLiabilities ?? (valid(row.totalAssets) && valid(row.equity) ? row.totalAssets - row.equity : null),
        grossMarginPct:row.grossMarginPct ?? pct(grossProfit,row.revenue),
        operatingMarginPct,
        netMarginPct:row.netMarginPct ?? pct(row.netIncome,row.revenue),
        equityRatio:pct(row.equity,row.totalAssets),
        freeCashFlowMargin:pct(row.freeCashFlow,row.revenue),
        cashConversion:pct(row.freeCashFlow,row.netIncome),
        revenueGrowth, earningsGrowth:growth(row.netIncome,prior?.netIncome),
        ruleOf40:sum([revenueGrowth,operatingMarginPct]),
        revenuePerShare:quotient(row.revenue,row.dilutedShares),
        freeCashFlowPerShare:quotient(row.freeCashFlow,row.dilutedShares)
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
    if (!row.annual || !valid(row.year)) return null;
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
    return { date:guidance.periodEnd ?? guidance.year + '-12-31', label:guidance.year + 'E', range };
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
  const seriesId = item => [item.ticker,item.metric ?? 'price',item.estimate ? item.label : ''].join(':');
  const valuationMetrics = ['priceEarnings','priceSales','priceFreeCashFlow','medianPriceEarnings'];

  function closestDate(dates,time) {
    let left = 0;
    let right = dates.length - 1;
    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      if (dates[middle] < time) left = middle + 1;
      else right = middle;
    }
    return left > 0 && time - dates[left - 1] < dates[left] - time ? left - 1 : left;
  }

  function paintReadout(readout, caption, items, eventLabels) {
    if (!readout) return;
    const date = el('span','research-chart-observation-date',caption);
    const values = items.map(({item,value,paint})=>{
      const name = el('span','',item.label + ' ');
      const figure = el('strong','',formatValue(value,item.unit,item.currency,item.unit==='money' && !item.isPrice));
      name.style.setProperty('--research-series-color',paint);
      name.classList.add('research-chart-observation-value');
      name.append(figure);
      return name;
    });
    const events = eventLabels.map(label=>el('span','research-chart-event-label',label));
    readout.replaceChildren(date,...values,...events);
  }

  function draw(canvas, series, settings) {
    const Chart = window.Chart;
    if (!Chart) return null;
    const color = key => getComputedStyle(canvas).getPropertyValue('--research-chart-' + key).trim();
    const axisText = getComputedStyle(canvas).color;
    const font = getComputedStyle(canvas).fontFamily;
    const keys = [...new Set(series.map(item => normalizedKey(item.unit,item.currency)))];
    const datasets = series.map((item,index) => {
      const axis = keys.indexOf(normalizedKey(item.unit,item.currency));
      const paint = color(seriesColors[(item.color ?? index) % seriesColors.length]);
      const byDay = new Map(item.points.map(row=>[row.date,row.value]));
      const plotDates = item.periodDates ?? item.points.map(row=>row.date);
      const common = {label:item.label,data:plotDates.map(date => {
        const value = byDay.get(date);
        return {x:day(date),y:!valid(value) || settings.logarithmic && value<=0 ? null : value};
      }),
        yAxisID:'scale' + axis, borderColor:paint, backgroundColor:item.fill ? paint + '22' : paint,
        fill:item.type==='line' && item.fill ? 'origin' : false,
        pointHoverRadius:5, pointStyle:item.estimate ? 'triangle' : 'circle',
        pointRadius:item.estimate ? 5 : item.points.length > 100 ? 0 : 3, borderWidth:2,
        hidden:settings.hiddenSeries.includes(seriesId(item)),
        borderDash:item.estimate ? [4,4] : undefined, type:item.type, spanGaps:false};
      return item.type === 'bar' ? {...common, borderWidth:0, maxBarThickness:42, borderRadius:2} : common;
    });
    const dateLabels = new Map(series.flatMap(item => item.points.map(row => [day(row.date),row.label ?? dateFormat.format(day(row.date))])));
    const dates = [...dateLabels.keys()].sort((a,b)=>a-b);
    const eventRows = (settings.events ?? []).map(item=>({...item,time:day(item.date)}))
      .filter(item=>Number.isFinite(item.time) && item.time>=dates[0] && item.time<=dates.at(-1));
    const eventsByPoint = new Map();
    for (const event of eventRows) {
      const index = closestDate(dates,event.time);
      const labels = eventsByPoint.get(index) ?? [];
      labels.push(event.label);
      eventsByPoint.set(index,labels);
    }
    const shortPeriod = dates.at(-1)-dates[0]<=90*86400000;
    const axisDate = new Intl.DateTimeFormat('de-DE',{timeZone:'UTC',month:'short',...(shortPeriod ? {day:'numeric'} : {year:'numeric'})});
    const axisLabel = value=>series[0].isPrice ? axisDate.format(value) : dateLabels.get(value) ?? axisDate.format(value);
    const axisLabelLength = dates.reduce((longest,value)=>Math.max(longest,axisLabel(value).length),0);
    const scales = { x:{type:'linear', bounds:'data', grid:{display:false},
      afterBuildTicks:axis=>{
        const labelSpace = Math.max(50,axisLabelLength*6 + 13);
        const axisBudget = axis.chart.width - (keys.length===1 ? 80 : 132);
        const count = Math.min(dates.length,10,Math.max(2,Math.floor(axisBudget/labelSpace)));
        axis.ticks = Array.from({length:count},(_,index)=>({value:dates[count===1 ? 0 : Math.round(index*(dates.length-1)/(count-1))]}));
      },ticks:{autoSkip:false,maxRotation:0,color:axisText,font:{family:font,size:11},callback:axisLabel}} };
    for (const [i,key] of keys.entries()) {
      const item = series.find(seriesItem => normalizedKey(seriesItem.unit,seriesItem.currency) === key);
      scales['scale'+i] = {type:settings.logarithmic ? 'logarithmic' : 'linear',
        position:i % 2 ? 'right' : 'left', grid:{color:color('grid'),drawOnChartArea:i===0},
        ticks:{color:axisText,maxTicksLimit:5,font:{family:font,size:11},
          callback:value=>formatValue(value,item.unit,item.currency,true)}};
    }
    const dataLabels = {
      id:'researchValueLabels',
      afterDatasetsDraw(chart) {
        if (!settings.valueLabels) return;
        const {ctx,chartArea} = chart;
        ctx.save();
        ctx.font = '10px ' + font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const occupied = [];
        for (const [index,dataset] of datasets.entries()) {
          if (!chart.isDatasetVisible(index)) continue;
          const item = series[index];
          const elements = chart.getDatasetMeta(index).data;
          const step = Math.max(1,Math.ceil(elements.length / Math.max(2,Math.floor(chartArea.width / 80))));
          ctx.fillStyle = dataset.borderColor;
          for (let pointIndex = elements.length - 1; pointIndex >= 0; pointIndex -= step) {
            const value = dataset.data[pointIndex].y;
            const point = elements[pointIndex];
            if (!valid(value) || !valid(point?.x) || !valid(point.y)) continue;
            const y = Math.max(chartArea.top + 10,point.y - 6);
            const label = formatValue(value,item.unit,item.currency,true);
            const half = ctx.measureText(label).width / 2 + 3;
            const x = Math.max(chartArea.left + half,Math.min(chartArea.right - half,point.x));
            if (occupied.some(area=>Math.abs(area.y-y)<12 && Math.abs(area.x-x)<area.half+half)) continue;
            occupied.push({x,y,half});
            ctx.fillText(label,x,y);
          }
        }
        ctx.restore();
      }
    };
    const viewport = canvas.parentElement;
    const visibleReadout = viewport.parentElement.querySelector('.research-chart-observation');
    let inspected = -1;
    const indices = datasets.map(dataset=>new Map(dataset.data.map((point,index)=>[point.x,index])));
    function inspect(chart,index) {
      const time = dates[index];
      return datasets.flatMap((dataset,datasetIndex)=>{
        const index = indices[datasetIndex].get(time);
        const value = dataset.data[index]?.y;
        if (!chart.isDatasetVisible(datasetIndex) || !valid(value)) return [];
        return [{datasetIndex,index,value,item:series[datasetIndex],paint:dataset.borderColor}];
      });
    }
    let readoutKey;
    const focus = {
      id:'researchChartFocus',
      afterEvent(chart,args) {
        const {event,inChartArea} = args;
        const next = inChartArea && event.x != null ? closestDate(dates,chart.scales.x.getValueForPixel(event.x)) : -1;
        if (inspected===next) return;
        inspected = next;
        args.changed = true;
      },
      afterDraw(chart) {
        const {ctx,chartArea:{top,bottom},scales:{x}} = chart;
        if (inspected>=0 || eventRows.length) {
          ctx.save();
          ctx.strokeStyle = color('grid');
          ctx.fillStyle = color('event');
          for (const item of eventRows) {
            const position = x.getPixelForValue(item.time);
            ctx.fillRect(position-2,top,4,4);
            ctx.beginPath();
            ctx.moveTo(position,top+7);
            ctx.lineTo(position,bottom);
            ctx.stroke();
          }
          if (inspected>=0) {
            const position = x.getPixelForValue(dates[inspected]);
            ctx.strokeStyle = color('cursor');
            ctx.setLineDash([3,4]);
            ctx.beginPath();
            ctx.moveTo(position,top);
            ctx.lineTo(position,bottom);
            ctx.stroke();
          }
          ctx.restore();
        }
        const index = inspected < 0 ? dates.length-1 : inspected;
        const key = index + ':' + datasets.map((_,datasetIndex)=>chart.isDatasetVisible(datasetIndex)).join(',');
        if (key !== readoutKey) {
          readoutKey = key;
          paintReadout(visibleReadout,dateLabels.get(dates[index]),inspect(chart,index),eventsByPoint.get(index) ?? []);
        }
      }
    };
    const chart = new Chart(canvas,{type:'line',data:{datasets},plugins:[dataLabels,focus],options:{
      responsive:true,maintainAspectRatio:false,animation:false,resizeDelay:40,
      layout:{padding:{right:9,top:settings.valueLabels ? 16 : 4}},
      interaction:{mode:'nearest',axis:'x',intersect:false},scales,
      plugins:{legend:{display:false},tooltip:{
        backgroundColor:color('tip'),titleColor:color('tip-text'),bodyColor:color('tip-text'),
        callbacks:{title:items=>dateLabels.get(items[0]?.parsed.x) ?? '',
          label:item=>{const entry = series[item.datasetIndex];return entry.label + '  ' +
            formatValue(item.parsed.y,entry.unit,entry.currency,entry.unit==='money' && !entry.isPrice);}}
      }}
    }});
    canvas.addEventListener('keydown',event => {
      if (!['ArrowRight','ArrowLeft','Home','End','Escape'].includes(event.key)) return;
      if (event.key === 'Escape' && inspected < 0) return;
      event.preventDefault();
      if (event.key === 'Escape') {
        inspected = -1;
        chart.setActiveElements([]);
        chart.tooltip?.setActiveElements([],{x:0,y:0});
        chart.update('none');
        return;
      }
      inspected = event.key === 'Home' ? 0 : event.key === 'End' ? dates.length-1 :
        Math.max(0,Math.min(dates.length-1,inspected+(event.key === 'ArrowRight' ? 1 : -1)));
      const observations = inspect(chart,inspected);
      const active = observations.map(({datasetIndex,index})=>({datasetIndex,index}));
      const first = active[0];
      const coordinates = first && chart.getDatasetMeta(first.datasetIndex).data[first.index];
      chart.setActiveElements(active);
      chart.tooltip?.setActiveElements(active,{x:coordinates?.x ?? 0,y:coordinates?.y ?? 0});
      chart.update('none');
      viewport.querySelector('.research-chart-readout').textContent = [dateLabels.get(dates[inspected]),...observations.map(({item,value})=>
        item.label + ' ' + formatValue(value,item.unit,item.currency,item.unit==='money' && !item.isPrice))].join(' · ');
    });
    return chart;
  }
  const cleanups = new WeakMap();

  function summary(seriesOrArray, label, {logarithmic=false,valueLabels=false,events=[]} = {}) {
    const series = Array.isArray(seriesOrArray) ? seriesOrArray : [seriesOrArray];
    const host = el('div','research-chart research-chart-summary');
    const viewport = el('div','research-chart-viewport');
    host.append(el('div','research-chart-observation'),viewport);
    let chart;
    function paint() {
      chart?.destroy();
      const canvas = el('canvas');
      const readout = el('span','sr-only research-chart-readout');
      canvas.tabIndex = 0;
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label',label + '. Pfeiltasten zeigen einzelne Datenpunkte.');
      readout.setAttribute('aria-live','polite');
      viewport.replaceChildren(canvas,readout);
      try {
        chart = draw(canvas,series,{hiddenSeries:[],logarithmic,valueLabels,events});
        if (!chart) throw new Error('Chart unavailable');
      } catch (_) {
        window.Chart?.getChart(canvas)?.destroy();
        viewport.replaceChildren(el('p','deep-research-muted','Diagramm nicht verfügbar.'));
      }
    }
    const observer = new MutationObserver(changes=>{
      if (!host.isConnected) cleanups.get(host)?.();
      else if (changes.some(change=>change.type==='attributes')) paint();
    });
    cleanups.set(host,()=>{
      observer.disconnect();
      chart?.destroy();
      cleanups.delete(host);
    });
    queueMicrotask(()=>{
      if (!host.isConnected || !cleanups.has(host)) return;
      observer.observe(host.closest('#deep-research-content') ?? host.parentElement,{childList:true});
      observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-background']});
      paint();
    });
    return host;
  }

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
    const toolbar = el('div','research-chart-toolbar');
    const metricEditor = el('div','research-chart-metric-editor');
    const display = el('div','research-chart-display');
    const note = el('p','research-chart-note deep-research-muted');
    const message = el('p','deep-research-muted');
    message.setAttribute('role','status');
    note.hidden = true;
    const bounds = el('div','research-chart-range');
    const tables = el('div','research-chart-data');
    const controller = new AbortController();
    const priceLoads = new Map();
    const filingLoads = new Map();
    const pending = new Set();
    const failed = new Set();
    const filings = new Map([[stock.ticker,financials ?? null]]);
    const prices = new Map();
    const periodCache = new Map();
    const initial = () => {
      const history = financials?.annual?.length || financials?.quarters?.length;
      const custom = Object.keys(window.TreehouseResearchChartData?.reportMetrics(financials) ?? {});
      const latest = (financials?.annual?.at(-1) ?? financials?.quarters?.at(-1)) ?? {};
      const headline = ['revenue','operatingIncome','netIncome'];
      const preferred = headline.every(key=>valid(latest[key])) ? headline : [...custom,...headline,'incomeBeforeTax','dilutedEps'];
      const keys = [...new Set(preferred)].filter(key=>valid(latest[key])).slice(0,3);
      return {mode:history?'financials':'price',interval:financials?.annual?.length?'annual':'quarter',
        years:'max',range:'1y',view:'combined',priceType:'bar',styleVersion:1,keys:keys.length?keys:['revenue','operatingIncome','netIncome'],
        peers:[],estimates:false,logarithmic:false,valueLabels:false,priceOverlay:false,hiddenSeries:[],
        bounds:null,formula:null,overrides:{}};
    };
    const key = 'treehouse-chart:' + project + ':' + stock.ticker;
    let settings = initial();
    const safeSettings = (raw, shared) => {
      const next = initial();
      if (!raw || typeof raw !== 'object') return next;
      for (const [field,options] of Object.entries({
        mode:['price','financials'],interval:['annual','quarter','ttm'],years:['5','10','20','max'],
        range:['1d','1w','1m','3m','6m','ytd','1y','3y','5y','10y','max'],view:['combined','units','separate']
      })) if (options.includes(raw[field])) next[field] = raw[field];
      if ((shared || raw.styleVersion === next.styleVersion) && raw.priceType === 'line') next.priceType = 'line';
      if (financials?.fund) next.mode='price';
      next.peers = [...new Set(Array.isArray(raw.peers) ? raw.peers.filter(item=>peerIndex.has(item)) : [])].slice(0,4);
      const catalog = metricCatalog(financials);
      if (Array.isArray(raw.keys)) next.keys = [...new Set(raw.keys.filter(item=>typeof item==='string' && /^[a-zA-Z][a-zA-Z0-9]*(?::[0-9]+)?$/.test(item)))].slice(0,maxSeries);
      for (const field of ['estimates','logarithmic','valueLabels','priceOverlay']) next[field] = raw[field] === true;
      if (Array.isArray(raw.hiddenSeries)) next.hiddenSeries = raw.hiddenSeries.filter(id=>typeof id==='string' && id.length<=260).slice(0,120);
      if (Array.isArray(raw.bounds) && raw.bounds.length===2 && raw.bounds.every(item=>typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item))) next.bounds = raw.bounds;
      const formula = raw.formula;
      if (typeof formula?.expression==='string' && formula.expression.length<=240) {
        next.formula = {expression:formula.expression,unit:formulaUnits.has(formula.unit) ? formula.unit : 'auto'};
      } else if (formula && Object.hasOwn(catalog,formula.left) && Object.hasOwn(catalog,formula.right) && ['+','−','÷','%'].includes(formula.op)) {
        next.formula = formula.op==='%' ? {expression:'pct('+formula.left+','+formula.right+')',unit:'percent'} :
          {expression:formula.left+' '+formula.op+' '+formula.right,unit:formula.op==='÷' ? 'multiple' : catalog[formula.left][1] ?? 'money'};
      }
      for (const id of [...next.keys,'formula']) if (raw.overrides?.[id] === 'line') next.overrides[id] = 'line';
      return next;
    };
    try {
      const shared = new URLSearchParams(location.hash.slice(1)).get('chart');
      settings = safeSettings(JSON.parse(shared || localStorage.getItem(key) || 'null'), Boolean(shared));
    } catch (_) {}

    let charts = [];
    let records = [];
    let stopped = false;
    let expanded = false;
    let lastDateSet = [];
    let formulaOpen = false;
    let metricQuery = '';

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
      if (!formula || !window.TreehouseResearchFormula) return null;
      try {
        const parsed = window.TreehouseResearchFormula.parse(formula.expression,Object.keys(catalog));
        const units = new Set(parsed.keys.map(metric=>catalog[metric][1] ?? 'money'));
        const unit = parsed.unit ?? (units.size===1 ? units.values().next().value : 'count');
        return {parsed,label:formula.expression,unit:formula.unit==='auto' ? unit : formula.unit};
      } catch (_) {
        return null;
      }
    }

    function periodRows(ticker) {
      if (periodCache.has(ticker)) return periodCache.get(ticker);
      const filing = filings.get(ticker);
      const rows = financialRows(filing,settings.interval);
      const valuations = window.TreehouseResearchChartValuation?.periodMetrics({
        stock:ticker===stock.ticker ? stock : peerIndex.get(ticker),filing,
        periods:rows,quotes:prices.get(ticker),fxRate
      });
      for (const [index,row] of rows.entries()) {
        Object.assign(row,valuations?.get(row.date));
        if (!valid(row.priceEarnings)) continue;
        const boundary = new Date(day(row.date));
        boundary.setUTCFullYear(boundary.getUTCFullYear()-5);
        const since = boundary.getTime();
        const observations = rows.slice(0,index).filter(previous=>day(previous.date)>=since && valid(previous.priceEarnings));
        const minimum = settings.interval==='annual' ? 3 : 12;
        if (observations.length<minimum || !rows.some(previous=>day(previous.date)<=since && valid(previous.priceEarnings))) continue;
        const kgv = observations.map(previous=>previous.priceEarnings).sort((a,b)=>a-b);
        const middle = Math.floor(kgv.length / 2);
        row.medianPriceEarnings = kgv.length%2 ? kgv[middle] : (kgv[middle-1]+kgv[middle])/2;
      }
      periodCache.set(ticker,rows);
      return rows;
    }

    function overlaySeries(rows,ticker,limit,color) {
      const quotes = prices.get(ticker)?.rows;
      if (!quotes?.length) return null;
      const points = rows.slice(-limit).flatMap(row=>{
        let low = 0, high = quotes.length;
        while (low < high) {
          const middle = Math.floor((low+high)/2);
          if (quotes[middle].date <= row.date) low = middle + 1;
          else high = middle;
        }
        const quote = quotes[low-1];
        if (!quote || day(row.date)-day(quote.date)>7*dayMs) return [];
        return [{date:row.date,label:row.label,value:quote.close}];
      });
      if (!points.length) return null;
      return {ticker,metric:'stock-close',label:'Aktienkurs · '+ticker,unit:'per-share',currency:'EUR',points,type:settings.priceType,color};
    }

    function fundamentalSeries() {
      const output = [];
      const itemTickers = [stock.ticker,...settings.peers];
      if (!filings.get(stock.ticker)) return output;
      const custom = formulaDefinition();
      const formatter = itemTickers.length > 1 ? (caption,ticker) => caption + ' · ' + ticker : caption => caption;
      for (const ticker of itemTickers) {
        const filing = filings.get(ticker);
        if (!filing) continue;
        const rows = periodRows(ticker);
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
          const periodDates = rows.filter(row=>row.date>=points[0]?.date && row.date<=points.at(-1)?.date).map(row=>row.date);
          const item = {ticker,metric:id,label:formatter(label,ticker),unit,currency,points,periodDates,
            type:settings.overrides[id] ?? 'bar',color:index + itemTickers.indexOf(ticker)*3};
          if (points.length) output.push(item);
          if (!settings.estimates || settings.interval !== 'annual') continue;
          const projected = forecastRows(filing,id);
          if (projected && !points.some(point=>point.date===projected.date)) {
            for (const [index,value] of projected.range.entries()) {
              output.push({...item,label:item.label + (index ? ' · Ausblick bis' : ' · Ausblick ab'),
                estimate:true,points:[{...projected,value}],periodDates:[projected.date]});
            }
          }
        }
        const comparableFormula = ticker===stock.ticker || currency===filings.get(stock.ticker).currency ||
          !['money','per-share'].includes(custom?.unit);
        if (custom && comparableFormula && comparable(custom.parsed.keys)) {
          const values = window.TreehouseResearchFormula.evaluate(custom.parsed,rows,
            (row,id)=>financialValue(filing,row,id),window.TreehouseResearchChartData?.interimPeriods(filing) ? 'interim' : settings.interval);
          const points = rows.flatMap((row,index)=> {
            const value = values[index];
            return index>=rows.length-limit && valid(value) ? [{date:row.date,label:row.label,value}] : [];
          });
          if (points.length) output.push({ticker,metric:'formula',label:formatter(custom.label,ticker),unit:custom.unit,currency,
            points,periodDates:rows.filter(row=>row.date>=points[0].date && row.date<=points.at(-1).date).map(row=>row.date),
            type:settings.overrides.formula ?? 'bar',color:seriesColors.length-1});
        }
        if (settings.priceOverlay) {
          const overlay = overlaySeries(rows,ticker,limit,seriesColors.length-2+itemTickers.indexOf(ticker));
          if (overlay) output.push(overlay);
        }
      }
      return output;
    }
    function priceSeries(rangeBounds) {
      const matching = [stock.ticker,...settings.peers].map(ticker=>prices.get(ticker)).filter(item=>item?.rows?.length);
      if (!matching.length || matching[0].ticker !== stock.ticker) return [];
      const normalizing = settings.peers.length > 0;
      const view = source.view(matching,{range:settings.range,normalized:normalizing,from:rangeBounds?.[0],through:rangeBounds?.[1]});
      return (view?.series ?? []).map((item,index)=>({ticker:item.ticker,label:item.ticker,isPrice:true,unit:normalizing?'percent':'money',
        currency:item.currency,points:item.rows,type:settings.priceType,color:index}));
    }
    const format = select('Exportformat',exportFormats,'png',()=>{});
    const exportButton = button('Exportieren',async()=>{
      const exporter = window.TreehouseResearchChartExport;
      if (!exporter) return;
      exportButton.disabled = true;
      try {
        const style = getComputedStyle(host);
        await exporter.download(format.value,{series:records,charts,ticker:stock.ticker,name:stock.name,
          background:style.getPropertyValue('--bg').trim(),foreground:style.color});
        actionMessage.textContent = 'Export erstellt.';
      } catch (_) {
        actionMessage.textContent = 'Der Export konnte nicht erstellt werden.';
      } finally {
        exportButton.disabled = !records.length;
      }
    });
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
      metricQuery = '';
      formulaOpen = false;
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
    actions.append(format,exportButton,expandButton,shareButton,saveButton,resetButton,actionMessage);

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
        [...host.querySelectorAll('button,select,input')].find(item=>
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
      metricEditor.hidden = settings.mode!=='financials';
      if (settings.mode!=='financials') return;
      const filing = filings.get(stock.ticker);
      const catalog = metricCatalog(filing);
      const rows = periodRows(stock.ticker);
      const keys = Object.keys(catalog).filter(id=>rows.some(row=>valid(financialValue(filing,row,id))) ||
        settings.interval==='annual' && settings.estimates && forecastRows(filing,id));
      const breakdowns = [['Segmente','segments'],['Produkte / Umsatzarten','revenueSources'],['Regionen','geography']]
        .map(([name,type])=>[name,keys.filter(id=>id.startsWith(type+':'))]);
      const availablePresets = [...presets,...breakdowns].flatMap(([label,ids,options])=>{
        if (options?.estimates && (settings.interval!=='annual' || !filing?.annualGuidance)) return [];
        const alternateRows = options?.interval && options.interval!==settings.interval ? financialRows(filing,options.interval) : null;
        const included = ids.filter(id=>alternateRows ? alternateRows.some(row=>valid(financialValue(filing,row,id))) :
          keys.includes(id) || valuationMetrics.includes(id) && rows.some(row=>valid(row.dilutedEps)));
        return included.length && (!options?.required || included.length===ids.length) ? [[label,included,options]] : [];
      });
      const activePreset = availablePresets.findIndex(([,items])=>items.length===settings.keys.length &&
        items.every((item,index)=>item===settings.keys[index]));
      const preset = select('Chart-Preset',[['','Preset auswählen'],...availablePresets.map(([label],index)=>[String(index),label])],
        activePreset<0 ? '' : String(activePreset),index=>{
          if (index==='') return;
          const [,ids,options] = availablePresets[Number(index)];
          change({keys:ids.slice(0,maxSeries),overrides:{},interval:options?.interval ?? settings.interval,
            estimates:options?.estimates ?? false},Boolean(options?.interval && options.interval!==settings.interval));
        });
      const additions = keys.filter(id=>!settings.keys.includes(id));
      const addLabel = el('span','deep-research-muted','Kennzahlen');
      if (availablePresets.length) metricPanel.append(addLabel,preset);
      if (additions.length && settings.keys.length<maxSeries) {
        const search = el('input','research-chart-compare-input research-chart-metric-search');
        search.type = 'search';
        search.value = metricQuery;
        search.placeholder = 'Kennzahl suchen';
        search.setAttribute('aria-label','Kennzahl suchen');
        const addMetric = select('Kennzahl hinzufügen',[['','Kennzahl hinzufügen']],'',id=>{
          if (id) change({keys:[...settings.keys,id]},false);
        });
        function matchMetrics() {
          metricQuery = search.value;
          const term = metricQuery.trim().toLocaleLowerCase('de');
          const matches = additions.filter(id=>catalog[id][0].toLocaleLowerCase('de').includes(term) || id.toLowerCase().includes(term));
          addMetric.replaceChildren(el('option','',matches.length ? 'Kennzahl hinzufügen' : 'Keine Treffer'), ...matches.map(id=>{
            const option = el('option','',catalog[id][0]);
            option.value = id;
            return option;
          }));
          addMetric.firstElementChild.value = '';
          addMetric.disabled = !matches.length;
          return matches;
        }
        search.addEventListener('input',matchMetrics);
        search.addEventListener('keydown',event=>{
          if (event.key!=='Enter') return;
          event.preventDefault();
          const matches = matchMetrics();
          if (matches.length===1) change({keys:[...settings.keys,matches[0]]},false);
          else addMetric.focus();
        });
        matchMetrics();
        metricPanel.append(search,addMetric);
      }
      for (const id of settings.keys) {
        if (!catalog[id] || !keys.includes(id)) continue;
        const row = el('div','research-chart-series-control');
        const name = el('span','',catalog[id][0]);
        const chartType = select('Darstellung für ' + catalog[id][0],[['line','Linie'],['bar','Säulen']],settings.overrides[id] ?? 'bar',type=>
          change({overrides:{...settings.overrides,[id]:type}},false));
        const remove = button('×',()=>change({keys:settings.keys.filter(value=>value!==id)},false),'research-chart-series-remove');
        remove.setAttribute('aria-label',catalog[id][0] + ' entfernen');
        row.append(name,chartType,remove);
        chips.append(row);
      }
      if (keys.length || settings.formula) {
        const editor = el('details','research-chart-formula');
        editor.open = formulaOpen;
        editor.addEventListener('toggle',()=>{if (editor.isConnected) formulaOpen = editor.open;});
        const summary = el('summary','',settings.formula ? 'Eigene Formel bearbeiten' : 'Eigene Formel');
        const input = el('input','research-chart-compare-input research-chart-formula-input');
        input.type = 'text';
        input.maxLength = 240;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.value = settings.formula?.expression ?? '';
        input.placeholder = 'pct(operatingIncome, revenue)';
        input.setAttribute('aria-label','Eigene Formel');
        const units = select('Einheit der Formel',[...formulaUnits],settings.formula?.unit ?? 'auto',()=>{});
        const formulaStyle = select('Darstellung der Formel',[['line','Linie'],['bar','Säulen']],settings.overrides.formula ?? 'bar',()=>{});
        const variables = select('Formel-Kennzahl einfügen',[['','Kennzahl in Formel einfügen'],...keys.map(id=>[id,catalog[id][0]])],'',id=>{
          if (!id) return;
          input.setRangeText(id,input.selectionStart,input.selectionEnd,'end');
          variables.value = '';
          input.focus();
        });
        const help = el('p','research-chart-formula-help deep-research-muted',
          'Rechenzeichen + − × ÷ ^, Vorperioden wie revenue[1], Fenster mit sum, avg, median, min und max. pct, growth, cagr und ttm stehen ebenfalls zur Verfügung.');
        const formulaError = el('span','deep-research-muted');
        formulaError.setAttribute('role','status');
        const form = el('form','research-chart-controls');
        const apply = button('Anwenden',()=>{});
        apply.type = 'submit';
        form.addEventListener('submit',event=>{
          event.preventDefault();
          const expression = input.value.trim();
          try {
            window.TreehouseResearchFormula.parse(expression,Object.keys(catalog));
          } catch (error) {
            formulaError.textContent = error.message;
            return;
          }
          formulaOpen = true;
          change({formula:{expression,unit:units.value},overrides:{...settings.overrides,formula:formulaStyle.value}},false);
          const status = metricPanel.querySelector('.research-chart-formula [role="status"]');
          if (status && !records.some(item=>item.ticker===stock.ticker && item.metric==='formula')) {
            status.textContent = 'Für diese Formel fehlen Werte im gewählten Zeitraum.';
          }
        });
        form.append(input,units,formulaStyle,variables,apply,formulaError);
        if (settings.formula) form.append(button('Entfernen',()=>change({formula:null},false)));
        editor.append(summary,form,help);
        metricPanel.append(editor);
      }
    }
    function displayToggle(field,caption,resetBounds = false) {
      const label = el('label','research-chart-check deep-research-muted');
      const input = el('input');
      input.type = 'checkbox';
      input.setAttribute('aria-label',caption);
      input.checked = settings[field];
      input.addEventListener('change',()=>change({[field]:input.checked},resetBounds));
      label.append(input,caption);
      return label;
    }

    function controlGroup(name, control) {
      const group = el('div','research-chart-control-group');
      group.append(el('span','research-chart-control-label',name),control);
      return group;
    }

    function controls() {
      searchPanel.replaceChildren();
      if (!financials?.fund) searchPanel.append(
        controlGroup('Daten',toggles('Chart-Daten',[['financials','Fundamentaldaten'],['price','Aktienkurs']],settings.mode, mode=>{
          const report = filings.get(stock.ticker);
          if (mode === 'financials' && report?.partial && report.quarters?.length) {
            change({mode,interval:'quarter',keys:['dilutedEps']});
          } else change({mode});
        }))
      );
      const viewOptions = el('div','research-chart-view-options');
      if (settings.mode==='financials') {
        const report = filings.get(stock.ticker);
        const cumulative = window.TreehouseResearchChartData?.interimPeriods(report);
        const periods = [['annual','Jahre'],['quarter',cumulative?'Zwischenberichte':'Quartale']];
        if (!cumulative) periods.push(['ttm','TTM']);
        if (cumulative && settings.interval==='ttm') settings.interval='quarter';
        searchPanel.append(
          controlGroup('Intervall',toggles('Berichtsperiode',periods,settings.interval,interval=>change({interval}))),
          controlGroup('Zeitraum',toggles('Jahreszeitraum',[['5','5J'],['10','10J'],['20','20J'],['max','MAX']],settings.years,years=>change({years})))
        );
        viewOptions.append(toggles('Diagramme',[['combined','Kombiniert'],['units','Je Einheit'],['separate','Je Kennzahl']],settings.view,view=>change({view},false)),
          displayToggle('priceOverlay','Aktienkurs einblenden'));
        if (settings.interval==='annual' && filings.get(stock.ticker)?.annualGuidance) {
          viewOptions.append(displayToggle('estimates','Unternehmensausblick',true));
        }
      } else {
        searchPanel.append(controlGroup('Zeitraum',toggles('Kurszeitraum',[['1d','1T'],['1w','1W'],['1m','1M'],['3m','3M'],['6m','6M'],['ytd','YTD'],['1y','1J'],
          ['3y','3J'],['5y','5J'],['10y','10J'],['max','MAX']],settings.range,range=>change({range}))),
          controlGroup('Diagramm',toggles('Kursdarstellung',[['bar','Säulen'],['line','Linie']],settings.priceType,priceType=>change({priceType},false))));
      }
      viewOptions.append(displayToggle('logarithmic','Logarithmische Skala'),displayToggle('valueLabels','Werte im Chart'));
      searchPanel.append(controlGroup('Anzeige',viewOptions));
      renderComparison();
    }

    function drawCharts() {
      for (const chart of charts) chart?.destroy();
      charts = [];
      display.replaceChildren();
      if (!records.length) return;
      const panels = new Map();
      const units = [...new Set(records.map(item=>normalizedKey(item.unit,item.currency)))];
      const closeUnit = records.find(item=>item.metric==='stock-close');
      if (closeUnit) {
        const index = units.indexOf(normalizedKey(closeUnit.unit,closeUnit.currency));
        if (index>1) units.splice(1,0,units.splice(index,1)[0]);
      }
      for (const item of records) {
        const unit = normalizedKey(item.unit,item.currency);
        const id = settings.mode==='price' ? 'all' : settings.view==='separate' ? item.metric :
          settings.view==='units' ? unit : 'combined-' + Math.floor(units.indexOf(unit)/2);
        if (!panels.has(id)) panels.set(id,[]);
        panels.get(id).push(item);
      }
      for (const [id,items] of panels) {
        const pane = el('div','research-chart-pane');
        const legend = el('ul','research-chart-legend');
        let chart;
        const legendButtons = [];
        for (const [index,item] of items.entries()) {
          const legendItem = el('li');
          const dot = el('span',item.estimate ? 'is-forecast' : item.type==='bar' ? 'is-bar' : '');
          dot.style.color = 'var(--research-chart-' + seriesColors[item.color%seriesColors.length] + ')';
          dot.setAttribute('aria-hidden','true');
          const toggle = button('',()=>{
            if (!chart) return;
            const visible = !chart.isDatasetVisible(index);
            chart.setDatasetVisibility(index,visible);
            if (visible) settings.hiddenSeries = settings.hiddenSeries.filter(id=>id!==seriesId(item));
            else settings.hiddenSeries = [...settings.hiddenSeries,seriesId(item)];
            toggle.setAttribute('aria-pressed',String(visible));
            chart.setActiveElements([]);
            chart.update('none');
          },'research-chart-legend-button');
          toggle.setAttribute('aria-pressed',String(!settings.hiddenSeries.includes(seriesId(item))));
          toggle.append(dot,item.label);
          legendButtons.push(toggle);
          legendItem.append(toggle);
          legend.append(legendItem);
        }
        const canvas = el('canvas');
        canvas.tabIndex = 0;
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',(items.length>1 ? 'Chart für ' + stock.name : items[0].label) + '. Pfeiltasten zeigen einzelne Datenpunkte.');
        const readout = el('span','sr-only research-chart-readout');
        readout.setAttribute('aria-live','polite');
        const viewport = el('div','research-chart-viewport');
        viewport.append(canvas,readout);
        pane.append(legend,el('div','research-chart-observation'),viewport);
        display.append(pane);
        try {
          chart = draw(canvas,items,settings);
          if (chart) charts.push(chart);
          else viewport.replaceChildren(el('p','deep-research-muted','Diagramm nicht verfügbar. Werte stehen in der Datentabelle.'));
        } catch (_) {
          window.Chart?.getChart(canvas)?.destroy();
          viewport.replaceChildren(el('p','deep-research-muted','Diagramm nicht verfügbar. Werte stehen in der Datentabelle.'));
        }
        if (!chart) legendButtons.forEach(toggle=>{toggle.disabled = true;});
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
      const heading = el('div','research-chart-range-heading');
      const label = el('span','research-chart-control-label','Zeitraum eingrenzen');
      const reset = button('Alle Daten im Zeitraum',()=>{
        settings.bounds = null;
        update(false);
        sync(lastDateSet[0],lastDateSet.at(-1));
      },'research-chart-range-reset');
      heading.append(label,reset);
      const [from,through] = settings.bounds ?? [lastDateSet[0],lastDateSet.at(-1)];
      const fields = el('div','research-chart-range-fields');
      const controls = ['Von','Bis'].map((caption,index)=>{
        const row = el('div','research-chart-range-field');
        const label = el('label','deep-research-muted',caption);
        const date = el('input','research-chart-select');
        date.type = 'date';
        const slider = el('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = String(lastDateSet.length-1);
        slider.setAttribute('aria-label',caption + ' verschieben');
        label.append(date);
        row.append(label,slider);
        fields.append(row);
        date.addEventListener('change',()=>{
          const other = controls[1-index].date.value;
          const match = !date.value ? -1 : index ? lastDateSet.findLastIndex(value=>value<=date.value) :
            lastDateSet.findIndex(value=>value>=date.value);
          const otherIndex = lastDateSet.indexOf(other);
          if (match<0 || index===0 && match>=otherIndex || index===1 && match<=otherIndex) {
            date.value = lastDateSet[Number(slider.value)];
            return;
          }
          const selected = lastDateSet[match];
          settings.bounds = index ? [other,selected] : [selected,other];
          update(false);
          sync(...settings.bounds);
        });
        slider.addEventListener('input',()=>{
          const other = Number(controls[1-index].slider.value);
          const value = Number(slider.value);
          slider.value = String(index ? Math.max(value,other+1) : Math.min(value,other-1));
          sync(...controls.map(({slider})=>lastDateSet[Number(slider.value)]));
        });
        slider.addEventListener('change',()=>{
          settings.bounds = controls.map(({date})=>date.value);
          update(false);
        });
        return {date,slider};
      });
      function sync(first,last) {
        for (const [index,value] of [first,last].entries()) {
          const {date,slider} = controls[index];
          date.value = value;
          date.min = index ? lastDateSet[lastDateSet.indexOf(first)+1] : lastDateSet[0];
          date.max = index ? lastDateSet.at(-1) : lastDateSet[lastDateSet.indexOf(last)-1];
          slider.value = String(lastDateSet.indexOf(value));
          slider.setAttribute('aria-valuetext',dateFormat.format(day(value)));
        }
        reset.disabled = first===lastDateSet[0] && last===lastDateSet.at(-1);
      }
      sync(from,through);
      bounds.append(heading,fields);
    }
    function update(resetBounds = true) {
      periodCache.clear();
      for (const item of [stock,...settings.peers.map(ticker=>peerIndex.get(ticker)).filter(Boolean)]) {
        startLoad(item,settings.mode);
        if (settings.mode==='financials' && (settings.priceOverlay || item.ticker==='AMZN' ||
          settings.keys.some(id=>valuationMetrics.includes(id)))) startLoad(item,'price');
      }
      const primary = filings.get(stock.ticker);
      if (settings.mode==='financials' && primary?.partial && settings.interval==='annual' && settings.keys.every(id=>id!=='dilutedEps')) {
        settings.interval = 'quarter';
        settings.keys = ['dilutedEps'];
        controls();
      }
      const series = settings.mode==='price' ? priceSeries(null) : fundamentalSeries();
      lastDateSet = [...new Set(series.flatMap(item=>item.points.map(point=>point.date)))].sort();
      const boundsValue = settings.bounds?.every(value=>lastDateSet.includes(value)) ? settings.bounds : null;
      if (!boundsValue) settings.bounds = null;
      records = boundsValue && settings.mode==='price' ? priceSeries(boundsValue) :
        boundsValue ? series.map(item=>{
          const inBounds = date=>date>=boundsValue[0] && date<=boundsValue[1];
          return {...item,points:item.points.filter(point=>inBounds(point.date)),periodDates:item.periodDates?.filter(inBounds)};
        }).filter(item=>item.points.length) : series;
      if (settings.mode==='financials') renderMetrics();
      const describesTtmEps = settings.mode==='financials' && settings.interval==='ttm' &&
        records.some(item=>item.metric==='dilutedEps');
      const notes = [];
      if (settings.mode==='price') notes.push(settings.peers.length ? 'Kursveränderung in EUR ab dem ersten gemeinsamen Handelstag.' :
        (prices.get(stock.ticker)?.basis ?? 'Schlusskurse in EUR.'));
      if (describesTtmEps) notes.push('Das TTM-EPS ist die Summe der vier Quartalswerte.');
      if (settings.mode==='financials' && settings.priceOverlay) notes.push(records.some(item=>item.metric==='stock-close') ?
        'EUR-Schlusskurs am oder kurz vor dem Ende der Berichtsperiode.' : 'Für diese Berichtsperioden liegt kein vergleichbarer EUR-Schlusskurs vor.');
      if (records.some(item=>valuationMetrics.includes(item.metric))) {
        notes.push('Historische Bewertungsmultiplikatoren verbinden den Schlusskurs mit den später veröffentlichten Zahlen der jeweiligen Berichtsperiode.');
      }
      if (records.some(item=>item.metric==='consensusEps')) {
        notes.push('Der Chart zeigt Quartale mit veröffentlichtem EPS-Konsens und gemeldetem EPS in derselben Währung.');
      }
      if (stock.ticker==='MSFT' && records.some(item=>item.metric==='employees')) {
        notes.push('Für Microsoft ist die ungefähre Zahl der Vollzeitkräfte am Geschäftsjahresende angegeben.');
      }
      if (settings.logarithmic && records.some(item=>item.points.some(point=>point.value<=0))) notes.push('Die logarithmische Skala zeigt nur positive Werte.');
      note.hidden = !records.length || !notes.length;
      note.textContent = notes.join(' ');
      paintStatus();
      exportButton.disabled = !records.length;
      if (resetBounds) renderBounds();
      drawCharts();
      renderTable();
    }

    toolbar.append(searchPanel,comparePanel);
    metricEditor.append(metricPanel,chips);
    host.append(toolbar,metricEditor,message,display,bounds,note,actions,tables);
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
      observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-background']});
      controls();
      update();
    });
    return host;
  }

  window.TreehouseResearchCharting = {render,summary,dispose:host=>cleanups.get(host)?.()};
})();
