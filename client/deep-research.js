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
  const percentage = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
  const formats = new Map();
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const label = stock => names[stock.ticker] ?? stock.name;
  const isin = stock => stock.isin || stock.eur_quote?.isin || identifiers[stock.ticker];
  const wkn = stock => stock.wkn || wkns[stock.ticker];
  const pct = value => finite(value) ? percentage.format(value) + '%' : '—';
  const signed = (value, suffix = '%') => (value > 0 ? '+' : '') + percentage.format(value) + suffix;
  const percentOf = (value, base) => finite(value) && finite(base) && base > 0 ? 100 * value / base : null;

  const modules = [
    ['fiscal-year', 'Fiscal year'], ['business', 'Company profile'], ['segments', 'Business segments'],
    ['charting', 'Charting'], ['revenue-flow', 'Revenue to earnings'], ['f-score', 'Piotroski F-score'],
    ['statements', 'Financial statements'], ['geography', 'Geography & customers']
  ];
  const income = [
    ['Revenue', 'revenue'], ['Cost of revenue', 'costOfRevenue'], ['Gross profit', 'grossProfit'],
    ['Research & development', 'researchAndDevelopment'], ['Marketing & sales', 'marketingAndSales'],
    ['General & administrative', 'generalAndAdministrative'], ['Operating income', 'operatingIncome'],
    ['Income before tax', 'incomeBeforeTax'], ['Tax provision', 'taxProvision'], ['Net income', 'netIncome'], ['Diluted EPS', 'dilutedEps', 'price']
  ];
  const balance = [
    ['Cash and cash equivalents', 'cashAndEquivalents'], ['Marketable securities', 'marketableSecurities'],
    ['Current assets', 'currentAssets'], ['Total assets', 'totalAssets'], ['Current liabilities', 'currentLiabilities'],
    ['Long-term debt', 'longTermDebt'], ['Total liabilities', 'totalLiabilities'], ['Stockholders’ equity', 'equity']
  ];
  const cash = [
    ['Operating cash flow', 'operatingCashFlow'], ['Investing cash flow', 'investingCashFlow'],
    ['Financing cash flow', 'financingCashFlow'], ['Capital expenditures', 'capitalExpenditures'],
    ['Finance lease principal', 'financeLeasePrincipal'], ['Free cash flow', 'freeCashFlow'],
    ['Share repurchases', 'repurchases'], ['Dividends paid', 'dividendsPaid']
  ];
  const ratios = [
    ['Gross margin', 'grossMarginPct', '%'], ['Operating margin', 'operatingMarginPct', '%'],
    ['Return on invested capital', 'roicPct', '%'], ['Diluted EPS', 'dilutedEps', 'price']
  ];
  const chartPresets = [
    ['Revenue & profit', [['Revenue','revenue'], ['Operating income','operatingIncome'], ['Net income','netIncome']]],
    ['Cash flow', [['Operating cash flow','operatingCashFlow'], ['Free cash flow','freeCashFlow']]],
    ['Margins', [['Gross margin','grossMarginPct'], ['Operating margin','operatingMarginPct']]],
    ['Diluted EPS', [['Diluted EPS','dilutedEps']]]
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
    if (!formats.has(key)) formats.set(key, new Intl.NumberFormat('en-GB', {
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
  function fiscal(years, currency, filing) {
    const last = years.at(-1), previous = years.at(-2);
    const section = panel('fiscal-year', 'Fiscal year ' + last.year, currency);
    const metrics = el('dl', 'deep-research-metrics');
    const fields = [
      ['Revenue','revenue'], ['Operating income','operatingIncome'], ['Operating margin','operatingMarginPct','%'],
      ['Net income','netIncome'], ['Free cash flow','freeCashFlow'], ['ROIC','roicPct','%'], ['Diluted EPS','dilutedEps','price']
    ];
    for (const [caption,key,unit] of fields) {
      if (!finite(last[key])) continue;
      const change = previous && finite(previous[key]) ? unit === '%' ? last[key]-previous[key]
        : previous[key] > 0 ? percentOf(last[key]-previous[key],previous[key]) : null : null;
      const value = unit === '%' ? pct(last[key]) : amount(last[key],currency,unit !== 'price');
      definition(metrics,caption,value,finite(change) ? signed(change,unit === '%' ? ' pp' : '%') + ' vs ' + previous.year : '');
    }
    section.append(metrics);
    if (filing?.methods?.freeCashFlow) section.append(el('p','deep-research-muted',filing.methods.freeCashFlow));
    if (filing?.methods?.roic) section.append(el('p','deep-research-muted',filing.methods.roic));
    return section;
  }
  function profile(stock, filing, vendor) {
    const facts = filing?.profile, provider = vendor?.overview;
    const section = panel('business', 'Company profile');
    if (facts?.description) section.append(el('p','deep-research-business-copy',facts.description));
    const rows = [
      ['Sector',provider?.sector || stock.cluster], ['Headquarters', facts?.headquarters || provider?.country],
      ['CEO',facts?.ceo], ['Employees',finite(facts?.employees ?? provider?.employees) ? integer.format(facts?.employees ?? provider?.employees) : null],
      ['Founded',facts?.founded], ['Listed since',facts?.ipo], ['Fiscal year ends',facts?.fiscalYearEnd], ['Exchange',facts?.exchange || stock.exchange], ['Reporting currency',filing?.currency ?? vendor?.financials?.currency ?? stock.currency]
    ];
    const metrics = el('dl','deep-research-metrics');
    rows.filter(([,value])=>value).forEach(([key,value])=>definition(metrics,key,value));
    section.append(metrics);
    if (facts?.website) section.append(sourceLink('Company website',facts.website));
    return section;
  }
  function breakdown(id, title, rows, years, currency) {
    const year = years.at(-1).year, priorYear = years.at(-2)?.year;
    const section = panel(id,title,year + ' · ' + currency);
    const bars = el('div','deep-research-breakdown');
    const total = years.at(-1).revenue;
    for (const row of rows) {
      const current = row.values[year], previous = row.values[priorYear];
      if (!finite(current)) continue;
      const share = percentOf(current,total);
      const item = el('div','deep-research-bar-row');
      const name = el('span','',row.name);
      const track = el('div','deep-research-track');
      const fill = el('span');
      fill.style.width = Math.min(100, Math.max(0,share ?? 0)) + '%';
      track.setAttribute('aria-hidden','true');
      track.append(fill);
      item.append(name,track,el('strong','',amount(current,currency,true)),el('span','deep-research-muted',pct(share)));
      if (finite(previous) && previous > 0) item.title = signed(100*(current/previous-1)) + ' vs ' + priorYear;
      bars.append(item);
    }
    section.append(bars,table(['Reported revenue',...years.map(row=>String(row.year))],rows.map(row=>[row.name,...years.map(({year})=>amount(row.values[year],currency,true))]),title));
    return section;
  }
  function charting(years, currency) {
    const section = panel('charting','Charting',years[0].year + '–' + years.at(-1).year);
    const content = el('div');
    section.append(content);
    const available = chartPresets.filter(([,series])=>series.some(([,key])=>years.some(row=>finite(row[key]))));
    function draw(index) {
      const [title,series] = available[index];
      const plot = el('div','deep-research-plot');
      plot.setAttribute('role','img');
      plot.setAttribute('aria-label',title + ' by fiscal year. Values are listed below the chart.');
      const values = years.flatMap(row=>series.map(([,key])=>row[key]).filter(finite));
      const upper = Math.max(0,...values), lower = -Math.min(0,...values);
      plot.style.setProperty('--positive-share', (100*upper/(upper+lower || 1)) + '%');
      for (const row of years) {
        const group = el('div','deep-research-plot-group');
        const columns = el('div','deep-research-plot-bars');
        series.forEach(([label,key],i)=> {
          const slot = el('div','deep-research-plot-slot');
          const bar = el('div','deep-research-plot-bar');
          const value = row[key];
          bar.dataset.series = String(i);
          bar.style.height = (finite(value) ? 100*Math.abs(value)/((value < 0 ? lower : upper) || 1) : 0) + '%';
          bar.title = label + ' · ' + (key.endsWith('Pct') ? pct(value) : amount(value,currency,key!=='dilutedEps'));
          bar.classList.toggle('is-negative',finite(value) && value < 0);
          slot.append(bar);
          columns.append(slot);
        });
        group.append(columns,el('span','',String(row.year)));
        plot.append(group);
      }
      const dataTable = table(['Metric',...years.map(({year})=>String(year))], series.map(([label,key])=>[
        label,...years.map(row=>key.endsWith('Pct') ? pct(row[key]) : amount(row[key],currency,key!=='dilutedEps'))
      ]),title);
      const legend = el('ul','deep-research-chart-legend');
      series.forEach(([label],i)=>{const entry=el('li','',label);entry.dataset.series=String(i);legend.append(entry);});
      const restoreFocus = content.contains(document.activeElement);
      content.replaceChildren(toggleGroup(available.map(([label])=>label),index,draw,'Chart metrics'),plot,legend,dataTable);
      if (restoreFocus) content.querySelector('[aria-pressed="true"]')?.focus();
    }
    if (available.length) draw(0);
    return section;
  }
  function earningsFlow(row,currency) {
    const section = panel('revenue-flow','Revenue to earnings',row.year + ' · ' + currency);
    const steps = [
      ['Cost of revenue','costOfRevenue'],['Research & development','researchAndDevelopment'],
      ['Marketing & sales','marketingAndSales'],['General & administrative','generalAndAdministrative'],['Operating income','operatingIncome']
    ];
    const total = el('p','deep-research-flow-total',amount(row.revenue,currency,true));
    total.append(el('span','deep-research-muted','Reported revenue'));
    section.append(total);
    if (steps.every(([,key])=>finite(row[key]) && row[key]>=0) && row.revenue > 0) {
      const flow = el('div','deep-research-flow');
      flow.setAttribute('aria-hidden','true');
      for (const [,key] of steps) {
        const slice = el('span');
        slice.style.flexGrow = row[key];
        flow.append(slice);
      }
      section.append(flow);
    }
    const items = el('dl','deep-research-metrics deep-research-flow-values');
    [...steps,['Income tax','taxProvision'],['Net income','netIncome']].forEach(([label,key])=>{
      if (finite(row[key])) definition(items,label,amount(row[key],currency,true),pct(percentOf(row[key],row.revenue)) + ' of revenue');
    });
    section.append(items);
    return section;
  }
  function piotroski(filing, year) {
    const section = panel('f-score','Piotroski F-score',String(year));
    const supplied = filing?.annual?.find(row=>row.year===year)?.fScoreFactors;
    if (!Array.isArray(supplied) || supplied.length !== 9) {
      section.append(el('p','deep-research-muted','The nine year-over-year inputs are required to calculate this score.'));
      return section;
    }
    const scores = supplied.map(item=>item.pass ?? item.passed);
    const complete = scores.every(result=>typeof result==='boolean');
    if (complete) section.append(el('p','deep-research-flow-total',scores.filter(Boolean).length + ' / 9'));
    section.append(table(['Test','Result'],supplied.map((item,index)=>[item.label,scores[index]===true ? 'Pass' : scores[index]===false ? 'Fail' : 'Unavailable']),'Piotroski tests'));
    if (filing?.methods?.fScore) section.append(el('p','deep-research-muted',filing.methods.fScore));
    return section;
  }
  function statements(years,currency,filing) {
    const section = panel('statements','Financial statements',currency + ' · Annual');
    const content = el('div');
    section.append(content);
    const sets = [['Income statement',income],['Balance sheet',balance],['Cash flow',cash],['Ratios',ratios]]
      .filter(([,metrics])=>metrics.some(([,key])=>years.some(row=>finite(row[key]))));
    function draw(index) {
      const [title,metrics] = sets[index];
      const columns = ['Metric',...years.map(({year})=>String(year))];
      const fields=metrics.filter(([,key])=>years.some(row=>finite(row[key])));
      const rows = fields.map(([label,key,kind])=>[label,...years.map(row=>kind==='%' ? pct(row[key]) : amount(row[key],currency,kind!=='price'))]);
      const restoreFocus = content.contains(document.activeElement);
      const controls = el('div','deep-research-statement-controls');
      controls.append(toggleGroup(sets.map(([text])=>text),index,draw,'Financial statement'));
      const csv = button('CSV',()=>{
        const csvValue = value => '"' + String(value ?? '').replaceAll('"','""') + '"';
        const rawRows = fields.map(([label,key])=>[label,...years.map(row=>row[key])]);
        const data = [columns,...rawRows].map(row=>row.map(csvValue).join(',')).join('\n');
        const href = URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));
        const anchor = el('a');
        anchor.href = href;
        anchor.download = 'financial-statement-' + currency.toLowerCase() + '.csv';
        anchor.click();
        setTimeout(()=>URL.revokeObjectURL(href),0);
      },'deep-research-action');
      controls.append(csv);
      content.replaceChildren(controls,table(columns,rows,title));
      if (filing?.sources?.[0]) content.append(sourceLink('Open annual filing',filing.sources[0].url));
      if (restoreFocus) content.querySelector('[aria-pressed="true"]')?.focus();
    }
    if (sets.length) draw(0);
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
      header.append(identity,pricing);
      if (canRequest(stock)) header.append(rating(stock));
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
      root.append(button('← All stocks',()=>select(null),'deep-research-back'),companyHeader(stock));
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
        available.set('fiscal-year',fiscal(years,currency,currentFiling));
        const segments = currentFiling.segments;
        if (segments?.length) available.set('segments',breakdown('segments','Business segments',segments,years,currency));
        available.set('charting',charting(years,currency));
        if (finite(year.revenue) && finite(year.operatingIncome)) available.set('revenue-flow',earningsFlow(year,currency));
        if (currentFiling) available.set('f-score',piotroski(currentFiling,year.year));
        available.set('statements',statements(years,currency,currentFiling));
        if (currentFiling.geography?.length) {
          const section = breakdown('geography','Geography & customers',currentFiling.geography,years,currency);
          if (currentFiling.methods?.geography) section.append(el('p','deep-research-muted',currentFiling.methods.geography));
          available.set('geography',section);
        }
      } else if (provider?.financials?.years?.length) {
        root.append(el('p','deep-research-muted','Eulerpool returned annual financials. The monetary units still need verification.'));
      } else if (stock.ticker!==defaultCompany || filingFailed) {
        root.append(el('p','deep-research-muted','Annual financials are unavailable for this stock.'));
      }
      const navigation = el('nav','deep-research-section-links');
      navigation.setAttribute('aria-label','Research modules');
      for (const [id,label] of modules) {
        if (!available.has(id)) continue;
        const anchor = el('a','',label);
        anchor.href = '#research-' + id;
        anchor.addEventListener('click',event=>{event.preventDefault();available.get(id).scrollIntoView({block:'start'});});
        navigation.append(anchor);
      }
      if (available.size>1) root.append(navigation);
      root.append(fragment(modules.map(([key])=>available.get(key)).filter(Boolean)));
      const links = el('footer','deep-research-sources');
      currentFiling?.sources?.forEach(({label,url})=>links.append(sourceLink(label,url)));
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
