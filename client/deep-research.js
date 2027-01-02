(() => {
  'use strict';

  const identifiers = {
    AAPL: 'US0378331005', AMD: 'US0079031078', AMZN: 'US0231351067', ANET: 'US0404132054',
    AVGO: 'US11135F1012', CRWD: 'US22788C1053', GOOGL: 'US02079K3059', META: 'US30303M1027',
    MSFT: 'US5949181045', NET: 'US18915M1071', NOW: 'US81762P1021', NVDA: 'US67066G1040',
    PANW: 'US6974351057', TSM: 'US8740391003'
  };
  const wkns = { AMZN: '906866', META: 'A1JWVX' };
  const searchNames = { AMZN: 'Amazon.com', META: 'Meta Platforms' };
  const industryByTicker = {
    AAPL: 'Big Tech', AMZN: 'Big Tech', AVGO: 'Big Tech', GOOG: 'Big Tech', GOOGL: 'Big Tech',
    META: 'Big Tech', MSFT: 'Big Tech', TSLA: 'Big Tech', NVDA: 'Semiconductor',
    '8630.T': 'Insurers', '8725.T': 'Insurers', '8766.T': 'Insurers', 'D05.SI': 'Banks'
  };
  const industryAliases = new Map([
    ['Banken USA', 'Banks'], ['Erstversicherer Europa', 'Primary Insurers'],
    ['Europäische Versicherer', 'Insurers'], ['Versicherer USA', 'Insurers'], ['Versicherungen', 'Insurers'],
    ['Cyber Security', 'Cybersecurity'], ['Semiconducter', 'Semiconductor'], ['Semiconductors', 'Semiconductor']
  ]);
  const inspiredIndustries = new Map([
    ['Software & IT', ['SaaS', 'Technology', 'Information Technology', 'Enterprise Software',
      'Engineering & Design Software', 'Cloud & Data Infrastructure', 'IT Services & Consulting']],
    ['Hardware & Infrastructure', ['Computer Hardware', 'Data Storage', 'Networking & Photonics', 'Internet Infrastructure']],
    ['Industrials', ['Electronic Components', 'Electronics Manufacturing', 'Industrial Technology', 'Industrials & Logistics']],
    ['Consumer & Automotive', ['Automotive & Commercial Vehicles', 'Consumer Goods']],
    ['Healthcare', ['Pharmaceuticals']],
    ['Energy & Utilities', ['Energy', 'Integrated Energy', 'Utilities', 'Solar Technology']],
    ['Materials', ['Chemicals', 'Materials / Mining', 'Mining']],
    ['Communications', ['Telecommunications', 'Communication Services']],
    ['Financials & Real Estate', ['Financials', 'Private Credit / BDC', 'Real Estate / REIT']]
  ].flatMap(([group, sectors])=>sectors.map(sector=>[sector,group])));
  const inspiredIndustryOrder = ['Big Tech', 'Semiconductor', 'Cybersecurity', 'Software & IT',
    'Hardware & Infrastructure', 'Banks', 'Insurers', 'Primary Insurers', 'Reinsurers'];
  const licensedPilot = new Set(['AAPL','AMD','AMZN','ANET','CRWD','GOOGL','META','MSFT','NET','NOW','NVDA','PANW']);
  const integer = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
  const percentage = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
  const oneDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const twoDecimals = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formats = new Map();
  const berlinDate = new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',day:'numeric',month:'short',year:'numeric'});
  const earningsDate = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',day:'numeric',month:'short',year:'numeric'});
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const day = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    finite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
  const listedCompanies = new Map();
  const listing = stock => {
    const record = listedCompanies.get(stock.ticker);
    return record && (!stock.isin || record.isin===stock.isin) ? record : null;
  };
  function label(stock) {
    const name = stock.name || listing(stock)?.name || stock.ticker;
    if (stock.asset_type === 'etf') return name;
    if (stock.ticker === 'NVDA') return 'NVIDIA';
    return name.replace(/\s+\((?:Stamm|Vorz\.)\)$/i, '')
      .replace(/,?\s+(?:Corporation|Incorporated|Inc\.?|plc|SA|SE)$/i, '');
  }
  function researchIndustry(stock) {
    const detail = stock.research_industry;
    const alias = industryAliases.get(detail || stock.cluster);
    return industryByTicker[stock.ticker] || alias || inspiredIndustries.get(detail) || detail;
  }
  const industry = stock => researchIndustry(stock) || window.ResearchCopy?.sector(stock.cluster) || stock.cluster || 'Other';
  const isin = stock => stock.isin || stock.eur_quote?.isin || window.TreehouseResearchListingIsins?.[stock.ticker] || identifiers[stock.ticker];
  const wkn = stock => stock.wkn || wkns[stock.ticker];
  const pct = value => finite(value) ? percentage.format(value) + '%' : '—';
  const signed = (value, suffix = '%') => (value > 0 ? '+' : '') + percentage.format(value) + suffix;
  const percentOf = (value, base) => finite(value) && finite(base) && base > 0 ? 100 * value / base : null;

  const modules = ['fiscal-year','fund','business','price-history','charting','segments','revenue-flow','geography',
    'dividends-per-share','range-trend','statements','earnings-call'];
  const fundModules = ['fund','business','price-history','charting','fund-holdings','fund-allocation',
    'fund-valuation','fund-performance','fund-seasonality','dividends-per-share'];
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
      const name = el('th');
      name.append(label instanceof Node ? label : String(label ?? '—'));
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

  function priceHistory(stock, history, chartData, options) {
    const section = panel('price-history',label(stock) + ' · Kursverlauf');
    return withHistoricalPrices(section,history,(body,report)=>{
      window.TreehouseResearchPrice?.render({
        body, stock, report, chartData, ...options,
        el, amount, signed, reportDate, definition, sourceLink, sourceUrl, toggleGroup
      });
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

  function compactMetric(value) {
    if (!finite(value)) return '—';
    if (Math.abs(value) >= 1e9) return oneDecimal.format(value/1e9) + ' Mrd.';
    if (Math.abs(value) >= 1e6) return oneDecimal.format(value/1e6) + ' Mio.';
    return integer.format(value);
  }
  const reportFields = filing => Object.entries(window.TreehouseResearchChartData?.reportMetrics(filing) ?? {})
    .map(([key,{label,unit}])=>[label,key,({percent:'%', 'per-share':'price', multiple:'multiple', shares:'number',count:'number'})[unit]]);

  function fundOverview(filing, stock, snapshot) {
    const fund = filing?.fund ?? {};
    const currency = snapshot?.currency ?? filing?.currency;
    const section = panel('fund','Fondskennzahlen');
    const stats = el('dl','deep-research-metrics deep-research-fiscal');
    const rates = snapshot ? window.TreehouseResearchFunds.changes(snapshot.navReturn, 120) : null;
    const returns = stock.returns;
    const reportedRate = returns?.basis === 'total_return' && ['live','previous'].includes(returns.source_status)
      ? ['10y','5y','3y','1y'].map(key => [key, returns.periods?.[key]]).find(([, item]) => finite(item?.value))
      : null;
    const years = rates ? 10 : Number(reportedRate?.[0].slice(0,-1));
    const annualReturn = [rates ? signed(rates.annual) : reportedRate ? signed(reportedRate[1].value) : '—',
      finite(years) ? years + (years === 1 ? ' Jahr' : ' Jahre') : ''];
    const annualBasis = rates ? 'USD-NAV · bis ' + reportDate(rates.end) : reportedRate
      ? returns.currency + ' · Gesamtrendite bis ' + reportDate(reportedRate[1].end) : '';
    const metadata = stock.field_metadata?.current_pe;
    const issuerPe = metadata?.fact_type === 'fund_holdings_trailing_pe' && metadata.isin === isin(stock)
      && metadata.as_of >= (snapshot?.peAsOf ?? '') && finite(stock.current_pe);
    const pe = issuerPe ? stock.current_pe : snapshot?.pe ?? fund.priceEarnings;
    const peDate = issuerPe ? metadata.as_of : snapshot?.peAsOf ?? fund.asOf;
    const ter = snapshot?.ter ?? stock.etf_profile?.annual_expense_ratio_pct ?? fund.ter ?? stock.fundamentals_reference?.ter_percent;
    const holdings = snapshot?.equityCount ?? fund.holdings;
    const entries = [
      ['Fondsvermögen',amount(snapshot?.netAssets ?? fund.netAssets,currency,true), reportDate(snapshot?.netAssetsAsOf ?? fund.asOf)],
      ['NAV je Anteil',amount(snapshot?.nav ?? fund.nav,currency), reportDate(snapshot?.navAsOf ?? fund.asOf)],
      ['Kosten pro Jahr (TER)',finite(ter) ? twoDecimals.format(ter)+' %' : '—'],
      ['Rendite pro Jahr',...annualReturn],
      ['Aktienpositionen',finite(holdings) ? integer.format(holdings) : '—',reportDate(snapshot?.holdingsAsOf ?? fund.asOf)],
      ['KGV des Fonds',finite(pe) ? twoDecimals.format(pe)+'×' : '—', (snapshot || issuerPe ? 'iShares · ' : '') + reportDate(peDate)],
      ['Nachbildung',fund.replication], ['Gewinnverwendung',fund.incomeTreatment]
    ];
    for (const [label,value,note] of entries) {
      if (!value) continue;
      definition(stats,label,value,note === '—' ? '' : note);
      const entry = stats.lastElementChild;
      if (label === 'Rendite pro Jahr' && annualBasis) entry.title = annualBasis;
      if (label === 'Gewinnverwendung') entry.classList.add('fund-income-treatment');
    }
    section.append(stats);
    const source = snapshot?.sourceUrl ?? filing?.sources?.[0]?.url ?? stock.etf_profile?.annual_expense_ratio_source_url;
    const foot = el('div','fund-overview-foot');
    if (snapshot || issuerPe) {
      const basis = el('span','deep-research-muted','iShares-KGV · 12 Monate');
      basis.title = 'Ohne Verlusttitel und Sondereffekte. KGV je Titel maximal 60×.';
      foot.append(basis);
    }
    if (source) foot.append(sourceLink('Fondsprofil öffnen',source));
    if (foot.childElementCount) section.append(foot);
    if (!snapshot && fund.allocation?.length) section.append(table(['Branche','Anteil am Marktwert'],
      fund.allocation.map(({name,weight}) => [name, pct(weight)]), 'Branchenaufteilung des ETF'));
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
      ['Branche',researchIndustry(stock) || facts?.industry || stock.cluster], ['Hauptsitz',facts?.headquarters], ['Fondsanbieter',facts?.manager],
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
    let statement = 'GuV', quarterly = false, mode = 0, periodsBack = 0;
    const pageSize = () => Math.max(2, Math.min(8, Math.floor((section.clientWidth || innerWidth - 48)*0.7/80)));
    let periodsPerPage = pageSize();
    function draw(focusGroup) {
      const rows = quarterly ? quarters : annual, chronological = quarterly ? rows : [...annual,...estimates];
      const available = sets.filter(([,metrics])=>metrics.some(([,key])=>rows.some(row=>finite(row[key]))));
      const index = Math.max(0,available.findIndex(([title])=>title===statement));
      const [title,metrics] = available[index] ?? [statement,[]];
      statement = title;
      const periodTitle = row => (row.period ?? String(row.year)) + (row.estimate ? 'E' : '');
      const periodEnd = chronological.length-periodsBack;
      const periodStart = Math.max(0,periodEnd-periodsPerPage);
      const visiblePeriods = chronological.slice(periodStart,periodEnd);
      const columns = ['Kennzahl',...chronological.map(periodTitle)];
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
      const periodControls = toggleGroup(['Jahre',window.TreehouseResearchChartData?.interimPeriods(filing) ? 'Zwischenberichte' : 'Quartale'],Number(quarterly),value=>{quarterly=Boolean(value);periodsBack=0;draw('period');},'Zeitraum');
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
      const earlier = button('←',()=>{periodsBack+=periodsPerPage;draw('earlier');},'deep-research-action');
      const later = button('→',()=>{periodsBack=Math.max(0,periodsBack-periodsPerPage);draw('later');},'deep-research-action');
      const elapsed = el('span','deep-research-muted',visiblePeriods.length===1 ? periodTitle(visiblePeriods[0])
        : periodTitle(visiblePeriods[0])+' – '+periodTitle(visiblePeriods.at(-1)));
      earlier.setAttribute('aria-label','Ältere Perioden');
      later.setAttribute('aria-label','Neuere Perioden');
      earlier.disabled = periodStart===0;
      later.disabled = periodsBack===0;
      if (chronological.length>periodsPerPage) {
        const pages = el('div','deep-research-statement-pages');
        pages.append(earlier,elapsed,later);
        controls.append(pages);
      }
      content.replaceChildren(controls,table(['Kennzahl',...visiblePeriods.map(periodTitle)],fields.map(([label,key,kind])=>[
        label,...visiblePeriods.map(row=>display(row,key,kind))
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
      if (focusGroup==='earlier') (earlier.disabled ? later : earlier).focus();
      else if (focusGroup==='later') (later.disabled ? earlier : later).focus();
      else ({statement:sectionControls,period:periodControls,mode:modeControls})[focusGroup]?.querySelector('[aria-pressed="true"]')?.focus();
    }
    draw();
    const resize = new ResizeObserver(()=>{
      if (!section.isConnected) { resize.disconnect(); return; }
      const next = pageSize();
      if (next===periodsPerPage) return;
      periodsPerPage=next;
      if (next>=(quarterly ? quarters.length : annual.length+estimates.length)) periodsBack=0;
      draw();
    });
    resize.observe(section);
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
    const depotTabs = root.querySelector('#deep-research-depot-tabs');
    const content = root.querySelector('#deep-research-content');
    const input = search.querySelector('input');
    const results = search.querySelector('#deep-research-results');
    const searchHeader = search.parentElement;
    const searchAnchor = search.nextElementSibling;
    const mobile = window.matchMedia('(max-width: 700px)');
    function placeSearch() {
      if (mobile.matches) content.after(search);
      else searchHeader.insertBefore(search,searchAnchor);
    }
    placeSearch();
    mobile.addEventListener('change',placeSearch);
    const status = el('span','sr-only');
    status.setAttribute('aria-live','polite');
    search.append(status);
    let context, activeTicker, provider, providerState='', request, matches=[];
    let activeDepot = 'overview';
    let activeIndustry = 'All', industryScrollLeft = 0;
    const filings = new Map();
    const priceReports = new WeakMap();
    const fundSnapshots = new WeakMap();
    let lastAnchor, companyIndex, companyIndexLoading;
    const calendarQueries = new Map();
    function logo(item,size,immediate=false) {
      return context.companyLogo(item.ticker,size,undefined,immediate,listing(item)?.logo);
    }
    function loadCompanyIndex() {
      if (companyIndex || companyIndexLoading) return;
      const source = window.TreehouseResearchChartData?.quarterlyIndex;
      if (!source) return;
      companyIndexLoading = true;
      source().then(data=>{
        if (data) {
          companyIndex = data;
          for (const row of data.stocks) if (row?.ticker && row.name) listedCompanies.set(row.ticker,row);
          if (context && !root.hidden) render();
        }
      }).finally(()=>{ companyIndexLoading = false; });
    }
    const readings = new Map();
    const estimates = new Map();
    shoppingValuation = id => context?.project ? estimates.get(id) ?? null : null;
    let estimateRequest;
    const ratingStorageKey = (project,id) => `treehouse-${project}-fair-value:${id}`;
    function tabRating(project,id,refreshedAt) {
      if (!refreshedAt) return null;
      try {
        const saved = JSON.parse(sessionStorage.getItem(ratingStorageKey(project,id)) ?? 'null');
        return saved?.refreshedAt===refreshedAt && Number.isInteger(saved.stars) && saved.stars>=1 && saved.stars<=5
          ? {stars:saved.stars,date:saved.date ?? null} : null;
      } catch (_) {return null;}
    }
    function retainTabRating(project,id,data) {
      if (!Number.isInteger(data.rating?.stars) || !data.refreshedAt) return;
      try {
        sessionStorage.setItem(ratingStorageKey(project,id),JSON.stringify({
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
    function directoryIdentity(stock,scrollName=false) {
      const identity = companyIdentity(stock,'span');
      const heading = identity.querySelector('.stock-title');
      const securityIsin = isin(stock);
      const securityWkn = wkn(stock);
      heading.title = [label(stock),stock.ticker,securityIsin && 'ISIN '+securityIsin,securityWkn && 'WKN '+securityWkn].filter(Boolean).join(' · ');
      if (scrollName) heading.classList.add('treehouse-table-stock-name');
      return identity;
    }
    function companyIdentity(stock,titleTag) {
      return context.companyHead({...stock,name:label(stock)},listing(stock)?.logo,titleTag,industry(stock));
    }
    function searchResults() {
      const value = input.value.trim(), canonical = value.toUpperCase();
      const local = context?.catalog.find(stock=>[isin(stock),wkn(stock),stock.ticker].includes(canonical));
      const displayed = context?.catalog.filter(stock=>[label(stock),searchNames[stock.ticker],listing(stock)?.name]
        .some(name=>name?.toUpperCase().startsWith(canonical))) ?? [];
      matches = value ? [...new Set([local,...displayed,...(context?.find(value) ?? [])].filter(Boolean))].slice(0,8) : [];
      results.replaceChildren(...matches.map(stock=>{
        const item = button('',()=>select(stock.ticker),'deep-research-result');
        item.append(directoryIdentity(stock));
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
      if (navigate) (headline.querySelector('h2') ?? depotTabs.querySelector('[aria-selected="true"]') ?? input).focus();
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
        tile.append(directoryIdentity(stock,true));
        grid.append(tile);
      }
      return grid;
    }
    function inspiredDirectory() {
      const held = new Set(context.holdings.map(stock=>stock.ticker));
      const stocks = context.catalog.filter(stock=>!held.has(stock.ticker));
      const groups = new Map();
      for (const stock of stocks) {
        const sector = industry(stock);
        const name = stock.asset_type==='etf' ? 'ETFs' : inspiredIndustries.get(sector) ?? sector;
        if (!groups.has(name)) groups.set(name,[]);
        groups.get(name).push(stock);
      }
      if (activeIndustry!=='All' && !groups.has(activeIndustry)) {
        activeIndustry = 'All';
        industryScrollLeft = 0;
      }
      const options = ['All', ...inspiredIndustryOrder.filter(name=>groups.has(name)),
        ...[...groups.keys()].filter(name=>!inspiredIndustryOrder.includes(name)).sort((a,b)=>a.localeCompare(b,'en'))];
      const section = el('section','deep-research-inspired');
      const heading = el('h2','','Get Inspired');
      heading.id = 'research-inspired-title';
      section.setAttribute('aria-labelledby',heading.id);
      const filters = el('div','tabs studio-depot-tabs deep-research-industry-tabs');
      filters.setAttribute('role','group');
      filters.setAttribute('aria-label','Filter by industry');
      const results = el('div','deep-research-inspired-results');
      results.id = 'research-inspired-results';
      const controls = options.map(name=>{
        const control = button('',()=>{
          activeIndustry = name;
          showIndustry();
        },'tab');
        control.append(el('span','portfolio-name',name));
        control.setAttribute('aria-controls',results.id);
        control.dataset.researchIndustry = name;
        return control;
      });
      function showIndustry() {
        controls.forEach(control=>control.setAttribute('aria-pressed',String(control.dataset.researchIndustry===activeIndustry)));
        const entries = activeIndustry==='All' ? stocks : groups.get(activeIndustry);
        results.replaceChildren(entries.length ? directoryGrid(entries) : el('p','deep-research-muted','No stocks available.'));
      }
      filters.append(...controls);
      filters.addEventListener('scroll',()=>{industryScrollLeft=filters.scrollLeft;},{passive:true});
      showIndustry();
      section.append(heading,filters,results);
      content.append(section);
      filters.scrollLeft = industryScrollLeft;
    }
    function renderDepotTabs() {
      const depots = [{id:'overview',name:'Overview'}, ...context.depots];
      if (!depots.some(({id})=>id===activeDepot)) activeDepot='overview';
      const tabs = [...depotTabs.children];
      if (tabs.length!==depots.length || depots.some(({id},index)=>id!==tabs[index].dataset.researchDepot)) {
        depotTabs.replaceChildren(...depots.map(({id})=>{
          const tab = el('button','tab');
          tab.type='button';
          tab.id='deep-research-tab-'+id;
          tab.dataset.researchDepot=id;
          tab.setAttribute('role','tab');
          tab.setAttribute('aria-controls',content.id);
          tab.append(el('span','portfolio-name'));
          return tab;
        }));
      }
      depots.forEach(({id,name},index)=>{
        const tab=depotTabs.children[index];
        const label=tab.firstElementChild;
        if (label.textContent!==name) label.textContent=name;
        tab.setAttribute('aria-selected',String(id===activeDepot));
        tab.tabIndex=id===activeDepot ? 0 : -1;
      });
      content.setAttribute('role','tabpanel');
      content.setAttribute('aria-labelledby','deep-research-tab-'+activeDepot);
    }
    function directory() {
      renderDepotTabs();
      if (activeDepot!=='overview') {
        const {stocks} = context.depots.find(({id})=>id===activeDepot);
        content.append(stocks.length ? directoryGrid(stocks) : el('p','deep-research-muted','This depot has no positions yet.'));
        const calendar = depotEarningsCalendar(stocks);
        if (calendar) content.append(calendar);
        return;
      }
      const directory = el('div','deep-research-directory-groups');
      for (const [key,label] of [['growth','growth stonks'],['dividends','dividend stonks'],['etfs','ETFs']]) {
        const stocks = context.directoryGroups?.[key] ?? [];
        const section = el('section','deep-research-directory-group');
        const heading = el('h2','','Your '+label);
        heading.id = 'research-directory-eu-'+key;
        section.setAttribute('aria-labelledby',heading.id);
        section.append(heading,stocks.length ? directoryGrid(stocks) : el('p','deep-research-muted','Keine Titel'));
        directory.append(section);
      }
      content.append(directory);
      inspiredDirectory();
      content.append(earningsCalendar());
    }

    function depotEarningsCalendar(stocks) {
      const today = new Intl.DateTimeFormat('sv-SE',{
        timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'
      }).format(new Date());
      const year = Number(today.slice(0,4));
      const month = Number(today.slice(5,7));
      const firstMonth = Math.floor((month-1)/3)*3;
      const starts = [firstMonth,firstMonth+3,firstMonth+6].map(index=>new Date(Date.UTC(year,index,1)));
      const boundaries = starts.map(date=>date.toISOString().slice(0,10));
      const byDay = new Map();
      let lastCurrentEvent = '';
      for (const stock of stocks) {
        if (stock.asset_type==='etf') continue;
        const entry = listedCompanies.get(stock.ticker);
        const securityId = isin(stock);
        if (entry?.isin && securityId && entry.isin!==securityId) continue;
        const planned = entry?.calendar;
        const date = planned?.windowStart;
        if (!day(date) || date<boundaries[0] || date>=boundaries[2]) continue;
        if (!byDay.has(date)) byDay.set(date,[]);
        byDay.get(date).push({stock,planned});
        if (date<boundaries[1]) {
          const end = day(planned.windowEnd) && planned.windowEnd>=date ? planned.windowEnd : date;
          if (end>lastCurrentEvent) lastCurrentEvent = end;
        }
      }
      if (!byDay.size) return;
      const hasNext = [...byDay.keys()].some(date=>date>=boundaries[1]);
      const section = el('section','deep-research-quarter');
      const title = el('h2','','Earnings Calendar');
      title.id = 'depot-earnings-calendar-title';
      section.setAttribute('aria-labelledby',title.id);
      const heading = el('header','deep-research-quarter-heading');
      const periods = el('div','deep-research-quarter-periods');
      periods.setAttribute('role','group');
      periods.setAttribute('aria-label','Calendar quarter');
      const grid = el('div','deep-research-quarter-grid');
      grid.id = 'depot-earnings-calendar-grid';
      grid.tabIndex = 0;
      grid.setAttribute('role','region');
      grid.setAttribute('aria-labelledby',title.id);
      heading.append(title,periods);
      section.append(heading,grid);
      const options = starts.slice(0,2).flatMap((date,index)=>{
        if (index===0 ? !lastCurrentEvent : !hasNext) return [];
        const label = 'Q'+(date.getUTCMonth()/3+1)+' '+date.getUTCFullYear();
        const period = {index,label};
        const control = button(label,()=>showQuarter(period));
        control.setAttribute('aria-controls',grid.id);
        periods.append(control);
        return [{...period,control}];
      });
      const monthName = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',month:'long'});
      const weekdayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
      function showQuarter({index,label:periodLabel}) {
        const table = el('table','deep-research-quarter-table');
        table.setAttribute('aria-label','Earnings Calendar '+periodLabel);
        const header = el('thead');
        const months = el('tr');
        const weekdays = el('tr');
        const offsetMonth = firstMonth+index*3;
        const calendarMonths = Array.from({length:3},(_,position)=>{
          const monthIndex = offsetMonth+position;
          const start = Date.UTC(year,monthIndex,1);
          const offset = (new Date(start).getUTCDay()+6)%7;
          const days = (Date.UTC(year,monthIndex+1,1)-start)/dayMs;
          return {start,offset,days};
        });
        const rowCount = Math.ceil(Math.max(...calendarMonths.map(({offset,days})=>offset+days))/7);
        const rows = Array.from({length:rowCount},()=>el('tr'));
        for (const {start,offset,days} of calendarMonths) {
          const group = el('colgroup');
          group.span = 7;
          table.append(group);
          const month = el('th','deep-research-quarter-month',monthName.format(start));
          month.colSpan = 7;
          month.scope = 'colgroup';
          months.append(month);
          for (const weekday of weekdayNames) {
            const label = el('th','',weekday);
            label.scope = 'col';
            weekdays.append(label);
          }
          for (let slot=0; slot<rowCount*7; slot++) {
            const dateNumber = slot-offset+1;
            const cell = el('td');
            if (dateNumber<1 || dateNumber>days) {
              cell.className = 'deep-research-quarter-outside';
            } else {
              const date = new Date(start+(dateNumber-1)*dayMs);
              const iso = date.toISOString().slice(0,10);
              const time = el('time','deep-research-quarter-day',String(dateNumber));
              time.dateTime = iso;
              time.setAttribute('aria-label',earningsDate.format(date));
              cell.append(time);
              const events = byDay.get(iso);
              if (events) {
                const crowded = events.length>4;
                const logos = el('div','deep-research-quarter-logos'+(crowded ? ' is-scrollable' : ''));
                for (const {stock,planned} of events.sort((a,b)=>label(a.stock).localeCompare(label(b.stock),'en') ||
                  a.stock.ticker.localeCompare(b.stock.ticker))) {
                  logos.append(depotEarningsLogo(stock,planned,crowded));
                }
                cell.append(logos);
              }
            }
            rows[Math.floor(slot/7)].append(cell);
          }
        }
        header.append(months,weekdays);
        const weeks = el('tbody');
        weeks.append(...rows);
        table.append(header,weeks);
        grid.replaceChildren(table);
        grid.scrollLeft = 0;
        options.forEach(({control,index:position})=>control.setAttribute('aria-pressed',String(index===position)));
      }
      const showNext = hasNext && (!lastCurrentEvent || lastCurrentEvent<today);
      showQuarter(options.find(({index})=>index===Number(showNext)));
      return section;
    }

    function depotEarningsLogo(stock, planned, crowded) {
      const name = label(stock);
      const start = earningsDate.format(Date.parse(planned.windowStart));
      const details = day(planned.windowEnd) && planned.windowEnd>planned.windowStart
        ? start+' – '+earningsDate.format(Date.parse(planned.windowEnd)) : start;
      const anchor = el('a','deep-research-quarter-stock');
      anchor.href = stockUrl(stock.ticker);
      anchor.setAttribute('aria-label',name+' · '+details);
      anchor.addEventListener('click',event=>{
        if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        select(stock.ticker);
      });
      const mark = logo(stock,'stock-symbol deep-research-quarter-logo');
      mark.removeAttribute('title');
      mark.setAttribute('aria-hidden','true');
      anchor.append(mark);
      if (crowded) anchor.title = name+' · '+details;
      else {
        const tooltip = el('span','deep-research-quarter-tooltip');
        tooltip.setAttribute('aria-hidden','true');
        tooltip.append(el('span','',name),el('small','deep-research-muted',details));
        anchor.append(tooltip);
      }
      return anchor;
    }

    function calendarPeriod(stock, entry) {
      const archive = window.TreehouseResearchCalendarArchive?.[stock.ticker];
      const archivedPeriod = archive?.isin===isin(stock) ? archive?.latestPeriodEnd : undefined;
      return [entry?.latestPeriodEnd,archivedPeriod].filter(day).sort().at(-1);
    }

    function calendarIdentity(stock) {
      const anchor = el('a','fund-holding-link');
      anchor.href = stockUrl(stock.ticker);
      anchor.title = [label(stock),stock.ticker,isin(stock)].filter(Boolean).join(' · ');
      anchor.addEventListener('click',event=>{
        if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        select(stock.ticker);
      });
      anchor.append(logo(stock,'stock-symbol fund-holding-logo'),el('span','treehouse-table-stock-name',label(stock)));
      return anchor;
    }

    function earningsCalendar() {
      const cohorts = [['growth','Earnings Growth'],['dividends','Earnings Dividends']];
      const box = el('div','deep-research-calendar');
      const sortDay = entry => day(entry?.calendar?.windowStart) ? entry.calendar.windowStart : '9999-12-31';
      const dateText = value => day(value) ? earningsDate.format(Date.parse(value)) : '—';
      for (const [key,caption] of cohorts) {
        const stocks = [...context.directoryGroups?.[key] ?? [],...context.otherGroups?.[key] ?? []];
        const entries = stocks.map(stock=>[stock,listing(stock)]);
        entries.sort(([a,first],[b,second])=>sortDay(first).localeCompare(sortDay(second)) ||
          label(a).localeCompare(label(b),'de') || a.ticker.localeCompare(b.ticker));
        const section = el('section','deep-research-calendar-section');
        const heading = el('span','deep-research-calendar-title',caption);
        heading.id = 'research-calendar-'+key;
        section.setAttribute('aria-labelledby',heading.id);
        const toolbar = el('div','deep-research-calendar-toolbar');
        const query = el('input','deep-research-calendar-search');
        query.id = heading.id+'-search';
        query.type = 'search';
        query.enterKeyHint = 'search';
        query.autocomplete = 'off';
        query.placeholder = 'Search Stock';
        query.setAttribute('aria-label','Search Stock in '+caption);
        query.value = calendarQueries.get(key) ?? '';
        const searchToggle = button('',()=>showSearch(searchToggle.getAttribute('aria-expanded')==='false'),
          'deep-research-calendar-search-toggle');
        searchToggle.setAttribute('aria-expanded','false');
        searchToggle.setAttribute('aria-controls',query.id);
        toolbar.append(heading,searchToggle,query);
        function showSearch(open) {
          searchToggle.setAttribute('aria-expanded',String(open));
          if (open) query.focus();
          else searchToggle.focus({preventScroll:true});
        }
        const rows = entries.map(([stock,entry])=>{
          const planned = entry?.calendar;
          const next = day(planned?.windowStart) ?
            dateText(planned.windowStart)+(day(planned.windowEnd) && planned.windowEnd!==planned.windowStart ? ' – '+dateText(planned.windowEnd) : '') : '—';
          const earnings = el('span','',next);
          if (next!=='—') {
            if (planned.status==='estimated') earnings.append(el('small','deep-research-muted',' · estimated'));
            earnings.title = earnings.textContent+' · Source: Yahoo Finance';
          }
          const close = el('span','',dateText(calendarPeriod(stock,entry)));
          if (close.textContent!=='—') close.title = close.textContent+
            (entry?.reportStatus==='awaiting-statements' ? ' · New statements pending' : '');
          return [calendarIdentity(stock),earnings,close];
        });
        const frame = table(['','Next Earnings','Latest Earnings'],rows,caption+' calendar');
        frame.id = heading.id+'-table';
        frame.removeAttribute('tabindex');
        frame.classList.add('deep-research-calendar-table','treehouse-rounded-table');
        const calendar = frame.querySelector('table');
        calendar.setAttribute('role','table');
        calendar.setAttribute('aria-labelledby',heading.id);
        const stockHeader = calendar.tHead.rows[0].cells[0];
        stockHeader.setAttribute('aria-label','Stock');
        stockHeader.append(toolbar);
        const body = frame.querySelector('tbody');
        body.id = frame.id+'-rows';
        body.tabIndex = 0;
        query.setAttribute('aria-controls',body.id);
        const searchableRows = [...body.rows].map((row,index)=>{
          const stock = entries[index][0];
          return [row,[label(stock),stock.name,stock.ticker,isin(stock)].filter(Boolean).join(' ').toLowerCase()];
        });
        const empty = el('tr');
        const message = el('td','deep-research-muted');
        message.colSpan = 3;
        const announcement = el('span');
        announcement.setAttribute('role','status');
        message.append(announcement);
        empty.append(message);
        body.append(empty);
        for (const [selector,role] of [['thead,tbody','rowgroup'],['tr','row'],['thead th','columnheader'],['tbody th','rowheader'],['td','cell']]) {
          for (const node of calendar.querySelectorAll(selector)) node.setAttribute('role',role);
        }
        function filterRows() {
          const terms = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
          searchToggle.toggleAttribute('data-filtered',terms.length>0);
          searchToggle.setAttribute('aria-label',(terms.length ? 'Edit stock filter in ' : 'Search stocks in ')+caption);
          let found = false;
          for (const [row,searchable] of searchableRows) {
            row.hidden = !terms.every(term=>searchable.includes(term));
            if (!row.hidden) found = true;
          }
          empty.hidden = found;
          announcement.textContent = found ? '' : terms.length ? 'No matching stocks' : 'No stocks';
        }
        query.addEventListener('input',()=>{
          calendarQueries.set(key,query.value);
          (mobile.matches ? frame : body).scrollTop = 0;
          filterRows();
        });
        query.addEventListener('keydown',event=>{
          if (!mobile.matches || event.isComposing || !['Enter','Escape'].includes(event.key)) return;
          event.preventDefault();
          showSearch(false);
        });
        filterRows();
        section.append(frame);
        box.append(section);
      }
      return box;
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
      const { project } = context;
      const controller = new AbortController();
      request = controller;
      providerState = refresh ? 'loading' : 'reading';
      updateRating(stock);
      const id = isin(stock);
      try {
        const response = await window.ProjectWorkspaces.authenticatedRequest(project,'deep-research/' + encodeURIComponent(id),{
          method: refresh ? 'POST' : 'GET', signal:controller.signal
        });
        if (request!==controller) return;
        if (response.status===401) providerState='sign-in';
        else if (!response.ok) providerState='unavailable';
        else {
          const data = await response.json();
          if (request!==controller) return;
          const existing = readings.get(id);
          if (data.rating && !data.autoEnabled) retainTabRating(project,id,data);
          const retained = existing?.refreshedAt===data.refreshedAt ? existing?.rating : null;
          const displayedRating = data.rating ?? retained ?? tabRating(project,id,data.refreshedAt);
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
      return Boolean(context?.project && licensedPilot.has(stock.ticker) && isin(stock));
    }
    function estimateIsin(stock,filing) {
      const id = filing?.isin || isin(stock);
      return context?.project && !filing?.fund && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(id ?? '') ? id : null;
    }
    async function requestEstimate(stock,filing) {
      const id = estimateIsin(stock,filing);
      if (!id || estimateRequest) return;
      const { project } = context;
      const controller = new AbortController();
      estimateRequest=controller;
      try {
        const response = await window.ProjectWorkspaces.authenticatedRequest(project,'deep-research/'+encodeURIComponent(id)+'/valuation',{
          signal:controller.signal
        });
        const data = response.ok ? await response.json() : {status:response.status===401 ? 'sign-in' : 'unavailable'};
        if (estimateRequest!==controller) return;
        const existing = estimates.get(id);
        const retained = existing?.refreshedAt===data.refreshedAt ? existing?.valuation : null;
        estimates.set(id,{...data,valuation:data.valuation ?? retained});
        if (data.valuation) window.dispatchEvent(new Event('treehouse:eulerpool-valuation'));
      } catch (_) {
        if (estimateRequest===controller) estimates.set(id,{...estimates.get(id),status:'unavailable'});
      } finally {
        if (estimateRequest===controller) estimateRequest=undefined;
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
      const keys = [securityIsin && 'ISIN ' + securityIsin,securityWkn && 'WKN ' + securityWkn].filter(Boolean);
      const identifiers = el('p','deep-research-muted deep-research-identifiers deep-research-security-ids');
      identifiers.append(...keys.map(key=>el('span','',key)));
      const identity = companyIdentity(stock,'h2');
      const heading = identity.querySelector('h2');
      heading.tabIndex = -1;
      heading.title = [label(stock),stock.ticker,...keys].filter(Boolean).join(' · ');
      header.append(identity,identifiers);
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
      loadCompanyIndex();
      const stock = context.catalog.find(({ticker})=>ticker===activeTicker);
      root.classList.toggle('has-stock',Boolean(stock));
      headline.hidden = !stock;
      depotTabs.hidden = Boolean(stock);
      search.hidden = Boolean(stock);
      const focused = document.activeElement;
      const calendarSearch = focused?.classList.contains('deep-research-calendar-search') ? focused : null;
      const industryFocus = focused?.dataset.researchIndustry;
      headline.replaceChildren();
      content.replaceChildren();
      if (!stock) {
        if (activeTicker) content.append(el('p','deep-research-muted','This stock is not in the Treehouse directory.'));
        directory();
        if (calendarSearch) {
          const replacement = document.getElementById(calendarSearch.id);
          replacement?.focus({preventScroll:true});
          replacement?.setSelectionRange(calendarSearch.selectionStart,calendarSearch.selectionEnd);
        }
        if (industryFocus) {
          const replacement = [...content.querySelectorAll('[data-research-industry]')]
            .find(control=>control.dataset.researchIndustry===industryFocus);
          replacement?.focus({preventScroll:true});
        }
        return;
      }
      content.removeAttribute('role');
      content.removeAttribute('aria-labelledby');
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
      const isFund = stock.asset_type === 'etf' || Boolean(currentFiling?.fund);
      const fundTools = window.TreehouseResearchFunds;
      if (isFund && fundTools && !fundSnapshots.has(stock)) {
        fundSnapshots.set(stock, undefined);
        fundTools.snapshot(stock).then(data => {
          fundSnapshots.set(stock, data);
          if (activeTicker === stock.ticker) render();
        });
      }
      const fundSnapshot = fundSnapshots.get(stock);
      headline.append(companyHeader(stock,currentFiling));
      const loadingFiling = filings.has(stock.ticker) && currentFiling===undefined;
      const years = currentFiling?.annual ?? [];
      const currency = currentFiling?.currency;
      const available = new Map();
      const company = profile(stock,currentFiling);
      if (!currentFiling && !isFund) {
        const valuation = el('dl','deep-research-metrics');
        const fields = [['P/E','current_pe'],['Forward P/E','forward_pe'],['P/S','ps_ratio']];
        for (const [label,key] of fields) if (finite(stock[key]) && stock[key] > 0) {
          const metric = stock.ticker === 'LGI.F' ? stock.field_metadata?.[key]?.label ?? label : label;
          definition(valuation,metric,percentage.format(stock[key])+'×');
        }
        if (finite(stock.div_yield) && stock.div_yield>=0) definition(valuation,'Dividend yield',pct(stock.div_yield));
        if (valuation.childElementCount) company.append(valuation);
      }
      available.set('business',company);
      if (isFund) available.set('fund',fundOverview(currentFiling,stock,fundSnapshot));
      const loadPrices = item => {
        if (chartData?.load && !priceReports.has(item)) {
          priceReports.set(item,chartData.load(item,{fxRate:context.fxRate}).catch(()=>null));
        }
        return priceReports.get(item);
      };
      const prices = loadPrices(stock);
      if (prices) {
        available.set('price-history',priceHistory(stock,prices,chartData,{
          filing:currentFiling, peers:context.holdings ?? [], loadPrices
        }));
        if (!isFund) available.set('range-trend',rangeAndTrend(stock,prices,currentFiling));
      }
      if (!isFund && years.length && currency) {
        const year = years.at(-1);
        available.set('fiscal-year',fiscal(years,currency,currentFiling));
        const splitYears = currentFiling.breakdownBase ? years.map(row=>({...row,revenue:row[currentFiling.breakdownBase]})) : years;
        if (currentFiling.segments?.length || currentFiling.revenueSources?.length) available.set('segments',breakdown('segments',
          currentFiling.breakdownLabel ?? 'Womit ' + label(stock) + ' Geld verdient',currentFiling.segments ?? currentFiling.revenueSources,splitYears,currency,[
            {label:currentFiling.revenueSourceLabel ?? 'Produkte',rows:currentFiling.revenueSources,detail:currentFiling.methods?.revenueSources},
            {label:'Segmente',rows:currentFiling.segments,detail:currentFiling.methods?.segments}
          ].filter(item=>item.rows?.length)));
        if (finite(year.revenue) && finite(year.operatingIncome)) available.set('revenue-flow',earningsFlow(stock,currentFiling));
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
      if (!loadingFiling) {
        available.set('dividends-per-share',window.TreehouseResearchDividends?.render(stock,currentFiling));
        if (!isFund) available.set('earnings-call',window.TreehouseResearchEarnings?.render({
          stock, isin:isin(stock), filing:currentFiling, panel, amount, definition, reportPeriod, reportDate, prices
        }));
      }
      if (isFund && fundTools) {
        const toolset = {el, panel, table, definition, amount, reportDate, sourceLink,
          resolveHolding: row => row.isin && row.assetClass === 'Equity'
            ? context.catalog.find(item => isin(item) === row.isin && item.ticker === row.ticker)
              ?? context.catalog.find(item => isin(item) === row.isin)
            : null,
          openHolding: item => select(item.ticker),
          holdingName: row => row.linkedStock ? label(row.linkedStock) : row.name,
          logoFor: item => logo(item,'stock-symbol fund-holding-logo')};
        if (fundSnapshot === undefined) {
          const pending = panel('fund-holdings','Positionen');
          pending.append(el('p','deep-research-muted','Fondspositionen werden geladen …'));
          available.set('fund-holdings', pending);
        } else {
          for (const node of [...fundTools.renderHoldings(fundSnapshot,stock,toolset),
            ...fundTools.renderPerformance(fundSnapshot,stock,prices,toolset)]) {
            available.set(node.id.slice('research-'.length),node);
          }
        }
      }
      content.append(fragment((isFund ? fundModules : modules).map(key=>available.get(key)).filter(Boolean)));
      const anchor = location.hash === '#research-price-history' && stock.ticker;
      if (anchor && anchor!==lastAnchor) {
        lastAnchor = anchor;
        content.querySelector('#research-price-history')?.scrollIntoView();
      }
      if (!anchor) lastAnchor = undefined;
      if (estimateId && !estimates.has(estimateId)) requestEstimate(stock,currentFiling);
    }

    function selectDepot(tab) {
      if (!context || tab.dataset.researchDepot===activeDepot) return;
      activeDepot=tab.dataset.researchDepot;
      render();
    }
    depotTabs.addEventListener('click',event=>{
      const tab=event.target.closest('[data-research-depot]');
      if (tab) selectDepot(tab);
    });
    depotTabs.addEventListener('keydown',event=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      const tabs=[...depotTabs.children];
      const index=tabs.indexOf(event.target.closest('[data-research-depot]'));
      if (index<0) return;
      event.preventDefault();
      const next=event.key==='Home' ? tabs[0] : event.key==='End' ? tabs.at(-1)
        : tabs[(index+(event.key==='ArrowRight' ? 1 : -1)+tabs.length)%tabs.length];
      selectDepot(next);
      next.focus();
    });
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
      const project = context?.project;
      if (project) for (const ticker of licensedPilot) {
        try { sessionStorage.removeItem(ratingStorageKey(project,identifiers[ticker])); } catch (_) {}
      }
      context=undefined;
      calendarQueries.clear();
      activeDepot='overview';
      activeIndustry='All';
      industryScrollLeft=0;
      input.value='';
      search.hidden=true;
      depotTabs.hidden=true;
      depotTabs.replaceChildren();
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
        activeDepot='overview';
        activeIndustry='All';
        industryScrollLeft=0;
        calendarQueries.clear();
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
