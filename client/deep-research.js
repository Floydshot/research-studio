(() => {
  'use strict';

  const identifiers = {
    AAPL: 'US0378331005', AMD: 'US0079031078', AMZN: 'US0231351067', ANET: 'US0404132054',
    AVGO: 'US11135F1012', CRWD: 'US22788C1053', GOOGL: 'US02079K3059', META: 'US30303M1027',
    MSFT: 'US5949181045', NET: 'US18915M1071', NOW: 'US81762P1021', NVDA: 'US67066G1040',
    PANW: 'US6974351057', TSM: 'US8740391003'
  };
  const names = { AMZN: 'Amazon.com', META: 'Meta Platforms' };
  const wkns = { AMZN: '906866', META: 'A1JWVX' };
  const licensedPilot = new Set(['AAPL','AMD','AMZN','ANET','CRWD','GOOGL','META','MSFT','NET','NOW','NVDA','PANW']);
  const integer = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
  const percentage = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
  const oneDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const twoDecimals = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formats = new Map();
  const berlinDate = new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',day:'numeric',month:'short',year:'numeric'});
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const label = stock => names[stock.ticker] ?? stock.name;
  const isin = stock => stock.isin || stock.eur_quote?.isin || window.TreehouseResearchListingIsins?.[stock.ticker] || identifiers[stock.ticker];
  const wkn = stock => stock.wkn || wkns[stock.ticker];
  const pct = value => finite(value) ? percentage.format(value) + '%' : '—';
  const signed = (value, suffix = '%') => (value > 0 ? '+' : '') + percentage.format(value) + suffix;
  const percentOf = (value, base) => finite(value) && finite(base) && base > 0 ? 100 * value / base : null;

  const modules = ['fiscal-year','fund','business','price-history','charting','segments','revenue-flow','geography',
    'range-trend','statements','quarterly-results','filings','eps','fair-value','f-score'];
  const dayMs = 86400000;
  const income = [
    ['Umsatz','revenue'], ['Herstellungskosten','costOfRevenue'], ['Bruttogewinn','grossProfit'],
    ['Forschung und Entwicklung','researchAndDevelopment'], ['Technologie und Infrastruktur','technologyAndInfrastructure'],
    ['Fulfillment','fulfillment'], ['Vertrieb und Marketing','marketingAndSales'],
    ['Allgemeine Verwaltung','generalAndAdministrative'], ['Vertrieb und Verwaltung','sellingGeneralAndAdministrative'],
    ['Sonstige Betriebskosten','otherOperatingExpense'], ['Gesamtkosten','totalCosts'], ['Operatives Ergebnis','operatingIncome'],
    ['Ergebnis vor Steuern','incomeBeforeTax'], ['Ertragsteuern','taxProvision'],
    ['Beteiligungsergebnis','equityMethodInvestment'], ['Gewinn','netIncome'], ['Verwässertes EPS','dilutedEps','price']
  ];
  const balance = [
    ['Liquide Mittel','cashAndEquivalents'], ['Marktgängige Wertpapiere','marketableSecurities'],
    ['Forderungen','accountsReceivable'], ['Vorräte','inventories'], ['Umlaufvermögen','currentAssets'],
    ['Sachanlagen','propertyAndEquipment'], ['Geschäfts- oder Firmenwert','goodwill'], ['Bilanzsumme','totalAssets'],
    ['Verbindlichkeiten aus Lieferungen','accountsPayable'], ['Kurzfristige Verbindlichkeiten','currentLiabilities'],
    ['Langfristige Schulden','longTermDebt'], ['Verbindlichkeiten gesamt','totalLiabilities'], ['Eigenkapital','equity']
  ];
  const cash = [
    ['Operativer Cashflow','operatingCashFlow'], ['Investitionscashflow','investingCashFlow'],
    ['Finanzierungscashflow','financingCashFlow'], ['Investitionen in Sachanlagen','capitalExpenditures'],
    ['Investitionen inkl. Leasingtilgung','capexWithLeases'],
    ['Tilgung von Finanzierungsleasing','financeLeasePrincipal'], ['Erlöse aus Sachanlagen','propertyAndEquipmentProceeds'],
    ['Free Cashflow laut Unternehmen','freeCashFlow'],
    ['Aktienrückkäufe','repurchases'], ['Gezahlte Dividenden','dividendsPaid']
  ];
  const ratios = [
    ['Bruttomarge','grossMarginPct','%'], ['EBIT-Marge','operatingMarginPct','%'],
    ['Kapitalrendite','roicPct','%'], ['Gesamtkapitalrendite','returnOnAssetsPct','%'],
    ['Verwässertes EPS','dilutedEps','price']
  ];
  const el = (tag, className = '', text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const fragment = nodes => { const result = document.createDocumentFragment(); result.append(...nodes); return result; };
  function amount(value, currency, compact = false) {
    if (!finite(value) || !/^[A-Z]{3}$/.test(currency ?? '')) return '—';
    const key = currency + ':' + compact;
    if (!formats.has(key)) formats.set(key, new Intl.NumberFormat('de-DE', {
      style: 'currency', currency, maximumFractionDigits: 2,
      ...(compact ? { notation: 'compact', minimumFractionDigits: 0 } : {})
    }));
    return formats.get(key).format(value);
  }
  function sourceLink(label, url) {
    const anchor = el('a', '', label);
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  }
  const sourceUrl = url => typeof url === 'string' && /^https:\/\//.test(url);
  function button(label, event, className = '') {
    const item = el('button', className, label);
    item.type = 'button';
    item.addEventListener('click', event);
    return item;
  }
  function toggleGroup(options, active, onSelect, label) {
    const group = el('div', 'dashboard-toggle-group deep-research-toggles');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    options.forEach((text, index) => {
      const item = button(text, () => onSelect(index));
      item.setAttribute('aria-pressed', String(index === active));
      group.append(item);
    });
    return group;
  }
  function panel(id, title, caption) {
    const section = el('section', 'deep-research-module');
    section.id = 'research-' + id;
    const heading = el('h3', '', title);
    heading.id = section.id + '-title';
    section.setAttribute('aria-labelledby', heading.id);
    const header = el('header', 'deep-research-module-head');
    header.append(heading);
    if (caption) header.append(el('span', 'deep-research-muted', caption));
    section.append(header);
    return section;
  }
  function definition(list, term, value, note = '') {
    const entry = el('div');
    entry.append(el('dt', '', term), el('dd', '', value));
    if (note) entry.append(el('dd', 'deep-research-muted deep-research-delta', note));
    list.append(entry);
  }
  function table(columns, rows, ariaLabel) {
    const scroll = el('div', 'deep-research-table-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', ariaLabel);
    const element = el('table');
    const head = el('thead');
    const title = el('tr');
    for (const column of columns) {
      const cell = el('th', '', column);
      cell.scope = 'col';
      title.append(cell);
    }
    head.append(title);
    const body = el('tbody');
    for (const [label, ...cells] of rows) {
      const row = el('tr');
      const name = el('th', '', label);
      name.scope = 'row';
      row.append(name, ...cells.map(value => {
        const cell = el('td');
        cell.append(value instanceof Node ? value : String(value ?? '—'));
        return cell;
      }));
      body.append(row);
    }
    element.append(head, body);
    scroll.append(element);
    return scroll;
  }
  const reportPeriod = row => row.period ?? (row.year ? String(row.year) : row.periodEnd);
  const reportDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && finite(Date.parse(value))
    ? berlinDate.format(Date.parse(value)) : '—';

  function withHistoricalPrices(section, history, paint) {
    const body = el('div','deep-research-market-body');
    const message = el('p','deep-research-muted','Schlusskurse werden geladen …');
    message.setAttribute('role','status');
    body.append(message);
    section.append(body);
    history.then(result=>{
      if (!section.isConnected) return;
      if ((result?.rows?.length ?? 0) < 2) {
        message.textContent = 'Für diesen Titel liegen derzeit keine vergleichbaren Schlusskurse vor.';
        return;
      }
      paint(body,result);
    });
    return section;
  }

  function priceHistory(stock, history, chartData) {
    const section = panel('price-history',label(stock) + ' · Kursverlauf');
    return withHistoricalPrices(section,history,(body,report)=>{
      const options = [['1 Monat','1m'],['3 Monate','3m'],['1 Jahr','1y'],['Alle','max']];
      function show(index, restoreFocus = false) {
        const period = chartData.view([report],{range:options[index][1]});
        const rows = period.series[0].rows;
        const metrics = el('dl','deep-research-metrics');
        const change = percentOf(rows.at(-1).close-rows[0].close,rows[0].close);
        definition(metrics,'Letzter Schlusskurs',amount(rows.at(-1).close,report.currency),reportDate(period.through));
        definition(metrics,'Kursveränderung',signed(change),`${reportDate(period.from)} – ${reportDate(period.through)}`);
        const controls = toggleGroup(options.map(([name])=>name),index,next=>show(next,true),'Zeitraum des Kursverlaufs');
        const charting = window.TreehouseResearchCharting;
        charting?.dispose(body.querySelector('.research-chart-summary'));
        const chart = charting?.summary({ticker:stock.ticker,label:'Schlusskurs',currency:report.currency,
          unit:'per-share',type:'line',isPrice:true,color:1,points:rows},'Schlusskurse von ' + label(stock));
        const attribution = el('p','deep-research-muted',report.basis);
        const provider = report.sources?.find(([,url])=>sourceUrl(url));
        if (provider) attribution.append(' · ',sourceLink(provider[0],provider[1]));
        body.replaceChildren(...[controls,metrics,chart,attribution].filter(Boolean));
        if (restoreFocus) controls.querySelector('[aria-pressed="true"]')?.focus();
      }
      show(2);
    });
  }

  function relativeStrength(rows) {
    const size = 14;
    if (rows.length <= size) return null;
    let up = 0, down = 0;
    for (let index=1;index<rows.length;index++) {
      const delta = rows[index].close-rows[index-1].close;
      const gain = Math.max(delta,0), loss = Math.max(-delta,0);
      up = index<=size ? up+gain/size : (up*(size-1)+gain)/size;
      down = index<=size ? down+loss/size : (down*(size-1)+loss)/size;
    }
    return up+down ? 100*up/(up+down) : 50;
  }

  function closingTrend(stock, report) {
    const rows = report.rows, last = rows.at(-1);
    const through = Date.parse(last.date);
    const windowRows = rows.filter(row=>Date.parse(row.date)>=through-364*dayMs);
    const fullYear = rows.length>=240 && Date.parse(rows[0].date)<=through-357*dayMs;
    const low = windowRows.reduce((best,row)=>row.close<=best.close ? row : best);
    const high = windowRows.reduce((best,row)=>row.close>=best.close ? row : best);
    const volume = stock.trading_volume;
    const volumes = volume?.unit==='shares' && volume.symbol===report.quoteSymbol &&
      volume.currency===report.quoteCurrency && Array.isArray(volume.rows) && new Map(volume.rows.map(row=>[row.date,row.volume]));
    const volumes20 = rows.length>=20 && volumes ? rows.slice(-20).map(row=>volumes.get(row.date)) : [];
    const averageDailyVolume20 = volumes20.length===20 && volumes20.every(value=>finite(value) && value>=0)
      ? volumes20.reduce((sum,value)=>sum+value,0)/20 : null;
    const movingAverages = [20,50,100,200].filter(days=>rows.length>=days).map(days=>{
      const price = rows.slice(-days).reduce((sum,row)=>sum+row.close,0)/days;
      const previous = rows.length>days ? rows.slice(-days-1,-1).reduce((sum,row)=>sum+row.close,0)/days : null;
      return {days,price,distancePct:percentOf(last.close-price,price),slopePct:previous ? percentOf(price-previous,previous) : null};
    });
    return {fullYear,currency:report.currency,close:last.close,asOf:last.date,from:windowRows[0].date,basis:report.basis,
      rangeLow:{date:low.date,price:low.close},rangeHigh:{date:high.date,price:high.close},
      rsi14:relativeStrength(rows),averageDailyVolume20,movingAverages};
  }

  function rangeAndTrend(stock, history, filing) {
    const section = panel('range-trend','Spanne und Trend');
    return withHistoricalPrices(section,history,(body,report)=>{
      const snapshot = filing?.trendSnapshot;
      const age = Date.now()-Date.parse(snapshot?.asOf);
      const native = snapshot?.ticker===stock.ticker && snapshot?.isin===isin(stock) && snapshot?.currency===stock.currency &&
        age>=0 && age<=8*dayMs && snapshot.asOf>=report.rows.at(-1).date && finite(snapshot.close) && snapshot.close>0 &&
        finite(snapshot.rangeLow?.price) && snapshot.rangeLow.price>0 && finite(snapshot.rangeHigh?.price) &&
        snapshot.rangeHigh.price>=snapshot.rangeLow.price && Array.isArray(snapshot.movingAverages) && sourceUrl(snapshot.sourceUrl);
      const trend = native ? {...snapshot,fullYear:true} : closingTrend(stock,report);
      const metrics = el('dl','deep-research-metrics');
      for (const [heading,row] of [['Tief',trend.rangeLow],['Hoch',trend.rangeHigh]]) {
        definition(metrics,(trend.fullYear ? '52-Wochen-' : '')+heading,amount(row.price,trend.currency),
          `${reportDate(row.date)} · ${signed(percentOf(trend.close-row.price,row.price))} vom Extremwert`);
      }
      if (finite(trend.rsi14)) definition(metrics,'RSI (14)',oneDecimal.format(trend.rsi14));
      if (finite(trend.atrPercent)) definition(metrics,'ATR (14) in % des Kurses',twoDecimals.format(trend.atrPercent)+' %');
      if (finite(trend.averageDailyVolume20)) definition(metrics,'Ø Handelsvolumen (20 Tage)',integer.format(trend.averageDailyVolume20));
      const means = trend.movingAverages.map(({days,price,distancePct,slopePct})=>[
        `SMA ${days}`,amount(price,trend.currency),finite(distancePct) ? signed(distancePct) : '—',finite(slopePct) ? signed(slopePct) : '—'
      ]);
      const attribution = el('p','deep-research-muted',`${trend.basis} · ${reportDate(trend.from)} – ${reportDate(trend.asOf)}`);
      if (native) attribution.append(' · ',sourceLink('Nasdaq-Kurshistorie',trend.sourceUrl));
      body.replaceChildren(metrics);
      if (means.length) body.append(table(['Durchschnitt','Wert','Kurs vs. SMA','Trend vs. Vortag'],means,'Gleitende Durchschnitte'));
      body.append(attribution);
    });
  }

  function quarterlyResults(stock, filing) {
    const fields = [['Umsatz','revenue'],['EBIT','operatingIncome'],['Gewinn','netIncome'],['Verwässertes EPS','dilutedEps']];
    const rows = (filing?.quarters ?? []).filter(row=>reportPeriod(row) && fields.some(([,key])=>finite(row[key])))
      .sort((a,b)=>(b.periodEnd ?? '').localeCompare(a.periodEnd ?? ''));
    if (!rows.length) return null;
    const latest = rows[0], guidance = filing.annualGuidance;
    const reportedAt = row => row.reportedAt ?? (row.sourceUrl && row.sourceUrl===guidance?.sourceUrl &&
      guidance.asOf>=row.periodEnd ? guidance.asOf : null);
    const section = panel('quarterly-results',label(stock) + ' · ' + reportPeriod(latest),filing.currency);
    const body = el('div','deep-research-market-body');
    function show(row) {
      section.querySelector('h3').textContent = label(stock) + ' · ' + reportPeriod(row);
      const metrics = el('dl','deep-research-metrics deep-research-fiscal');
      for (const [title,key] of fields) if (finite(row[key])) {
        definition(metrics,title,amount(row[key],filing.currency,key!=='dilutedEps'));
      }
      const date = reportedAt(row);
      const detail = el('p','deep-research-muted',date ? 'Veröffentlicht am '+reportDate(date) : '');
      if (sourceUrl(row.sourceUrl)) detail.append(date ? ' · ' : '',sourceLink('Originalbericht',row.sourceUrl));
      const consensus = row.epsConsensus;
      if (consensus?.currency===filing.currency && sourceUrl(consensus.sourceUrl) && finite(row.dilutedEps) &&
          finite(consensus.value) && consensus.value>0) {
        const change = percentOf(row.dilutedEps-consensus.value,consensus.value);
        definition(metrics,'EPS-Abweichung',(change>0 ? '+' : '')+twoDecimals.format(change)+' %',
          'Konsens '+amount(consensus.value,filing.currency)+' · '+consensus.provider);
        if (detail.childNodes.length) detail.append(' · ');
        detail.append(sourceLink('EPS-Konsens · '+consensus.provider,consensus.sourceUrl));
      }
      const event = row.reportReaction;
      if (event?.timing==='after-close' && event.symbol===stock.ticker && event.currency===stock.currency &&
          date && event.baseline?.date===date && event.nextSession?.date>date &&
          finite(event.baseline.close) && event.baseline.close>0 && finite(event.nextSession.close) && event.nextSession.close>0 &&
          sourceUrl(event.sourceUrl)) {
        const change = percentOf(event.nextSession.close-event.baseline.close,event.baseline.close);
        definition(metrics,'Kursreaktion am Folgetag',(change>0 ? '+' : '')+twoDecimals.format(change)+' %',
          `Schlusskurse · ${event.symbol} · ${event.currency}`);
        if (detail.childNodes.length) detail.append(' · ');
        detail.append(sourceLink('Historische Schlusskurse',event.sourceUrl));
      }
      body.replaceChildren(...[metrics,detail.childNodes.length ? detail : null].filter(Boolean));
    }
    const recent = rows.slice(0,8);
    if (recent.length>1) {
      const periods = el('select','research-chart-select');
      periods.setAttribute('aria-label','Berichtsperiode auswählen');
      for (const [index,row] of recent.entries()) {
        const option = el('option','',reportPeriod(row));
        option.value = String(index);
        periods.append(option);
      }
      periods.addEventListener('change',()=>show(recent[Number(periods.value)]));
      const controls = el('div','research-chart-controls');
      controls.append(periods);
      section.append(controls);
    }
    show(latest);
    section.append(body,table(['Periode','Veröffentlicht',...fields.map(([title])=>title),'Bericht'],recent.map(row=>[
      reportPeriod(row),reportDate(reportedAt(row)),...fields.map(([,key])=>amount(row[key],filing.currency,key!=='dilutedEps')),
      sourceUrl(row.sourceUrl) ? sourceLink('Originalbericht',row.sourceUrl) : '—'
    ]),'Zuletzt veröffentlichte Ergebnisse'));
    return section;
  }

  function filingsSection(filing) {
    const section = panel('filings','Filings');
    const sources = new Map((filing?.sources ?? []).filter(({url})=>sourceUrl(url)).map(({label,url})=>[url,label]));
    const reports = [
      ...(filing?.annual ?? []).map(row=>({row,kind:'Geschäftsjahr'})),
      ...(filing?.quarters ?? []).map(row=>({row,kind:row.periodType==='interim' ? 'Zwischenbericht' : 'Quartal'}))
    ].filter(({row})=>sourceUrl(row.sourceUrl)).sort((a,b)=>(b.row.periodEnd ?? '').localeCompare(a.row.periodEnd ?? ''));
    const listed = new Set();
    const rows = reports.flatMap(({row,kind})=>{
      const period = reportPeriod(row);
      if (!period || listed.has(row.sourceUrl)) return [];
      listed.add(row.sourceUrl);
      const link = sourceLink(sources.get(row.sourceUrl) ?? 'Originalbericht',row.sourceUrl);
      sources.delete(row.sourceUrl);
      return [[period,kind,reportDate(row.reportedAt),link]];
    });
    if (rows.length) {
      section.append(table(['Berichtsperiode','Berichtstyp','Veröffentlicht','Originalbericht'],rows.slice(0,8),'Veröffentlichte Unternehmensberichte'));
    }
    if (rows.length>8 || sources.size) {
      const details = el('details','deep-research-filing-sources');
      const list = el('ul');
      for (const [url,label] of sources) {
        const item = el('li');
        item.append(sourceLink(label || 'Originaldokument',url));
        list.append(item);
      }
      if (rows.length) details.append(el('summary','','Weitere Berichte und Unternehmensquellen'));
      const target = rows.length ? details : section;
      if (rows.length>8) target.append(table(['Berichtsperiode','Berichtstyp','Veröffentlicht','Originalbericht'],rows.slice(8),'Weitere veröffentlichte Berichte'));
      if (list.childElementCount) target.append(list);
      if (rows.length) section.append(details);
    }
    if (!section.querySelector('a')) section.append(el('p','deep-research-muted','Für diesen Titel liegt derzeit kein verifizierter Berichtslink vor.'));
    return section;
  }

  function epsSection(filing, loading) {
    const section = panel('eps','EPS',filing?.currency);
    const eps = row => finite(row.dilutedEps) ? [row.dilutedEps,row.dilutedEpsBasis ?? 'Verwässert']
      : finite(row.basicEps) ? [row.basicEps,row.basicEpsBasis ?? 'Unverwässert'] : null;
    const options = [
      ['Geschäftsjahre',filing?.annual],
      [(filing?.quarters ?? []).some(row=>row.periodType==='interim') ? 'Zwischenberichte' : 'Quartale',filing?.quarters]
    ].map(([label,rows])=>[label,(rows ?? []).filter(row=>reportPeriod(row) && eps(row)).slice().reverse()])
      .filter(([,rows])=>rows.length);
    if (!options.length) {
      section.append(el('p','deep-research-muted',loading ? 'Ergebnis je Aktie wird geladen …' : 'Für diesen Titel liegt derzeit kein verifiziertes Ergebnis je Aktie vor.'));
      return section;
    }
    const content = el('div','deep-research-eps-body');
    function draw(index, restoreFocus = false) {
      const [label, rows] = options[index];
      const latest = rows[0], [value,basis] = eps(latest);
      const metrics = el('dl','deep-research-metrics deep-research-fiscal');
      definition(metrics,'Ergebnis je Aktie',amount(value,filing.currency),`${reportPeriod(latest)} · ${basis}`);
      const firstEight = rows.slice(0,8).map(row=>{
        const [value,basis] = eps(row);
        const url = row.epsSourceUrl ?? row.sourceUrl;
        return [reportPeriod(row),amount(value,filing.currency),basis,reportDate(row.reportedAt),sourceUrl(url) ? sourceLink('Bericht',url) : '—'];
      });
      const controls = options.length>1 ? toggleGroup(options.map(([label])=>label),index,next=>draw(next,true),'EPS-Zeitraum') : null;
      content.replaceChildren(...[controls,metrics,table(['Periode','EPS','Basis','Veröffentlicht','Originalbericht'],firstEight,'Ergebnis je Aktie · '+label)].filter(Boolean));
      if (restoreFocus) controls?.querySelector('[aria-pressed="true"]')?.focus();
    }
    draw(options.length>1 ? 1 : 0);
    section.append(content);
    if (filing?.methods?.shareBasis) section.append(el('p','deep-research-muted',filing.methods.shareBasis));
    return section;
  }
  function compactMetric(value) {
    if (!finite(value)) return '—';
    if (Math.abs(value) >= 1e9) return oneDecimal.format(value/1e9) + ' Mrd.';
    if (Math.abs(value) >= 1e6) return oneDecimal.format(value/1e6) + ' Mio.';
    return integer.format(value);
  }
  const reportFields = filing => Object.entries(window.TreehouseResearchChartData?.reportMetrics(filing) ?? {})
    .map(([key,{label,unit}])=>[label,key,({percent:'%', 'per-share':'price', multiple:'multiple', shares:'number',count:'number'})[unit]]);

  function fundOverview(filing) {
    const fund = filing.fund;
    const section = panel('fund','Fondskennzahlen',fund.asOf ? berlinDate.format(Date.parse(fund.asOf)) : '');
    const stats = el('dl','deep-research-metrics deep-research-fiscal');
    const entries = [
      ['Fondsvermögen',finite(fund.netAssets)?amount(fund.netAssets,filing.currency,true):null], ['NAV je Anteil',finite(fund.nav)?amount(fund.nav,filing.currency):null],
      ['Laufende Kosten (TER)',finite(fund.ter)?twoDecimals.format(fund.ter)+' %':null],
      ['Positionen',finite(fund.holdings) ? integer.format(fund.holdings) : null],
      ['KGV des Fonds',finite(fund.priceEarnings)?twoDecimals.format(fund.priceEarnings)+'×':null],
      ['KBV des Fonds',finite(fund.priceBook)?twoDecimals.format(fund.priceBook)+'×':null],
      ['Gewinnverwendung',fund.incomeTreatment],['Nachbildung',fund.replication]
    ];
    for (const [label,value] of entries) if (value) definition(stats,label,value);
    section.append(stats);
    if (fund.allocation?.length) section.append(table(['Branche','Anteil am Marktwert'],fund.allocation.map(({name,weight})=>[
      name,finite(weight)?twoDecimals.format(weight)+' %':'—'
    ]),'Branchenaufteilung des ETF'));
    if (filing.sources?.[0]?.url) section.append(sourceLink('Fondsprofil öffnen',filing.sources[0].url));
    return section;
  }

  function fiscal(years, currency, filing) {
    const last = years.at(-1), previous = years.at(-2);
    const section = panel('fiscal-year', 'Geschäftsjahr ' + last.year, currency);
    const metrics = el('dl', 'deep-research-metrics deep-research-fiscal');
    const regularFields = [
      ['Umsatz','revenue'], ['EBIT','operatingIncome'], ['EBIT-Marge','operatingMarginPct','%'],
      ['Gewinn','netIncome'], ['Free Cashflow','freeCashFlowBeforeFinanceLeases'],
      ['ROIC (nach Steuern)','roicPct','%'], ['Gewinn je Aktie (verwässert)','dilutedEps','price']
    ];
    const specific = reportFields(filing);
    const fields = [...specific,...regularFields].slice(0,specific.length ? 16 : regularFields.length);
    for (const [caption,key,unit] of fields) {
      if (!finite(last[key])) continue;
      const change = finite(previous?.[key]) ? unit === '%' ? last[key]-previous[key]
        : previous[key] > 0 ? percentOf(last[key]-previous[key],previous[key]) : null : null;
      const value = unit === '%' ? oneDecimal.format(last[key]) + ' %'
        : unit === 'price' ? twoDecimals.format(last[key]) : unit === 'multiple' ? twoDecimals.format(last[key]) + '×' : compactMetric(last[key]);
      definition(metrics,caption,value,finite(change)
        ? (change > 0 ? '+' : '') + oneDecimal.format(change) + (unit === '%' ? ' PP' : ' %') + ' zum Vorjahr' : '');
    }
    section.append(metrics);
    if (finite(last.netIncome) && finite(previous?.netIncome)) {
      const difference = last.netIncome-previous.netIncome;
      const drivers = [
        ['Umsatz','revenue',1], ['Gesamtkosten','totalCosts',-1],
        ['sonstiges Ergebnis','otherIncome',1], ['Steuern','taxProvision',-1]
      ].filter(([,key])=>finite(last[key]) && finite(previous[key]))
        .map(([name,key,sign])=>[name,sign*(last[key]-previous[key])])
        .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,3);
      const note = el('p','deep-research-year-summary');
      note.append(el('strong','','Was sich geändert hat: '),difference === 0
        ? 'Der Gewinn lag wie im Vorjahr bei ' + compactMetric(last.netIncome) + ' ' + currency + '.'
        : 'Der Gewinn ' + (difference < 0 ? 'sank' : 'stieg') + ' um ' + compactMetric(Math.abs(difference))
          + ' auf ' + compactMetric(last.netIncome) + ' ' + currency + '.');
      if (drivers.length) note.append(' Größte Beiträge: ' + drivers.map(([name,value])=>
        name + ' ' + (value > 0 ? '+' : '') + compactMetric(value)).join(', ') + ' ' + currency + '.');
      section.append(note);
    }
    return section;
  }
  function profile(stock, filing) {
    const facts = filing?.profile;
    const section = panel('business', 'Geschäftsmodell');
    if (facts?.description) section.append(el('p','deep-research-business-copy',facts.description));
    const rows = [
      ['Branche',stock.cluster], ['Hauptsitz',facts?.headquarters], ['Fondsanbieter',facts?.manager],
      ['CEO',facts?.ceo], ['Mitarbeiter',finite(facts?.employees) ? integer.format(facts.employees) : null],
      ['Gegründet',facts?.founded], ['Börsennotiert seit',facts?.ipo], ['Geschäftsjahr endet',facts?.fiscalYearEnd], ['Börse',facts?.exchange || stock.exchange], ['Berichtswährung',filing?.currency ?? stock.currency]
    ];
    const metrics = el('dl','deep-research-metrics');
    rows.filter(([,value])=>value).forEach(([key,value])=>definition(metrics,key,value));
    section.append(metrics);
    return section;
  }
  function breakdown(id, title, rows, years, currency, options, detail) {
    const section = panel(id,title,currency);
    const content = window.TreehouseResearchBreakdown?.render({ rows, years, currency, title, options, detail });
    if (content) section.append(content);
    return section;
  }
  function earningsFlow(stock,filing) {
    const section = panel('revenue-flow',label(stock) + ': Wohin fließt der Umsatz?',filing.currency);
    const flow = window.TreehouseResearchSankey?.render({years:filing.annual,quarters:filing.quarters,
      currency:filing.currency,initialPeriod:filing.quarters?.at(-1)?.period,
      interimLabel:window.TreehouseResearchChartData?.interimPeriods(filing) ? 'Zwischenbericht' : 'Quartal',
      subtractFinanceLeases:filing.freeCashFlowBasis!=='cashCapex'});
    if (flow) section.append(flow);
    return section;
  }
  function piotroskiPeriods(filing) {
    const annual = filing.annual;
    if (annual.some(row=>row.fScoreFactors?.length===9)) return annual.filter(row=>row.fScoreFactors?.length===9);
    if (filing.breakdownBase==='rentalRevenue' || annual.some(row=>finite(row.bankTotalIncome) ||
      finite(row.insuranceRevenue) || finite(row.reinsuranceRevenue) || finite(row.businessVolume) ||
      finite(row.grossWrittenPremiumsAndOtherRevenue) || finite(row.operatingCapitalGeneration))) return [];
    const ratio = (value,base)=>finite(value) && finite(base) && base>0 ? value/base : null;
    const factors = (current,prior,earlier) => {
      const newerReturn=ratio(current.netIncome,prior?.totalAssets);
      const earlierReturn=ratio(prior?.netIncome,earlier?.totalAssets);
      const leverage=(a,b)=>ratio(a?.longTermDebt,(a?.totalAssets+b?.totalAssets)/2);
      const compare=(a,b,direction=1)=>finite(a) && finite(b) ? direction*(a-b)>0 : null;
      return [
        ['Positive Gesamtkapitalrendite',compare(newerReturn,0)],
        ['Positiver operativer Cashflow',compare(current.operatingCashFlow,0)],
        ['Höhere Gesamtkapitalrendite',compare(newerReturn,earlierReturn)],
        ['Operativer Cashflow über Nettogewinn',compare(current.operatingCashFlow,current.netIncome)],
        ['Geringere langfristige Verschuldung',compare(leverage(current,prior),leverage(prior,earlier),-1)],
        ['Höherer Liquiditätsgrad',compare(ratio(current.currentAssets,current.currentLiabilities),ratio(prior?.currentAssets,prior?.currentLiabilities))],
        ['Keine Ausgabe von Stammaktien',finite(current.commonSharesIssued)?current.commonSharesIssued===0:null],
        ['Höhere Bruttomarge',compare(ratio(current.grossProfit,current.revenue),ratio(prior?.grossProfit,prior?.revenue))],
        ['Höherer Kapitalumschlag',compare(ratio(current.revenue,prior?.totalAssets),ratio(prior?.revenue,earlier?.totalAssets))]
      ].map(([label,passed])=>({label,passed}));
    };
    return annual.flatMap((row,index)=>{
      const prior=annual[index-1], earlier=annual[index-2];
      if (!prior || prior.year!==row.year-1 || !finite(row.revenue)) return [];
      const score=factors(row,prior,earlier?.year===row.year-2?earlier:undefined);
      return score.some(({passed})=>passed!==null) ? [{...row,fScoreFactors:score}] : [];
    });
  }
  function piotroski(periods, year) {
    const section = panel('f-score','Piotroski F-Score');
    const details = el('div');
    function draw(index) {
      const {year,fScoreFactors} = periods[index];
      const selected = toggleGroup(periods.map(row=>String(row.year)),index,draw,'Geschäftsjahr für Piotroski F-Score');
      const scores = fScoreFactors.map(item=>item.passed);
      const passed = scores.filter(value=>value===true).length;
      const unknown = scores.filter(value=>typeof value!=='boolean').length;
      const score = el('p','deep-research-flow-total',(unknown ? passed + '–' + (passed+unknown) : passed) + ' / 9');
      const result = el('div','deep-research-piotroski-result');
      result.append(el('span','deep-research-muted','Score ' + year),score);
      if (unknown) result.append(el('span','deep-research-muted',unknown + (unknown===1 ? ' Test offen' : ' Tests offen')));
      const layout = el('div','deep-research-piotroski-layout');
      const focus = details.contains(document.activeElement);
      layout.append(table(['Test '+year,'Ergebnis'],fScoreFactors.map((item,i)=>[
        item.label,scores[i]===true ? 'Erfüllt' : scores[i]===false ? 'Nicht erfüllt' : '—'
      ]),'Piotroski F-Score'),result);
      details.replaceChildren(selected,layout);
      if (focus) selected.querySelector('[aria-pressed="true"]')?.focus();
    }
    if (!periods.length) return section;
    section.append(details);
    draw(Math.max(0,periods.findIndex(row=>row.year===year)));
    return section;
  }
  function statements(years,currency,filing) {
    const section = panel('statements','Abschlüsse',currency);
    const content = el('div');
    section.append(content);
    const withRatios = row=>({...row, grossMarginPct:percentOf(row.grossProfit,row.revenue),
      operatingMarginPct:percentOf(row.operatingIncome,row.revenue),
      capexWithLeases:finite(row.capitalExpenditures) && finite(row.financeLeasePrincipal)
        ? row.capitalExpenditures + row.financeLeasePrincipal : null});
    const quarters = (filing.quarters ?? []).map(withRatios);
    const annual = years.map(withRatios), latest = annual.at(-1).year;
    const guidance = filing.annualGuidance;
    const estimates = [1,2,3].map(offset=>({year:latest+offset,estimate:true}));
    const annualRange = (nineMonths,range) => finite(nineMonths) && range?.length===2 && range.every(finite)
      ? range.map(end=>nineMonths+end) : undefined;
    if (guidance?.year===latest+1) {
      const directRanges = Object.entries(guidance).filter(([key,value])=>
        !key.startsWith('q4') && Array.isArray(value) && value.length===2 && value.every(finite));
      estimates[0].ranges = Object.fromEntries(directRanges);
      estimates[0].ranges.revenue ??= annualRange(guidance.nineMonthRevenue,guidance.q4Revenue);
      estimates[0].ranges.operatingIncome ??= annualRange(guidance.nineMonthOperatingIncome,guidance.q4OperatingIncome);
      if (finite(guidance.cashCapitalExpenditures)) estimates[0].approximate = {capitalExpenditures:guidance.cashCapitalExpenditures};
    }
    const cashFields = filing.freeCashFlowBasis==='cashCapex'
      ? cash.map(([label,key])=>[key==='freeCashFlow' ? 'Freier Cashflow (berechnet)' : label,key]) : cash;
    const incomeFields = guidance?.subscriptionRevenue ? [...income,['Abonnementumsatz','subscriptionRevenue']] : income;
    const sectorFields=reportFields(filing);
    const balanceKeys=new Set(['customerLoans','customerDeposits','equityAttributable','contractualServiceMargin','riskWeightedAssets','financingDebt']);
    const cashKeys=new Set(['ffo','affo','operatingCapitalGeneration','adjustedFreeCashFlow','assetPurchases']);
    const specificIncome=sectorFields.filter(([,key,kind])=>!kind && !balanceKeys.has(key) && !cashKeys.has(key));
    const sets = [['GuV',[...specificIncome,...incomeFields]],['Bilanz',[...balance,...sectorFields.filter(([,key])=>balanceKeys.has(key))]],['Cashflow',[...cashFields,...sectorFields.filter(([,key])=>key==='assetPurchases')]],
      ['Kennzahlen',[...sectorFields,...ratios]]];
    let statement = 'GuV', quarterly = false, mode = 0;
    function draw(focusGroup) {
      const rows = quarterly ? quarters : annual, chronological = quarterly ? rows : [...annual,...estimates];
      const available = sets.filter(([,metrics])=>metrics.some(([,key])=>rows.some(row=>finite(row[key]))));
      const index = Math.max(0,available.findIndex(([title])=>title===statement));
      const [title,metrics] = available[index] ?? [statement,[]];
      statement = title;
      const columns = ['Kennzahl',...chronological.map(row=>(row.period ?? String(row.year)) + (row.estimate ? 'E' : ''))];
      const fields=metrics.filter(([,key])=>rows.some(row=>finite(row[key])) || !quarterly && estimates.some(row=>row.ranges?.[key] || finite(row.approximate?.[key])));
      function display(row,key,kind) {
        if (row.estimate) {
          const range = row.ranges?.[key];
          const approx = row.approximate?.[key];
          if (mode!==0) return '—';
          return range ? range.map(compactMetric).join(' – ') : finite(approx) ? 'ca. '+compactMetric(approx) : '—';
        }
        if (!finite(row[key])) return '—';
        if (mode===1) return kind ? '—' : pct(percentOf(row[key],row.revenue));
        if (mode===2) {
          const previous = quarterly ? rows.find(r=>r.period===row.period.replace(/\d{4}$/,String(Number(row.period.slice(-4))-1)))
            : rows.find(r=>r.year===row.year-1);
          if (!finite(previous?.[key])) return '—';
          const change = row[key]-previous[key];
          if (kind==='%') return signed(change,' PP');
          return previous[key]!==0 ? signed(100*change/Math.abs(previous[key])) : '—';
        }
        return kind==='%' ? pct(row[key]) : kind==='price' ? twoDecimals.format(row[key])
          : kind==='multiple' ? twoDecimals.format(row[key]) + '×' : compactMetric(row[key]);
      }
      const controls = el('div','deep-research-statement-controls');
      const sectionControls = toggleGroup(available.map(([name])=>name),index,value=>{statement=available[value][0];draw('statement');},'Rechnung');
      controls.append(sectionControls);
      const periodControls = toggleGroup(['Jahre',window.TreehouseResearchChartData?.interimPeriods(filing) ? 'Zwischenberichte' : 'Quartale'],Number(quarterly),value=>{quarterly=Boolean(value);draw('period');},'Zeitraum');
      if (quarters.length) controls.append(periodControls);
      const modes = [['Betrag',0],['Veränderung',2]];
      if (rows.some(row=>row.revenue>0)) modes.splice(1,0,['% vom Umsatz',1]);
      if (!modes.some(([,value])=>mode===value)) mode=0;
      const modeControls = toggleGroup(modes.map(([text])=>text),modes.findIndex(([,value])=>value===mode),
        value=>{mode=modes[value][1];draw('mode');},'Anzeigen als');
      controls.append(modeControls);
      const csv = button('CSV',()=>{
        const csvValue = value => '"' + String(value ?? '').replaceAll('"','""') + '"';
        const rawRows = fields.map(([label,key])=>[label,...chronological.map(row=>row.estimate ? row.ranges?.[key]?.join(' – ') ?? row.approximate?.[key] : row[key])]);
        const data = [columns,...rawRows].map(row=>row.map(csvValue).join(',')).join('\n');
        const href = URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));
        const anchor = el('a');
        anchor.href = href;
        anchor.download = 'financial-statement-' + currency.toLowerCase() + '.csv';
        anchor.click();
        setTimeout(()=>URL.revokeObjectURL(href),0);
      },'deep-research-action');
      controls.append(csv);
      content.replaceChildren(controls,table(columns,fields.map(([label,key,kind])=>[
        label,...chronological.map(row=>display(row,key,kind))
      ]),title));
      if (!quarterly) {
        const estimateNote = el('p','deep-research-muted','E = Ausblick. Ein Strich kennzeichnet einen fehlenden Ausblick für die jeweilige Kennzahl.');
        if (guidance?.sourceUrl) estimateNote.append(' ',sourceLink('Unternehmensausblick ' + guidance.year,guidance.sourceUrl));
        content.append(estimateNote);
      }
      if (mode===2) content.append(el('p','deep-research-muted','Veränderung gegenüber dem entsprechenden Vorjahreszeitraum.'));
      if (statement==='Cashflow' && filing.freeCashFlowBasis==='cashCapex') content.append(el('p','deep-research-muted',filing.methods.freeCashFlow));
      const source = quarterly ? rows.at(-1)?.sourceUrl : filing.sources?.[0]?.url;
      if (source) content.append(sourceLink('Bericht öffnen',source));
      ({statement:sectionControls,period:periodControls,mode:modeControls})[focusGroup]?.querySelector('[aria-pressed="true"]')?.focus();
    }
    draw();
    return section;
  }
  function dayChange(stock, quote, eurHistory) {
    if (!quote) return null;
    if (quote.eurQuote) {
      const last = window.TreehouseEurMarket?.listingHistory(stock)
        .findLast(row=>row.date < quote.date);
      return last ? { value: 100*(quote.value/last.close-1), from: last.date, through: quote.date } : null;
    }
    const period = !quote.intraday && eurHistory(stock,'price_returns')?.periods?.['1d'];
    return period?.end===quote.date && finite(period.value) ? {value:period.value,from:period.start,through:period.end} : null;
  }

  let mounted,clear,shoppingValuation;
  function mount({root,search}) {
    if (mounted) return;
    const headline = root.querySelector('#deep-research-heading');
    const content = root.querySelector('#deep-research-content');
    const input = search.querySelector('input');
    const results = search.querySelector('#deep-research-results');
    const status = el('span','sr-only');
    status.setAttribute('aria-live','polite');
    search.append(status);
    let context, activeTicker, provider, providerState='', request, matches=[];
    const filings = new Map();
    const priceReports = new WeakMap();
    const epsReports = new Map();
    const readings = new Map();
    const estimates = new Map();
    shoppingValuation = id => context?.project==='floyd' ? estimates.get(id) ?? null : null;
    let estimateRequest;
    const ratingStorageKey = id => 'treehouse-floyd-fair-value:' + id;
    function tabRating(id,refreshedAt) {
      if (!refreshedAt) return null;
      try {
        const saved = JSON.parse(sessionStorage.getItem(ratingStorageKey(id)) ?? 'null');
        return saved?.refreshedAt===refreshedAt && Number.isInteger(saved.stars) && saved.stars>=1 && saved.stars<=5
          ? {stars:saved.stars,date:saved.date ?? null} : null;
      } catch (_) {return null;}
    }
    function retainTabRating(id,data) {
      if (!Number.isInteger(data.rating?.stars) || !data.refreshedAt) return;
      try {
        sessionStorage.setItem(ratingStorageKey(id),JSON.stringify({
          refreshedAt:data.refreshedAt,stars:data.rating.stars,date:data.rating.date
        }));
      } catch (_) { /* The in-memory reading remains available. */ }
    }

    function stockUrl(ticker) {
      const url = new URL(location.href);
      if (ticker!==url.searchParams.get('stock')) url.hash='';
      if (ticker) url.searchParams.set('stock',ticker);
      else url.searchParams.delete('stock');
      return url;
    }
    function searchResults() {
      const value = input.value.trim(), canonical = value.toUpperCase();
      const local = context?.catalog.find(stock=>[isin(stock),wkn(stock),stock.ticker].includes(canonical));
      const displayed = context?.catalog.filter(stock=>names[stock.ticker]?.toUpperCase().startsWith(canonical)) ?? [];
      matches = value ? [...new Set([local,...displayed,...(context?.find(value) ?? [])].filter(Boolean))].slice(0,8) : [];
      results.replaceChildren(...matches.map(stock=>{
        const item = button('',()=>select(stock.ticker),'deep-research-result');
        item.append(context.companyLogo(stock.ticker,'stock-symbol'),el('strong','',label(stock)),el('span','deep-research-muted',stock.ticker));
        return item;
      }));
      if (value && !matches.length) results.append(el('p','deep-research-search-empty','No matching stocks.'));
      results.hidden = !value;
      status.textContent = value ? matches.length + ' matching stocks' : '';
    }
    function select(ticker, navigate = true) {
      if (activeTicker!==ticker) {
        if (filings.get(activeTicker)===null) filings.delete(activeTicker);
        request?.abort();
        request=undefined;
        estimateRequest?.abort();
        estimateRequest=undefined;
        provider=null;
        providerState='';
      }
      activeTicker=ticker;
      input.value='';
      results.hidden=true;
      const url = stockUrl(ticker);
      if (navigate && location.href!==url.href) history.pushState(history.state,'',url);
      const stock = context?.catalog.find(item=>item.ticker===ticker);
      if (stock && canRequest(stock)) {
        provider = readings.get(isin(stock));
        providerState = 'reading';
      }
      render();
      if (stock && canRequest(stock)) requestProvider(stock);
      if (navigate) (root.querySelector('h2') ?? input).focus();
    }
    function title(text) {
      const heading = el('h2','',text);
      heading.tabIndex = -1;
      return heading;
    }
    function directoryGrid(stocks) {
      const grid = el('div','deep-research-directory');
      for (const stock of stocks) {
        const tile = el('a','deep-research-stock-link');
        tile.href = stockUrl(stock.ticker);
        tile.addEventListener('click',event=>{
          if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          select(stock.ticker);
        });
        tile.append(context.companyLogo(stock.ticker,'stock-symbol'),el('strong','',label(stock)),el('span','deep-research-muted',stock.ticker));
        grid.append(tile);
      }
      return grid;
    }
    function directory() {
      const groups = [['growth','Growth Stocks'],['dividends','Dividend Stocks'],['etfs','ETFs']];
      const sections = document.createDocumentFragment();
      for (const [group,caption] of groups) {
        const stocks = context.directoryGroups?.[group];
        if (!stocks?.length) continue;
        const section = el('section','deep-research-directory-group');
        const heading = title(caption);
        heading.id = 'research-directory-' + group;
        section.setAttribute('aria-labelledby',heading.id);
        (sections.childElementCount ? section : headline).append(heading);
        section.append(directoryGrid(stocks));
        sections.append(section);
      }
      if (sections.childElementCount) content.append(sections);
      else content.append(el('p','deep-research-muted','Über Search Stocks findest du Titel im Treehouse-Katalog.'));
    }
    function updateRating(stock) {
      const previous = headline.querySelector('.deep-research-rating');
      if (!previous || stock.ticker!==activeTicker || root.hidden) return;
      const keepFocus = previous.contains(document.activeElement);
      const next = rating(stock);
      previous.replaceWith(next);
      if (keepFocus) next.focus({preventScroll:true});
    }
    async function requestProvider(stock, refresh = false) {
      if (!canRequest(stock) || request) return;
      const controller = new AbortController();
      request = controller;
      providerState = refresh ? 'loading' : 'reading';
      updateRating(stock);
      const id = isin(stock);
      try {
        const response = await fetch('/api/projects/floyd/deep-research/' + encodeURIComponent(id),{
          method: refresh ? 'POST' : 'GET', signal:controller.signal, cache:'no-store'
        });
        if (request!==controller) return;
        if (response.status===401) providerState='sign-in';
        else if (!response.ok) providerState='unavailable';
        else {
          const data = await response.json();
          if (request!==controller) return;
          const existing = readings.get(id);
          if (data.rating && !data.autoEnabled) retainTabRating(id,data);
          const retained = existing?.refreshedAt===data.refreshedAt ? existing?.rating : null;
          const displayedRating = data.rating ?? retained ?? tabRating(id,data.refreshedAt);
          provider = {...data,rating:displayedRating};
          readings.set(id,provider);
          providerState=data.status || 'unavailable';
          if (refresh) requestEstimate(stock,filings.get(stock.ticker));
        }
      } catch (_) {
        if (request===controller) providerState='unavailable';
      } finally {
        if (request===controller) {request=undefined;updateRating(stock);}
      }
    }
    function canRequest(stock) {
      return context.project==='floyd' && licensedPilot.has(stock.ticker) && Boolean(isin(stock));
    }
    function estimateIsin(stock,filing) {
      const id = filing?.isin || isin(stock);
      return context.project==='floyd' && !filing?.fund && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(id ?? '') ? id : null;
    }
    function fairValueSection(stock,filing,loadingFiling) {
      const section = panel('fair-value','Fair Value');
      const id = estimateIsin(stock,filing);
      if (!id) {
        const message = loadingFiling ? 'Wertpapierdaten werden geladen …'
          : filing?.fund ? 'Das Fair-Value-Modell bewertet Unternehmensaktien. Für ETFs ist der Nettoinventarwert je Anteil die Bezugsgröße.'
          : context.project!=='floyd' ? 'Eulerpool-Bewertungen sind im persönlichen Floyd-Bereich abrufbar.'
          : 'Für diesen Titel fehlt eine verifizierte ISIN.';
        section.append(el('p','deep-research-muted',message));
        return section;
      }
      const reading = estimates.get(id);
      const valuation = reading?.valuation;
      const busy = estimateRequest?.isin===id;
      section.setAttribute('aria-busy',String(busy));
      if (valuation) {
        const values = el('dl','deep-research-metrics deep-research-fiscal');
        const currency = valuation.currency;
        definition(values,'Fair Value je Aktie',amount(valuation.value,currency));
        if (finite(valuation.low) && finite(valuation.high)) definition(values,'Bewertungsspanne',amount(valuation.low,currency)+' – '+amount(valuation.high,currency));
        if (finite(valuation.price)) definition(values,'Vergleichskurs',amount(valuation.price,currency),reportDate(valuation.priceDate));
        if (finite(valuation.upside)) definition(values,'Abstand zum Kurs',signed(valuation.upside));
        section.append(values);
      }
      const toolbar = el('div','deep-research-valuation-toolbar');
      const action = button(busy && estimateRequest.refresh ? 'Lädt…' : 'Load Fair Value',()=>requestEstimate(stock,filing,true),'deep-research-action');
      action.disabled = Boolean(busy || reading?.dailyAvailable===false || ['not-configured','rate-limited','sign-in','access-denied'].includes(reading?.status));
      toolbar.append(action,sourceLink('Data by Eulerpool','https://eulerpool.com/'));
      section.append(toolbar);
      const metadata = valuation && reading.refreshedAt ? 'Abgerufen am '+berlinDate.format(Date.parse(reading.refreshedAt)) : '';
      const status = reading?.status;
      const messages = {
        'not-configured':'Für den Abruf fehlt ein API-Key.', 'rate-limited':'Das Eulerpool-Abruflimit ist erreicht.',
        'sign-in':'Bitte erneut im Floyd-Bereich anmelden.', 'access-denied':'Der Eulerpool-Zugang hat keine Berechtigung für diesen Abruf.',
        'unavailable':'Für diesen Titel konnte Eulerpool aktuell keinen Fair Value liefern.',
        'empty':'Ein Fair Value liegt vor, sobald Eulerpool eine Bewertung für diesen Titel liefert.'
      };
      const message = metadata || (reading?.dailyAvailable===false ? 'Der nächste Abruf ist ab Mitternacht (Berlin) möglich.' : messages[status]);
      if (message) section.append(el('p','deep-research-muted',message));
      return section;
    }
    function updateEstimate(stock,filing) {
      const old = content.querySelector('#research-fair-value');
      if (!old || stock.ticker!==activeTicker || root.hidden) return;
      const focused = old.contains(document.activeElement);
      const next = fairValueSection(stock,filing,false);
      old.replaceWith(next);
      if (focused) {
        next.tabIndex = -1;
        next.focus({preventScroll:true});
      }
    }
    async function requestEstimate(stock,filing,refresh = false) {
      const id = estimateIsin(stock,filing);
      if (!id || estimateRequest) return;
      const controller = new AbortController();
      const pending = {isin:id,refresh,abort:()=>controller.abort()};
      estimateRequest=pending;
      updateEstimate(stock,filing);
      try {
        const response = await fetch('/api/projects/floyd/deep-research/'+encodeURIComponent(id)+'/valuation',{
          method:refresh ? 'POST' : 'GET',signal:controller.signal,cache:'no-store'
        });
        const data = response.ok ? await response.json() : {status:response.status===401 ? 'sign-in' : 'unavailable'};
        if (estimateRequest!==pending) return;
        const existing = estimates.get(id);
        const retained = existing?.refreshedAt===data.refreshedAt ? existing?.valuation : null;
        estimates.set(id,{...data,valuation:data.valuation ?? retained});
        if (data.valuation) window.dispatchEvent(new Event('treehouse:eulerpool-valuation'));
        if (refresh && canRequest(stock)) requestProvider(stock);
      } catch (_) {
        if (estimateRequest===pending) estimates.set(id,{...estimates.get(id),status:'unavailable'});
      } finally {
        if (estimateRequest===pending) {
          estimateRequest=undefined;
          updateEstimate(stock,filing);
        }
      }
    }
    function rating(stock) {
      const box = el('div','deep-research-rating');
      box.tabIndex = -1;
      const stars = provider?.rating?.stars;
      const stamp = Date.parse(provider?.refreshedAt);
      const value = el('strong','',finite(stars) ? stars + ' / 5' : '—');
      const details = [
        provider?.rating?.date && 'Eulerpool-Modell vom ' + provider.rating.date,
        finite(stamp) && 'Letzter Abruf: ' + berlinDate.format(stamp)
      ].filter(Boolean);
      if (details.length) value.title = details.join(' · ');
      const busy = ['loading','reading'].includes(providerState);
      box.setAttribute('aria-busy',String(busy));
      const action = button(providerState==='loading' ? 'Lädt…' : 'Load Rating',()=>requestProvider(stock,true),'deep-research-action');
      action.disabled = busy || provider?.dailyAvailable===false || ['not-configured','rate-limited','sign-in'].includes(providerState);
      const messages = {'not-configured':'API-Key fehlt','rate-limited':'Eulerpool-Limit erreicht','sign-in':'Erneut anmelden',
        'unavailable':'Eulerpool Rating nicht verfügbar','access-denied':'Eulerpool-Zugriff fehlt'};
      const message = messages[providerState] || (provider?.dailyAvailable===false && 'Nächster Abruf ab Mitternacht (Berlin).');
      if (message) action.title = message;
      box.append(el('span','deep-research-muted','Eulerpool Rating'),value,action);
      if (finite(stars)) box.append(sourceLink('Data by Eulerpool','https://eulerpool.com/'));
      return box;
    }
    function companyHeader(stock,filing) {
      const header = el('header','deep-research-company');
      const securityIsin = filing?.isin || isin(stock);
      const securityWkn = filing?.wkn || wkn(stock);
      const keys = [stock.ticker,securityIsin && 'ISIN ' + securityIsin,securityWkn && 'WKN ' + securityWkn].filter(Boolean);
      const identifiers = el('p','deep-research-muted deep-research-identifiers deep-research-security-ids');
      identifiers.append(...keys.map(key=>el('span','',key)));
      header.append(context.companyLogo(stock.ticker,'stock-symbol deep-research-logo',undefined,true),title(label(stock)),identifiers);
      const quote = context.quoteEUR(stock);
      const change = dayChange(stock,quote,context.eurHistory);
      const quoteLine = el('div','deep-research-quote');
      const quoteValue = el('strong','',amount(quote?.value,'EUR'));
      quoteValue.title = context.quoteProvenance(stock,quote);
      quoteLine.append(quoteValue);
      if (change) {
        const mark = el('span',change.value<0 ? 'is-negative' : 'is-positive',signed(change.value));
        mark.title = change.from + ' → ' + change.through + ' · EUR price change';
        quoteLine.append(mark);
      }
      header.append(quoteLine);
      if (quote?.date) {
        const source = el('span','deep-research-muted deep-research-identifiers deep-research-quote-source');
        source.append(el('span','',quote.eurQuote?.venue || 'EUR'),el('span','',quote.date));
        header.append(source);
      }
      if (canRequest(stock)) header.append(rating(stock));
      header.append(button('Zurück zum Aktienverzeichnis',()=>select(null),'deep-research-back'));
      return header;
    }
    function render() {
      if (!context || root.hidden) return;
      const stock = context.catalog.find(({ticker})=>ticker===activeTicker);
      root.classList.toggle('has-stock',Boolean(stock));
      search.hidden = Boolean(stock);
      headline.replaceChildren();
      content.replaceChildren();
      if (!stock) {
        if (activeTicker) content.append(el('p','deep-research-muted','This stock is not in the Treehouse directory.'));
        directory();
        return;
      }
      const chartData = window.TreehouseResearchChartData;
      if (chartData?.hasFinancials(stock) && !filings.has(stock.ticker)) {
        filings.set(stock.ticker,undefined);
        chartData.financials(stock).then(data=>{
          filings.set(stock.ticker,data ?? null);
          if (activeTicker===stock.ticker) render();
        }).catch(()=>{
          filings.set(stock.ticker,null);
          if (activeTicker===stock.ticker) render();
        });
      }
      const currentFiling = filings.get(stock.ticker);
      headline.append(companyHeader(stock,currentFiling));
      const loadingFiling = filings.has(stock.ticker) && currentFiling===undefined;
      const years = currentFiling?.annual ?? [];
      const currency = currentFiling?.currency;
      const available = new Map();
      const company = profile(stock,currentFiling);
      if (!currentFiling) {
        const valuation = el('dl','deep-research-metrics');
        const fields = [['P/E','current_pe'],['Forward P/E','forward_pe'],['P/S','ps_ratio']];
        for (const [label,key] of fields) if (finite(stock[key]) && stock[key] > 0) definition(valuation,label,percentage.format(stock[key])+'×');
        if (finite(stock.div_yield) && stock.div_yield>=0) definition(valuation,'Dividend yield',pct(stock.div_yield));
        if (valuation.childElementCount) company.append(valuation);
      }
      available.set('business',company);
      if (currentFiling?.fund) available.set('fund',fundOverview(currentFiling));
      if (chartData?.load && !priceReports.has(stock)) {
        priceReports.set(stock,chartData.load(stock,{fxRate:context.fxRate}).catch(()=>null));
      }
      const prices = priceReports.get(stock);
      if (prices) {
        available.set('price-history',priceHistory(stock,prices,chartData));
        if (!currentFiling?.fund) available.set('range-trend',rangeAndTrend(stock,prices,currentFiling));
      }
      if (years.length && currency) {
        const year = years.at(-1);
        available.set('fiscal-year',fiscal(years,currency,currentFiling));
        const splitYears = currentFiling.breakdownBase ? years.map(row=>({...row,revenue:row[currentFiling.breakdownBase]})) : years;
        if (currentFiling.segments?.length || currentFiling.revenueSources?.length) available.set('segments',breakdown('segments',
          currentFiling.breakdownLabel ?? 'Womit ' + label(stock) + ' Geld verdient',currentFiling.segments ?? currentFiling.revenueSources,splitYears,currency,[
            {label:currentFiling.revenueSourceLabel ?? 'Produkte',rows:currentFiling.revenueSources,detail:currentFiling.methods?.revenueSources},
            {label:'Segmente',rows:currentFiling.segments,detail:currentFiling.methods?.segments}
          ].filter(item=>item.rows?.length)));
        if (finite(year.revenue) && finite(year.operatingIncome)) available.set('revenue-flow',earningsFlow(stock,currentFiling));
        const scorePeriods=piotroskiPeriods(currentFiling);
        if (scorePeriods.length) available.set('f-score',piotroski(scorePeriods,year.year));
        available.set('statements',statements(years,currency,currentFiling));
        if (currentFiling.geography?.length) {
          const geographyYears = currentFiling.geographyBase
            ? years.map(row=>({...row,revenue:row[currentFiling.geographyBase]})) : splitYears;
          available.set('geography',breakdown('geography','Regionen und Kunden',currentFiling.geography,geographyYears,currency,undefined,currentFiling.methods?.geography));
        }
      } else if (loadingFiling) {
        available.set('fiscal-year',el('p','deep-research-muted','Geschäftsberichte werden geladen …'));
      }
      const chartSection = panel('charting','Charting');
      if (loadingFiling) chartSection.append(el('p','deep-research-muted','Kennzahlen werden geladen …'));
      else {
        const chart = window.TreehouseResearchCharting?.render({stock,holdings:context.holdings,
          project:context.project,financials:currentFiling,fxRate:context.fxRate});
        if (chart) chartSection.append(chart);
      }
      available.set('charting',chartSection);
      const estimateId = !loadingFiling && estimateIsin(stock,currentFiling);
      if (!currentFiling?.fund) {
        available.set('eps',epsSection(epsReports.get(stock.ticker) ?? currentFiling,loadingFiling));
        available.set('quarterly-results',quarterlyResults(stock,currentFiling));
      }
      available.set('fair-value',fairValueSection(stock,currentFiling,loadingFiling));
      if (!loadingFiling) available.set('filings',filingsSection(currentFiling));
      content.append(fragment(modules.map(key=>available.get(key)).filter(Boolean)));
      if (estimateId && !estimates.has(estimateId)) requestEstimate(stock,currentFiling);
      if (!loadingFiling && !currentFiling?.fund && stock.currency==='USD' && !epsReports.has(stock.ticker) && chartData) {
        epsReports.set(stock.ticker,null);
        chartData.chartFinancials(stock).then(report=>{
          epsReports.set(stock.ticker,report ?? currentFiling ?? null);
          if (report && activeTicker===stock.ticker) content.querySelector('#research-eps')?.replaceWith(epsSection(report,false));
        }).catch(()=>{});
      }
    }

    search.addEventListener('submit',event=>{
      event.preventDefault();
      if (matches[0]) select(matches[0].ticker);
    });
    input.addEventListener('input',searchResults);
    input.addEventListener('keydown',event=>{
      if (event.key==='ArrowDown' && !results.hidden) {event.preventDefault();results.querySelector('button')?.focus();}
      if (event.key==='Escape') results.hidden=true;
    });
    results.addEventListener('keydown',event=>{
      const options = [...results.querySelectorAll('button')];
      const index = options.indexOf(event.target);
      if (event.key==='Escape' || event.key==='ArrowUp' && index===0) {event.preventDefault();input.focus();if(event.key==='Escape')results.hidden=true;}
      else if (event.key==='ArrowUp'||event.key==='ArrowDown') {event.preventDefault();options[index+(event.key==='ArrowDown'?1:-1)]?.focus();}
    });
    search.addEventListener('focusout',event=>{if (!search.contains(event.relatedTarget)) results.hidden=true;});
    input.addEventListener('focus',()=>{if (input.value) searchResults();});
    window.addEventListener('focus',()=>{
      if (!context || root.hidden) return;
      const stock = context.catalog.find(item=>item.ticker===activeTicker);
      if (stock) {
        if (canRequest(stock)) requestProvider(stock);
        requestEstimate(stock,filings.get(stock.ticker));
      }
    });
    window.addEventListener('popstate',()=>{
      if (root.hidden || new URLSearchParams(location.search).get('view')!=='deep-research') return;
      const ticker=new URLSearchParams(location.search).get('stock')?.toUpperCase() ?? null;
      if (ticker!==activeTicker) select(ticker,false);
    });
    clear = () => {
      request?.abort();
      request=undefined;
      estimateRequest?.abort();
      estimateRequest=undefined;
      provider=null;
      providerState='';
      readings.clear();
      estimates.clear();
      if (context?.project==='floyd') for (const ticker of licensedPilot) {
        try { sessionStorage.removeItem(ratingStorageKey(identifiers[ticker])); } catch (_) {}
      }
      context=undefined;
      input.value='';
      search.hidden=true;
      results.hidden=true;
      results.replaceChildren();
      headline.replaceChildren();
      content.replaceChildren();
    };
    mounted = next => {
      const reset = context?.project!==next.project;
      context=next;
      const ticker=new URLSearchParams(location.search).get('stock')?.toUpperCase() ?? null;
      if (reset) {
        request?.abort();
        request=undefined;
        estimateRequest?.abort();
        estimateRequest=undefined;
        provider=null;
        providerState='';
        readings.clear();
        estimates.clear();
      }
      if (reset || ticker!==activeTicker) select(ticker,false);
      else render();
    };
  }
  window.TreehouseDeepResearch = {mount,reset:()=>clear?.(),update:context=>mounted?.(context),securityIsin:isin,shoppingValuation:id=>shoppingValuation?.(id) ?? null};
})();
