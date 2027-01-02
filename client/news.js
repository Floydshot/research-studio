'use strict';

(() => {
  const pageSize = 20;
  const timeZone = 'Europe/Berlin';
  const timestamp = new Intl.DateTimeFormat('de-DE', {dateStyle:'short',timeStyle:'short',timeZone});
  const clock = new Intl.DateTimeFormat('de-DE', {timeStyle:'short',timeZone});
  const dayFormat = new Intl.DateTimeFormat('sv-SE', {timeZone});
  const topicFilters = [
    ['', 'Alle'], ['latest', 'Aktuell'], ['markets', 'Märkte'], ['economy', 'Wirtschaft'],
    ['technology', 'Technologie'], ['companies', 'Unternehmen'], ['politics', 'Politik'], ['forecasts', 'Prognosen']
  ];
  const topicLabels = new Map([
    ...topicFilters,
    ['wealth', 'Vermögen'], ['ai', 'KI'],
    ['crypto', 'Krypto'], ['sustainability', 'Nachhaltigkeit'], ['healthcare', 'Pharma']
  ]);
  const topicAliases = new Map([
    ['markte','markets'], ['markt','markets'], ['market','markets'], ['markets','markets'],
    ['wirtschaft','economy'], ['economy','economy'], ['economic','economy'], ['economics','economy'], ['macro','economy'],
    ['technologie','technology'], ['technology','technology'], ['tech','technology'],
    ['unternehmen','companies'], ['company','companies'], ['companies','companies'], ['corporate','companies'], ['business','companies'], ['ticker','companies'],
    ['politik','politics'], ['politics','politics'], ['political','politics'],
    ['vermogen','wealth'], ['wealth','wealth'], ['investing','wealth'],
    ['krypto','crypto'], ['crypto','crypto'], ['cryptocurrency','crypto'],
    ['nachhaltigkeit','sustainability'], ['sustainability','sustainability'], ['esg','sustainability'],
    ['prognosen','forecasts'], ['forecast','forecasts'], ['forecasts','forecasts'], ['predictions','forecasts'],
    ['pharma','healthcare'], ['healthcare','healthcare'], ['health care','healthcare'],
    ['ki','ai'], ['ai','ai'], ['artificial intelligence','ai'], ['kunstliche intelligenz','ai']
  ]);
  const issuerAliases = {
    GOOGL:['Google'], META:['Meta Platforms'], AMD:['Advanced Micro Devices'],
    'CS.PA':['AXA'], 'MUV2.DE':['Münchener Rück'], 'D05.SI':['DBS Bank','DBS Group']
  };
  const indexHeatmaps = new Map([
    ['sp500','S&P 500'], ['world','MSCI World'], ['dax','DAX'],
    ['eurostoxx','EURO STOXX 50'], ['nasdaq','Nasdaq 100']
  ]);
  const indexCache = new Map();
  const issuerFeeds = new Map();
  const feedRefreshMs = 30 * 60 * 1000;
  const feedRetryMs = 5 * 60 * 1000;
  const issuerBatchSize = 12;
  const issuerRefreshMs = feedRefreshMs;
  let panel, refreshTimer, feed;
  let nextFeedRefresh = 0;
  let nodes, project, marketContext, request, depotRequest, message = '';
  let depots = [], focusTicker = '', topic = '', limit = pageSize, language = 'en';
  let missingIssuers = 0;
  let heatmapScope, heatmapRange = '1d', heatmapRequest;
  let legacyArticleRequest;

  function node(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content !== undefined && content !== null) element.textContent = content;
    return element;
  }

  function words(value) {
    return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
  }

  const securityIsin = stock => window.TreehouseDeepResearch?.securityIsin(stock) || stock.isin || stock.eur_quote?.isin;

  function newsStock(stock) {
    const ticker = String(stock.ticker ?? '').toUpperCase();
    const isin = securityIsin(stock);
    const symbols = new Set([ticker, stock.eur_quote?.symbol].filter(Boolean).map(symbol=>symbol.toUpperCase()));
    if (ticker.endsWith('.DE')) symbols.add(ticker.slice(0,-3) + '.XETRA');
    if (stock.currency === 'USD' && /^[A-Z][A-Z0-9-]*$/.test(ticker)) symbols.add(ticker + '.US');
    const names = [stock.name, ...(Array.isArray(stock.aliases) ? stock.aliases : []), ...(issuerAliases[ticker] ?? [])].map(words)
      .filter(name=>name.length >= 4);
    return {stock, ticker, isin, symbols, names};
  }

  function watchlist() {
    const seen = new Set();
    return depots.flatMap(({stocks})=>stocks).filter(stock=>{
      const ticker = 'ticker:'+stock.ticker.toUpperCase();
      const isin = securityIsin(stock)?.toUpperCase();
      if (seen.has(ticker) || (isin && seen.has(isin))) return false;
      seen.add(ticker);
      if (isin) seen.add(isin);
      return true;
    });
  }

  function selectedNewsStocks() {
    return watchlist().filter(stock=>!focusTicker||stock.ticker===focusTicker).map(newsStock);
  }

  function matchHoldings(item, holdings) {
    const symbols = item.tickers ?? [];
    const isins = item.isins ?? [];
    const title = ' ' + words(item.title) + ' ';
    const cashtags = new Set([...item.title.matchAll(/\$([A-Z][A-Z0-9.-]*)\b/g)].map(([,symbol])=>symbol));
    return holdings.filter(stock=>{
      if (symbols.length || isins.length) {
        return isins.includes(stock.isin) || symbols.some(symbol=>stock.symbols.has(symbol.toUpperCase()));
      }
      return cashtags.has(stock.ticker) || stock.names.some(name=>title.includes(' ' + name + ' '));
    }).map(stock=>stock.ticker);
  }

  function topicKeys(item) {
    const keys = new Set([item.category, ...(item.topics ?? [])].map(label=>topicAliases.get(words(label))).filter(Boolean));
    const title = words(item.title);
    if (/\b(ai|artificial intelligence|openai|chatgpt|generative ai|large language models?)\b/.test(title)) keys.add('ai');
    if (/\b(forecasts?|predictions?|outlook|projections?|consensus estimates|raises? guidance|cuts? guidance|guidance cut)\b/.test(title)) keys.add('forecasts');
    return [...keys];
  }

  function articleLink(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch { return null; }
  }

  function newsEndpoint() {
    return '/api/projects/' + encodeURIComponent(project) + '/news';
  }

  async function followLegacyArticle() {
    if (!project||panel.hidden) return;
    const entry=new URL(location.href);
    const value=entry.searchParams.get('article');
    if (value===null || legacyArticleRequest?.entry===entry.href) return;
    legacyArticleRequest?.controller.abort();
    const current={entry:entry.href,controller:new AbortController()};
    legacyArticleRequest=current;
    const stillCurrent=()=>legacyArticleRequest===current && location.href===current.entry && !panel.hidden;
    try {
      const url=articleLink(value);
      if (url) {
        const query=new URLSearchParams({url:url.href});
        const response=await fetch(newsEndpoint()+'/article?'+query,{cache:'no-store',signal:current.controller.signal});
        const original=response.ok ? articleLink((await response.json()).url) : null;
        if (original && stillCurrent()) {
          location.replace(original.href);
          return;
        }
      }
      if (stillCurrent()) {
        entry.searchParams.delete('article');
        history.replaceState(history.state,'',entry);
      }
    } catch {
      // The feed remains available when a saved link can no longer be resolved.
    } finally {
      if (legacyArticleRequest===current) legacyArticleRequest=undefined;
    }
  }

  function link(item) {
    const url = articleLink(item.url);
    if (!url) return node('span','news-headline',item.title);
    const headline = node('a','news-headline',item.title);
    headline.href = url.href;
    headline.target = '_blank';
    headline.rel = 'noopener noreferrer';
    return headline;
  }

  function byline(item) {
    const row = node('div','news-byline');
    const published = new Date(item.publishedAt);
    const date = node('time',null,dayFormat.format(published) === dayFormat.format(new Date())
      ? clock.format(published) : timestamp.format(published));
    date.dateTime = item.publishedAt;
    date.title = 'Europe/Berlin';
    row.append(date);
    const category = topicLabels.get(topicKeys(item)[0]) ?? item.category;
    if (category) row.append(node('span','news-category',category));
    if (item.publisher && item.publisher !== item.source) row.append(node('span',null,item.publisher));
    if (item.sourceUrl) {
      const provider=node('a','news-provider',item.source);
      provider.href=item.sourceUrl;
      provider.target='_blank';
      provider.rel='noopener noreferrer';
      row.append(provider);
    } else row.append(node('span',null,item.source));
    if (item.matches.length) row.append(node('span','news-holding-label',item.matches.join(', ')));
    return row;
  }

  function syncButtons(container, entries, key, selected) {
    const existing = new Map([...container.children].map(element=>[element.dataset[key],element]));
    for (const [index,[id,label]] of entries.entries()) {
      const button = existing.get(id) ?? node('button','tab');
      existing.delete(id);
      button.type = 'button';
      button.dataset[key] = id;
      if (button.textContent !== label) button.textContent = label;
      button.setAttribute('aria-pressed',String(selected===id));
      if (container.children[index] !== button) container.insertBefore(button,container.children[index] ?? null);
    }
    for (const obsolete of existing.values()) obsolete.remove();
  }

  function renderWatchlist() {
    const stocks=watchlist();
    nodes.watchlist.hidden=!project;
    if (project) window.TreehouseNewsMarket?.renderWatchlist(nodes['watchlist-stocks'],{
      ...marketContext,holdings:stocks,activeTicker:focusTicker,onSelect:selectStock
    });
  }

  function renderEarnings() {
    const dividendTickers=new Set(depots.flatMap(depot=>depot.dividendTickers ?? []));
    const stocks=watchlist().filter(stock=>dividendTickers.has(stock.ticker));
    nodes.earnings.hidden=!project||!stocks.length;
    if (nodes.earnings.hidden) return;
    const today=dayFormat.format(new Date());
    const releases=stocks.filter(({earnings_date: event})=>event?.source==='Yahoo Finance' &&
      /^\d{4}-\d{2}-\d{2}$/.test(event.start) && /^\d{4}-\d{2}-\d{2}$/.test(event.end) &&
      event.end>=today && event.start<=event.end && Number.isFinite(Date.parse(event.start)) &&
      Number.isFinite(Date.parse(event.end)) && Date.now()-Date.parse(event.as_of)<10*86400000)
      .sort((a,b)=>a.earnings_date.start.localeCompare(b.earnings_date.start));
    nodes['earnings-meta'].textContent=releases.length+'/'+stocks.length+' Dividendenaktien · Yahoo Finance';
    nodes['earnings-dates'].replaceChildren();
    if (!releases.length) {
      nodes['earnings-dates'].append(node('p','news-message','Aktuell sind für diese Titel keine Veröffentlichungstermine verfügbar.'));
      return;
    }
    const format=new Intl.DateTimeFormat('de-DE',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
    const list=node('ul','news-earnings-list');
    for (const stock of releases) {
      const event=stock.earnings_date;
      const start=format.format(new Date(event.start)), end=format.format(new Date(event.end));
      const row=node('li');
      const identity=node('span',null,stock.name);
      const schedule=node('div','news-earnings-date');
      const when=node('time',null,start===end ? start : start+' – '+end);
      when.dateTime=event.start;
      schedule.append(when);
      if (event.estimated!==false) schedule.append(node('small',null,'Erwartet'));
      row.append(identity,schedule);
      list.append(row);
    }
    nodes['earnings-dates'].append(list);
  }

  function focusHeadline(url) {
    const headline=[...nodes.articles.querySelectorAll('a.news-headline')].find(link=>link.href===url);
    (headline ?? nodes.query).focus({preventScroll:true});
  }

  function render() {
    const focused=document.activeElement;
    const focusedHeadline=nodes.articles.contains(focused) && focused.matches('a.news-headline') ? focused.href : null;
    const stocks=selectedNewsStocks();
    const issuerData=stocks.map(({ticker})=>issuerFeeds.get(ticker)).filter(Boolean);
    const articles=new Map((feed?.items ?? []).map(item=>[item.url,item]));
    for (const item of issuerData.flatMap(({items})=>items)) {
      const previous=articles.get(item.url);
      articles.set(item.url,previous ? {...previous,
        tickers:[...new Set([...(previous.tickers ?? []),...(item.tickers ?? [])])],
        isins:[...new Set([...(previous.isins ?? []),...(item.isins ?? [])])],
        topics:[...new Set([...(previous.topics ?? []),item.category,...(item.topics ?? [])].filter(Boolean))],
        summary:previous.summary || item.summary
      } : item);
    }
    const search=words(nodes.query.value);
    const portfolioFilter=Boolean(focusTicker);
    const scoped=[...articles.values()].map(item=>({...item,matches:matchHoldings(item,stocks)}))
      .filter(item=>!portfolioFilter || item.matches.length);
    const visible=scoped.filter(item=>
      (!topic||topic==='latest'||topicKeys(item).includes(topic)) &&
      (!search||words([item.title,item.source,item.category,...item.matches].join(' ')).includes(search)))
      .sort((first,second)=>Date.parse(second.publishedAt)-Date.parse(first.publishedAt));
    nodes.articles.replaceChildren(...visible.slice(0,limit).map(item=>{
      const entry=node('li');
      const heading=node('h4');
      heading.append(link(item));
      entry.append(byline(item),heading);
      return entry;
    }));
    if (focusedHeadline) focusHeadline(focusedHeadline);
    nodes.more.hidden=visible.length<=limit;
    const fetchedAt=[feed?.fetchedAt,...issuerData.map(data=>data.fetchedAt)]
      .filter(value=>Number.isFinite(Date.parse(value))).sort().at(-1);
    nodes.fetched.hidden=!fetchedAt;
    if (fetchedAt) {
      nodes.fetched.dateTime=fetchedAt;
      nodes.fetched.textContent=timestamp.format(new Date(fetchedAt));
    }
    nodes.query.disabled=!project;
    nodes['search-toggle'].disabled=!project;
    syncButtons(nodes.topics,topicFilters,'topic',topic);
    nodes.topics.hidden=!project;
    nodes.message.textContent=!project ? ''
      : portfolioFilter && !stocks.length ? 'Für diese Depotauswahl sind keine Titel hinterlegt.'
      : portfolioFilter && !visible.length && depotRequest ? 'Depotmeldungen werden geladen …'
      : portfolioFilter && !visible.length && missingIssuers ? 'Für '+missingIssuers+' Titel antwortet die Nachrichtenquelle gerade nicht.'
      : message || (!visible.length && (feed||issuerData.length)
        ? 'Keine Meldungen für diese Auswahl.'
        : '');
  }

  function updateHeatmapChoices() {
    const selector=nodes['heatmap-universe'];
    const entries=[['','Alle Depots'],...depots.map(({id,name})=>[id,name]),
      ...[...indexHeatmaps].map(([id,name])=>['index:'+id,name])];
    if (entries.length!==selector.options.length || entries.some(([value,name],i)=>
      selector.options[i]?.value!==value || selector.options[i].textContent!==name)) {
      const group=(label,items)=>{
        const options=node('optgroup');
        options.label=label;
        for (const [value,name] of items) {
          const option=node('option',null,name);
          option.value=value;
          options.append(option);
        }
        return options;
      };
      selector.replaceChildren(group('Depots',entries.slice(0,depots.length+1)),group('Indizes',entries.slice(depots.length+1)));
    }
    if (!entries.some(([value])=>value===heatmapScope)) heatmapScope=undefined;
    selector.value=heatmapScope??'';
  }

  async function renderHeatmap() {
    if (!project||!marketContext) return;
    updateHeatmapChoices();
    const board=nodes['heatmap-board'], market=window.TreehouseNewsMarket;
    if (!market) return;
    const scope=nodes['heatmap-universe'].value;
    const indexId=scope.startsWith('index:') ? scope.slice(6) : '';
    nodes.heatmap.hidden=false;
    if (heatmapRequest?.id!==indexId) {
      heatmapRequest?.controller.abort();
      heatmapRequest=undefined;
    }
    if (indexId) {
      const cached=indexCache.get(indexId);
      if (cached) market.renderIndexHeatmap(board,cached.data,heatmapRange);
      if (heatmapRequest || (cached && Date.now()-cached.at<feedRefreshMs)) return;
      if (!cached) market.clearHeatmap(board,'Indexdaten werden geladen …');
      const current={id:indexId,controller:new AbortController()};
      heatmapRequest=current;
      try {
        const response=await fetch(newsEndpoint()+'/index/'+indexId,{signal:current.controller.signal});
        if (!response.ok) throw new Error('Could not load index');
        const data=await response.json();
        if (heatmapRequest!==current) return;
        if (data?.id!==indexId || !data.holdings?.length) throw new Error('Invalid index');
        indexCache.set(indexId,{data,at:Date.now()});
        market.renderIndexHeatmap(board,data,heatmapRange);
      } catch {
        if (heatmapRequest===current && !cached) market.clearHeatmap(board,'Indexdaten sind gerade nicht verfügbar.');
      } finally {
        if (heatmapRequest===current) heatmapRequest=undefined;
      }
      return;
    }
    const selected=depots.find(depot=>depot.id===scope);
    const bases=selected ? [selected] : depots;
    const holdings=[...new Map(bases.flatMap(depot=>depot.stocks).map(stock=>[stock.ticker,stock])).values()];
    const positionValue=stock=>{
      const units=bases.reduce((sum,depot)=>sum+(Number(depot.shares?.[stock.ticker])||0),0);
      return units*(marketContext.quoteEUR?.(stock)?.value ?? 0);
    };
    market.renderHeatmap(board,{...marketContext,holdings,positionValue,range:heatmapRange});
  }

  function renderMarket() {
    if (!project||!marketContext) return;
    renderHeatmap();
    renderEarnings();
  }

  function isNewsVisible() {
    return Boolean(project && !panel.hidden && !document.hidden);
  }

  function scheduleNewsRefresh() {
    clearTimeout(refreshTimer);
    if (!isNewsVisible()) return;
    const delay = Math.max(request || depotRequest ? 60_000 : 0, nextFeedRefresh - Date.now());
    refreshTimer = setTimeout(refreshNewsIfDue, delay);
  }

  function refreshNewsIfDue() {
    if (!isNewsVisible()) return;
    if (request || depotRequest || nextFeedRefresh>Date.now()) {
      scheduleNewsRefresh();
      return;
    }
    load();
    loadWatchlist();
    if (nodes['heatmap-universe'].value.startsWith('index:')) renderHeatmap();
  }

  async function load() {
    if (!project) return;
    request?.abort();
    const current = new AbortController();
    nextFeedRefresh=Date.now()+feedRefreshMs;
    let updated = false;
    request = current;
    message = 'News werden geladen …';
    render();
    try {
      const response = await fetch(newsEndpoint()+'?language=' + language,
        {cache:'no-store',signal:current.signal});
      if (request !== current) return;
      if (!response.ok) {
        message = response.status === 401 ? 'Melde dich erneut an, um den Feed zu laden.'
          : 'Der Eulerpool-Feed ist gerade nicht erreichbar.';
        return;
      }
      const data = await response.json();
      if (request !== current) return;
      if (!Array.isArray(data?.items) || !Number.isFinite(Date.parse(data.fetchedAt))) throw new Error('Invalid news feed');
      feed=data;
      updated = true;
      nextFeedRefresh=data.stale ? Date.now()+feedRetryMs : Math.max(Date.now()+60_000,Date.parse(data.fetchedAt)+feedRefreshMs);
      message = data.stale ? 'Die letzten verfügbaren Meldungen werden angezeigt.' : '';
    } catch (error) {
      if (request === current && error.name !== 'AbortError') message = 'Der Newsfeed konnte nicht geladen werden.';
    } finally {
      if (request === current) {
        request = null;
        if (!updated) nextFeedRefresh=Date.now()+feedRetryMs;
        render();
        scheduleNewsRefresh();
      }
    }
  }

  async function loadWatchlist() {
    depotRequest?.abort();
    depotRequest=null;
    missingIssuers=0;
    if (!project) {
      render();
      return;
    }
    const cutoff=Date.now()-issuerRefreshMs;
    const holdings=selectedNewsStocks().filter(({ticker})=>(issuerFeeds.get(ticker)?.at ?? 0)<cutoff);
    if (!holdings.length) {
      render();
      return;
    }
    const current=new AbortController();
    depotRequest=current;
    render();
    let unavailable=0;
    const endpoint=newsEndpoint()+'/watchlist';
    try {
      for (let index=0;index<holdings.length;index+=issuerBatchSize) {
        const batch=holdings.slice(index,index+issuerBatchSize);
        try {
          const response=await fetch(endpoint,{
            method:'POST', cache:'no-store', signal:current.signal, headers:{'Content-Type':'application/json'},
            body:JSON.stringify({language,holdings:batch.map(({stock,ticker,isin})=>({
              ticker,isin,name:stock.name,aliases:[...(Array.isArray(stock.aliases) ? stock.aliases : []),...(issuerAliases[ticker] ?? [])]
            }))})
          });
          if (depotRequest!==current) return;
          if (!response.ok) {
            unavailable+=batch.length;
            continue;
          }
          const data=await response.json();
          if (depotRequest!==current) return;
          if (!Array.isArray(data?.items)) {
            unavailable+=batch.length;
            continue;
          }
          const missing=new Set(data.unavailable ?? []);
          const at=Date.now();
          for (const stock of batch) {
            if (missing.has(stock.ticker)) {
              unavailable++;
              continue;
            }
            issuerFeeds.set(stock.ticker,{at,fetchedAt:data.fetchedAt,items:data.items.filter(item=>matchHoldings(item,[stock]).length)});
          }
          render();
        } catch (error) {
          if (depotRequest!==current||error.name==='AbortError') return;
          unavailable+=batch.length;
        }
      }
    } finally {
      if (depotRequest===current) {
        depotRequest=null;
        missingIssuers=unavailable;
        render();
      }
    }
  }

  function selectStock(ticker) {
    focusTicker=focusTicker===ticker ? '' : ticker;
    limit=pageSize;
    renderWatchlist();
    loadWatchlist();
  }

  function mountThemeControls(controls) {
    const appearance=document.documentElement;
    const buttons=[...controls.querySelectorAll('button')];
    let background=appearance.dataset.background;
    let colorOverride=null;
    let monochromeTheme='light';
    try {
      if (localStorage.getItem('treehouse-news-theme')==='dark') monochromeTheme='dark';
    } catch { /* Optional preference. */ }

    const usesColorTheme=()=>Boolean(background && !['blackforest','whitewillow'].includes(background));
    const renderTheme=()=>{
      const colorTheme=usesColorTheme();
      const theme=colorTheme ? colorOverride : monochromeTheme;
      if (theme) document.body.dataset.newsTheme=theme;
      else delete document.body.dataset.newsTheme;

      for (const button of buttons) {
        const selected=button.value===theme;
        button.hidden=!colorTheme && selected;
        if (colorTheme) button.setAttribute('aria-pressed',String(selected));
        else button.removeAttribute('aria-pressed');
      }
    };

    renderTheme();
    for (const button of buttons) {
      button.addEventListener('click',()=>{
        const next=button.value;
        const hadFocus=document.activeElement===button;
        if (usesColorTheme()) {
          colorOverride=colorOverride===next ? null : next;
        } else {
          monochromeTheme=next;
          try { localStorage.setItem('treehouse-news-theme',next); } catch { /* Optional preference. */ }
        }
        renderTheme();
        if (hadFocus && button.hidden) buttons.find(control=>!control.hidden)?.focus({preventScroll:true});
        window.TreehouseNewsContext?.repaint();
      });
    }

    new MutationObserver(()=>{
      if (background===appearance.dataset.background) return;
      background=appearance.dataset.background;
      colorOverride=null;
      renderTheme();
      window.TreehouseNewsContext?.repaint();
    }).observe(appearance,{attributes:true,attributeFilter:['data-background']});
  }

  function setSearchExpanded(expanded) {
    const toggle=nodes['search-toggle'];
    const label=expanded ? 'News-Suche schließen' : 'News-Suche öffnen';
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.setAttribute('aria-label',label);
    toggle.title=label;
  }

  function closeMobileSearch() {
    setSearchExpanded(false);
    nodes['search-toggle'].focus({preventScroll:true});
    if (!nodes.query.value) return;
    nodes.query.value='';
    limit=pageSize;
    render();
  }

  function mount(root) {
    panel=root;
    nodes=Object.fromEntries(['query','search-toggle','topics','message','articles','more','fetched','market',
      'indicators','curve','theme','watchlist','watchlist-stocks',
      'heatmap','heatmap-board','heatmap-universe','heatmap-period',
      'earnings','earnings-meta','earnings-dates'].map(key=>[key,root.querySelector('#news-'+key)]));
    try {
      if (localStorage.getItem('treehouse-news-language')==='de') language='de';
    } catch { /* Preferences still work for this session. */ }
    mountThemeControls(nodes.theme);
    window.addEventListener('popstate',followLegacyArticle);
    document.addEventListener('visibilitychange',scheduleNewsRefresh);
    window.addEventListener('pageshow',event=>{if(event.persisted) scheduleNewsRefresh();});
    window.TreehouseNewsContext?.mount(nodes.curve,nodes.indicators);
    const mobileSearch=window.matchMedia('(max-width: 720px)');
    mobileSearch.addEventListener('change',({matches})=>{
      setSearchExpanded(matches && (Boolean(nodes.query.value) || document.activeElement===nodes.query));
    });
    nodes['search-toggle'].addEventListener('click',()=>{
      if (nodes['search-toggle'].getAttribute('aria-expanded')==='true') {
        closeMobileSearch();
      } else {
        setSearchExpanded(true);
        nodes.query.focus({preventScroll:true});
      }
    });
    nodes.query.addEventListener('keydown',event=>{
      if (event.key!=='Escape' || !mobileSearch.matches) return;
      event.preventDefault();
      closeMobileSearch();
    });
    nodes.query.addEventListener('input',()=>{limit=pageSize;render();});
    nodes['heatmap-universe'].addEventListener('change',event=>{
      heatmapScope=event.target.value;
      renderHeatmap();
    });
    nodes['heatmap-period'].addEventListener('click',event=>{
      const button=event.target.closest('button');
      if (!button || button.value===heatmapRange) return;
      heatmapRange=button.value;
      for (const control of nodes['heatmap-period'].children) {
        control.setAttribute('aria-pressed',String(control===button));
      }
      renderHeatmap();
    });
    nodes.topics.addEventListener('click',event=>{
      const button=event.target.closest('button[data-topic]');
      if (!button) return;
      topic=button.dataset.topic;
      limit=pageSize;
      render();
    });
    nodes.more.addEventListener('click',()=>{
      const offset=nodes.articles.children.length;
      limit+=pageSize;
      render();
      nodes.articles.children[offset]?.querySelector('a').focus({preventScroll:true});
    });
  }

  function update(context) {
    if (!nodes) return;
    if (project && project!==context.project) reset();
    project=context.project;
    marketContext=context;
    depots=project ? context.depots : [];
    if (!watchlist().some(stock=>stock.ticker===focusTicker)) focusTicker='';
    window.TreehouseNewsContext?.update(project ? newsEndpoint() : null,context.snapshot,language);
    window.TreehouseNewsMarket?.render(nodes.market,{...marketContext,depots});
    renderWatchlist();
    render();
    renderMarket();
    followLegacyArticle();
    scheduleNewsRefresh();
  }

  function reset() {
    if (!nodes) return;
    legacyArticleRequest?.controller.abort();
    legacyArticleRequest=undefined;
    clearTimeout(refreshTimer);
    request?.abort();
    depotRequest?.abort();
    request=null;
    depotRequest=null;
    project=null;
    marketContext=null;
    message='';
    missingIssuers=0;
    depots=[];
    focusTicker='';
    topic='';
    limit=pageSize;
    feed=null;
    nextFeedRefresh=0;
    issuerFeeds.clear();
    nodes.query.value='';
    setSearchExpanded(false);
    window.TreehouseNewsMarket?.render(nodes.market,{depots:[]});
    nodes['watchlist-stocks'].replaceChildren();
    heatmapRequest?.controller.abort();
    heatmapRequest=undefined;
    heatmapScope=undefined;
    heatmapRange='1d';
    for (const control of nodes['heatmap-period'].children) control.setAttribute('aria-pressed',String(control.value==='1d'));
    indexCache.clear();
    window.TreehouseNewsMarket?.clearHeatmap(nodes['heatmap-board']);
    nodes['earnings-dates'].replaceChildren();
    nodes.heatmap.hidden=true;
    nodes.earnings.hidden=true;
    window.TreehouseNewsContext?.reset();
    renderWatchlist();
    render();
  }

  window.TreehouseNews=Object.freeze({mount,update,reset});
})();
