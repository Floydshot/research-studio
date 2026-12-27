(() => {
  'use strict';

  const identifiers = {
    AAPL: 'US0378331005', AMD: 'US0079031078', AMZN: 'US0231351067', ANET: 'US0404132054',
    AVGO: 'US11135F1012', CRWD: 'US22788C1053', GOOGL: 'US02079K3059', META: 'US30303M1027',
    MSFT: 'US5949181045', NET: 'US18915M1071', NOW: 'US81762P1021', NVDA: 'US67066G1040',
    PANW: 'US6974351057', TSM: 'US8740391003'
  };
  const names = { META: 'Meta Platforms' };
  const wkns = { META: 'A1JWVX' };
  const licensedPilot = new Set(['AAPL','AMD','AMZN','ANET','CRWD','GOOGL','META','MSFT','NET','NOW','NVDA','PANW']);
  const defaultCompany = 'META';
  const integer = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
  const percentage = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
  const oneDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const twoDecimals = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formats = new Map();
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const label = stock => names[stock.ticker] ?? stock.name;
  const isin = stock => stock.isin || stock.eur_quote?.isin || identifiers[stock.ticker];
  const wkn = stock => stock.wkn || wkns[stock.ticker];
  const pct = value => finite(value) ? percentage.format(value) + '%' : '—';
  const signed = (value, suffix = '%') => (value > 0 ? '+' : '') + percentage.format(value) + suffix;
  const percentOf = (value, base) => finite(value) && finite(base) && base > 0 ? 100 * value / base : null;

  const modules = ['fiscal-year','business','segments','revenue-flow','f-score','statements','geography'];
  const income = [
    ['Umsatz','revenue'], ['Herstellungskosten','costOfRevenue'], ['Bruttogewinn','grossProfit'],
    ['Forschung und Entwicklung','researchAndDevelopment'], ['Vertrieb und Marketing','marketingAndSales'],
    ['Allgemeine Verwaltung','generalAndAdministrative'], ['Operatives Ergebnis','operatingIncome'],
    ['Ergebnis vor Steuern','incomeBeforeTax'], ['Ertragsteuern','taxProvision'], ['Gewinn','netIncome'], ['Verwässertes EPS','dilutedEps','price']
  ];
  const balance = [
    ['Liquide Mittel','cashAndEquivalents'], ['Marktgängige Wertpapiere','marketableSecurities'],
    ['Umlaufvermögen','currentAssets'], ['Bilanzsumme','totalAssets'], ['Kurzfristige Verbindlichkeiten','currentLiabilities'],
    ['Langfristige Schulden','longTermDebt'], ['Verbindlichkeiten gesamt','totalLiabilities'], ['Eigenkapital','equity']
  ];
  const cash = [
    ['Operativer Cashflow','operatingCashFlow'], ['Investitionscashflow','investingCashFlow'],
    ['Finanzierungscashflow','financingCashFlow'], ['Investitionen in Sachanlagen','capitalExpenditures'],
    ['Tilgung von Finanzierungsleasing','financeLeasePrincipal'], ['Free Cashflow laut Meta','freeCashFlow'],
    ['Aktienrückkäufe','repurchases'], ['Gezahlte Dividenden','dividendsPaid']
  ];
  const ratios = [
    ['Bruttomarge','grossMarginPct','%'], ['EBIT-Marge','operatingMarginPct','%'],
    ['Kapitalrendite','roicPct','%'], ['Verwässertes EPS','dilutedEps','price']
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
      row.append(name, ...cells.map(value => el('td', '', value)));
      body.append(row);
    }
    element.append(head, body);
    scroll.append(element);
    return scroll;
  }
  function compactMetric(value) {
    if (!finite(value)) return '—';
    if (Math.abs(value) >= 1e9) return oneDecimal.format(value/1e9) + ' Mrd.';
    if (Math.abs(value) >= 1e6) return oneDecimal.format(value/1e6) + ' Mio.';
    return integer.format(value);
  }
  function fiscal(years, currency) {
    const last = years.at(-1), previous = years.at(-2);
    const section = panel('fiscal-year', 'Geschäftsjahr ' + last.year, currency);
    const metrics = el('dl', 'deep-research-metrics deep-research-fiscal');
    const fields = [
      ['Umsatz','revenue'], ['EBIT','operatingIncome'], ['EBIT-Marge','operatingMarginPct','%'],
      ['Gewinn','netIncome'], ['Free Cashflow','freeCashFlowBeforeFinanceLeases'],
      ['ROIC (nach Steuern)','roicPct','%'], ['Gewinn je Aktie (verwässert)','dilutedEps','price']
    ];
    for (const [caption,key,unit] of fields) {
      if (!finite(last[key])) continue;
      const change = finite(previous?.[key]) ? unit === '%' ? last[key]-previous[key]
        : previous[key] > 0 ? percentOf(last[key]-previous[key],previous[key]) : null : null;
      const value = unit === '%' ? oneDecimal.format(last[key]) + ' %'
        : unit === 'price' ? twoDecimals.format(last[key]) : compactMetric(last[key]);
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
  function profile(stock, filing, vendor) {
    const facts = filing?.profile, provider = vendor?.overview;
    const section = panel('business', 'Geschäftsmodell');
    if (facts?.description) section.append(el('p','deep-research-business-copy',facts.description));
    const rows = [
      ['Branche',provider?.sector || stock.cluster], ['Hauptsitz', facts?.headquarters || provider?.country],
      ['CEO',facts?.ceo], ['Mitarbeiter',finite(facts?.employees ?? provider?.employees) ? integer.format(facts?.employees ?? provider?.employees) : null],
      ['Gegründet',facts?.founded], ['Börsennotiert seit',facts?.ipo], ['Geschäftsjahr endet',facts?.fiscalYearEnd], ['Börse',facts?.exchange || stock.exchange], ['Berichtswährung',filing?.currency ?? vendor?.financials?.currency ?? stock.currency]
    ];
    const metrics = el('dl','deep-research-metrics');
    rows.filter(([,value])=>value).forEach(([key,value])=>definition(metrics,key,value));
    section.append(metrics);
    if (facts?.website) section.append(sourceLink('Unternehmenswebsite',facts.website));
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
      currency:filing.currency,initialPeriod:'Q3 2026'});
    if (flow) section.append(flow);
    return section;
  }
  function piotroski(filing, year) {
    const section = panel('f-score','Piotroski F-Score');
    const periods = filing.annual.filter(row=>row.fScoreFactors?.length===9);
    const details = el('div');
    function draw(index) {
      const {year,fScoreFactors} = periods[index];
      const selected = toggleGroup(periods.map(row=>String(row.year)),index,draw,'Geschäftsjahr für Piotroski F-Score');
      const scores = fScoreFactors.map(item=>item.passed);
      const score = el('p','deep-research-flow-total',scores.filter(Boolean).length + ' / 9');
      const focus = details.contains(document.activeElement);
      details.replaceChildren(selected,score,table(['Test '+year,'Ergebnis'],fScoreFactors.map((item,i)=>[
        item.label,scores[i]===true ? 'Erfüllt' : scores[i]===false ? 'Nicht erfüllt' : '—'
      ]),'Piotroski F-Score'));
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
    const quarters = (filing.quarters ?? []).map(row=>({...row,
      grossMarginPct:percentOf(row.grossProfit,row.revenue),operatingMarginPct:percentOf(row.operatingIncome,row.revenue)}));
    const sets = [['GuV',income],['Bilanz',balance],['Cashflow',cash],['Kennzahlen',ratios]];
    let statement = 'GuV', quarterly = false, mode = 0;
    function draw(focusGroup) {
      const rows = quarterly ? quarters : years, chronological = rows.slice().reverse();
      const available = sets.filter(([,metrics])=>metrics.some(([,key])=>rows.some(row=>finite(row[key]))));
      const index = Math.max(0,available.findIndex(([title])=>title===statement));
      const [title,metrics] = available[index];
      statement = title;
      const columns = ['Kennzahl',...chronological.map(row=>String(row.period ?? row.year))];
      const fields=metrics.filter(([,key])=>rows.some(row=>finite(row[key])));
      function display(row,key,kind) {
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
        return kind==='%' ? pct(row[key]) : kind==='price' ? twoDecimals.format(row[key]) : compactMetric(row[key]);
      }
      const controls = el('div','deep-research-statement-controls');
      const sectionControls = toggleGroup(available.map(([name])=>name),index,value=>{statement=available[value][0];draw('statement');},'Rechnung');
      controls.append(sectionControls);
      const periodControls = toggleGroup(['Jahre','Quartale'],Number(quarterly),value=>{quarterly=Boolean(value);draw('period');},'Zeitraum');
      if (quarters.length) controls.append(periodControls);
      const modeControls = toggleGroup(['Betrag','% vom Umsatz','Veränderung'],mode,value=>{mode=value;draw('mode');},'Anzeigen als');
      controls.append(modeControls);
      const csv = button('CSV',()=>{
        const csvValue = value => '"' + String(value ?? '').replaceAll('"','""') + '"';
        const rawRows = fields.map(([label,key])=>[label,...chronological.map(row=>row[key])]);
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
      if (mode===2) content.append(el('p','deep-research-muted','Veränderung gegenüber dem entsprechenden Vorjahreszeitraum.'));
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

  let mounted,clear;
  function mount({root,search}) {
    if (mounted) return;
    const input = search.querySelector('input');
    const results = search.querySelector('#deep-research-results');
    const status = el('span','sr-only');
    status.setAttribute('aria-live','polite');
    search.append(status);
    let context, activeTicker, filing, filingFailed=false, filingRequest, provider, providerState='', request, matches=[];

    function stockUrl(ticker) {
      const url = new URL(location.href);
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
        request?.abort();
        request=undefined;
        provider=null;
        providerState='';
      }
      activeTicker=ticker;
      input.value='';
      results.hidden=true;
      const url = stockUrl(ticker);
      if (navigate && location.href!==url.href) history.pushState(history.state,'',url);
      render();
      if (navigate) root.querySelector('h2')?.focus();
    }
    function title(text) {
      const heading = el('h2','',text);
      heading.tabIndex = -1;
      return heading;
    }
    function directory() {
      const header = el('header','deep-research-directory-head');
      header.append(title(context.pilot.length ? context.pilotName : 'Stock directory'));
      if (context.pilot.length) header.append(el('span','deep-research-muted',context.pilot.length + ' stocks'));
      const stocks = context.pilot.length ? [...context.pilot] : context.catalog.filter(stock=>stock.ticker===defaultCompany);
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
      root.append(header,grid);
    }
    async function requestProvider(stock) {
      if (!canRequest(stock) || request) return;
      const controller = new AbortController();
      request = controller;
      providerState = 'loading';
      render();
      try {
        const response = await fetch('/api/projects/floyd/deep-research/' + encodeURIComponent(isin(stock)),{signal:controller.signal,cache:'no-store'});
        if (request!==controller) return;
        if (response.status===401) providerState='sign-in';
        else {
          const data = await response.json();
          if (request!==controller) return;
          provider=data;
          providerState=data.status || 'unavailable';
        }
      } catch (error) {
        if (request!==controller) return;
        providerState='unavailable';
      } finally {
        if (request===controller) {request=undefined;render();}
      }
    }
    function canRequest(stock) {
      return context.project==='floyd' && licensedPilot.has(stock.ticker) && Boolean(isin(stock));
    }
    function rating(stock) {
      const box = el('div','deep-research-rating');
      const title = el('span','deep-research-muted','Eulerpool Rating');
      const stars = provider?.rating?.stars;
      const messages = {'loading':'Loading Eulerpool…','not-configured':'API key required','rate-limited':'Request limit reached','sign-in':'Sign in again','unavailable':'Data unavailable','ready':'Rating unavailable','partial':'Rating unavailable'};
      const value = el('strong','',finite(stars) ? stars + ' / 5' : '—');
      if (provider?.rating?.date) value.title = 'Eulerpool · ' + provider.rating.date;
      box.append(title,value);
      if (providerState==='not-configured') {
        box.append(sourceLink('Eulerpool developer portal','https://eulerpool.com/developers'));
      } else {
        const text = providerState==='loading' ? 'Loading…' : providerState ? 'Refresh Eulerpool' : 'Load Eulerpool data';
        const action = button(text,()=>requestProvider(stock),'deep-research-action');
        action.disabled = providerState==='loading' || providerState==='rate-limited';
        box.append(action);
      }
      const message = messages[provider?.sections?.rating==='rate-limited' ? 'rate-limited' : providerState];
      if (!finite(stars) && message && providerState!=='loading') box.append(el('span','deep-research-muted',message));
      const quota = provider?.quota;
      if (Number.isInteger(quota?.remaining)) box.append(el('span','deep-research-muted',integer.format(quota.remaining) + ' requests left'));
      if (Number.isInteger(quota?.remainingToday)) box.append(el('span','deep-research-muted',integer.format(quota.remainingToday) + ' left today'));
      return box;
    }
    function companyHeader(stock) {
      const header = el('header','deep-research-company');
      const identity = el('div','deep-research-identity');
      const copy = el('div');
      const keys = [stock.ticker,isin(stock) && 'ISIN ' + isin(stock), wkn(stock) && 'WKN ' + wkn(stock)].filter(Boolean);
      copy.append(title(label(stock)),el('p','deep-research-muted',keys.join(' · ')));
      identity.append(context.companyLogo(stock.ticker,'stock-symbol deep-research-logo',undefined,true),copy);
      const pricing = el('div','deep-research-market');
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
      pricing.append(quoteLine);
      if (quote?.date) pricing.append(el('span','deep-research-muted',[quote.eurQuote?.venue || 'EUR',quote.date].join(' · ')));
      const market = el('div','deep-research-market-line');
      market.append(pricing);
      if (canRequest(stock)) market.append(rating(stock));
      header.append(identity,market,button('← ' + (context.pilotName || 'Alle Aktien'),()=>select(null),'deep-research-back'));
      return header;
    }
    function render() {
      if (!context || root.hidden) return;
      const stock = context.catalog.find(({ticker})=>ticker===activeTicker);
      root.replaceChildren();
      if (!stock) {
        if (activeTicker) root.append(el('p','deep-research-muted','This stock is not in the Treehouse directory.'));
        directory();
        return;
      }
      root.append(companyHeader(stock));
      const currentFiling = stock.ticker===defaultCompany ? filing : null;
      if (stock.ticker===defaultCompany && !currentFiling && !filingFailed) {
        root.append(el('p','deep-research-muted','Loading Meta’s annual filing…'));
        filingRequest ??= fetch('client/deep-research-meta.json').then(response=>{
          if (!response.ok) throw new Error('Filing unavailable');
          return response.json();
        }).then(data=>{filing=data;render();}).catch(()=>{filingFailed=true;render();});
      }
      const years = currentFiling?.annual ?? [];
      const currency = currentFiling?.currency;
      const available = new Map();
      const company = profile(stock,currentFiling,provider);
      if (!currentFiling) {
        const valuation = el('dl','deep-research-metrics');
        const fields = [['P/E','current_pe'],['Forward P/E','forward_pe'],['P/S','ps_ratio']];
        for (const [label,key] of fields) if (finite(stock[key]) && stock[key] > 0) definition(valuation,label,percentage.format(stock[key])+'×');
        if (finite(stock.div_yield) && stock.div_yield>=0) definition(valuation,'Dividend yield',pct(stock.div_yield));
        if (valuation.childElementCount) company.append(valuation);
      }
      available.set('business',company);
      if (years.length && currency) {
        const year = years.at(-1);
        available.set('fiscal-year',fiscal(years,currency));
        if (currentFiling.segments?.length) available.set('segments',breakdown('segments',
          'Womit ' + label(stock) + ' Geld verdient',currentFiling.segments,years,currency,[
            {label:'Produkte',rows:currentFiling.revenueSources,detail:'Aufteilung nach Umsatzarten aus der Umsatzüberleitung im Geschäftsbericht.'},
            {label:'Segmente',rows:currentFiling.segments}
          ]));
        if (finite(year.revenue) && finite(year.operatingIncome)) available.set('revenue-flow',earningsFlow(stock,currentFiling));
        if (currentFiling) available.set('f-score',piotroski(currentFiling,year.year));
        available.set('statements',statements(years,currency,currentFiling));
        if (currentFiling.geography?.length) {
          available.set('geography',breakdown('geography','Regionen und Kunden',currentFiling.geography,years,currency,undefined,currentFiling.methods?.geography));
        }
      } else if (provider?.financials?.years?.length) {
        root.append(el('p','deep-research-muted','Eulerpool returned annual financials. The monetary units still need verification.'));
      } else if (stock.ticker!==defaultCompany || filingFailed) {
        root.append(el('p','deep-research-muted','Annual financials are unavailable for this stock.'));
      }
      root.append(fragment(modules.map(key=>available.get(key)).filter(Boolean)));
      const links = el('footer','deep-research-sources');
      if (currentFiling) {
        const sources = el('details','deep-research-methods');
        sources.append(el('summary','','Quellen und Berechnung'));
        const sourceList = el('div','deep-research-sources');
        currentFiling.sources?.forEach(({label,url})=>sourceList.append(sourceLink(label,url)));
        sources.append(sourceList,el('p','','Free Cashflow in der Jahresübersicht ist operativer Cashflow abzüglich Investitionen in Sachanlagen, vor Tilgung von Finanzierungsleasing.'));
        for (const key of ['roic','fScore','statements']) if (currentFiling.methods?.[key]) sources.append(el('p','',currentFiling.methods[key]));
        links.append(sources);
      }
      if (canRequest(stock)) links.append(sourceLink('Eulerpool API & pricing','https://eulerpool.com/financial-data-api/pricing'));
      if (provider?.overview || provider?.rating || provider?.financials) links.append(sourceLink('Data by Eulerpool','https://eulerpool.com/'));
      if (links.childElementCount) root.append(links);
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
    window.addEventListener('popstate',()=>{
      if (root.hidden || new URLSearchParams(location.search).get('view')!=='deep-research') return;
      const ticker=new URLSearchParams(location.search).get('stock')?.toUpperCase() ?? null;
      if (ticker!==activeTicker) select(ticker,false);
    });
    clear = () => {
      request?.abort();
      request=undefined;
      provider=null;
      providerState='';
      context=undefined;
      input.value='';
      results.hidden=true;
      results.replaceChildren();
      root.replaceChildren();
    };
    mounted = next => {
      const reset = context?.project!==next.project;
      context=next;
      const ticker=new URLSearchParams(location.search).get('stock')?.toUpperCase() ?? null;
      if (reset) {
        request?.abort();
        request=undefined;
        provider=null;
        providerState='';
      }
      if (reset || ticker!==activeTicker) select(ticker,false);
      else render();
    };
  }
  window.TreehouseDeepResearch = {mount,reset:()=>clear?.(),update:context=>mounted?.(context)};
})();
