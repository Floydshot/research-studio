'use strict';

(() => {
  const pageSize = 20;
  const timeZone = 'Europe/Berlin';
  const timestamp = new Intl.DateTimeFormat('de-DE', {dateStyle:'short',timeStyle:'short',timeZone});
  const clock = new Intl.DateTimeFormat('de-DE', {timeStyle:'short',timeZone});
  const dayFormat = new Intl.DateTimeFormat('sv-SE', {timeZone});
  const topicFilters = [
    ['', 'Alle'], ['latest', 'Aktuell'], ['markets', 'Märkte'], ['economy', 'Wirtschaft'],
    ['technology', 'Technologie'], ['companies', 'Unternehmen'], ['politics', 'Politik'],
    ['wealth', 'Vermögen'], ['ai', 'KI'], ['forecasts', 'Prognosen']
  ];
  const topicLabels = new Map([
    ...topicFilters,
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
  const language = 'en';
  const issuerFeeds = new Map();
  const feedRefreshMs = 30 * 60 * 1000;
  const feedRetryMs = 5 * 60 * 1000;
  const issuerBatchSize = 12;
  const issuerRefreshMs = feedRefreshMs;
  let panel, refreshTimer, feed;
  let nextFeedRefresh = 0;
  let nodes, project, marketContext, request, depotRequest, message = '';
  let depots = [], depotId = '', focusTicker = '', topic = '', limit = pageSize;
  let missingIssuers = 0;
  let heatmapScope, heatmapRange = '1d', heatmapRequest;
  const openedArticles = new Map();
  let activeArticle, articleRequest, siteTitle;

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

  function newsStock(stock) {
    const ticker = String(stock.ticker ?? '').toUpperCase();
    const isin = window.TreehouseDeepResearch?.securityIsin(stock) || stock.isin || stock.eur_quote?.isin;
    const symbols = new Set([ticker, stock.eur_quote?.symbol].filter(Boolean).map(symbol=>symbol.toUpperCase()));
    if (ticker.endsWith('.DE')) symbols.add(ticker.slice(0,-3) + '.XETRA');
    if (stock.currency === 'USD' && /^[A-Z][A-Z0-9-]*$/.test(ticker)) symbols.add(ticker + '.US');
    const names = [stock.name, ...(Array.isArray(stock.aliases) ? stock.aliases : []), ...(issuerAliases[ticker] ?? [])].map(words)
      .filter(name=>name.length >= 4);
    return {stock, ticker, isin, symbols, names};
  }

  function selectedDepot() {
    return depots.find(depot=>depot.id===depotId);
  }

  function watchlist() {
    return [...new Map((selectedDepot()?.stocks ?? depots.flatMap(depot=>depot.stocks))
      .map(stock=>[stock.ticker, stock])).values()];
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

  function newsLocation(article) {
    const url = new URL(location.href);
    url.searchParams.set('view','news');
    if (article) url.searchParams.set('article',article);
    else url.searchParams.delete('article');
    url.hash='';
    return url;
  }

  function plainClick(event) {
    return !event.defaultPrevented && event.button===0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  }

  function openArticle(item, href) {
    if (openedArticles.size>=40) openedArticles.delete(openedArticles.keys().next().value);
    openedArticles.set(item.url,item);
    history.replaceState({...history.state,treehouseNewsFeed:{
      topic,depotId,focusTicker,limit,query:nodes.query.value,scroll:window.scrollY,headline:href
    }},'',location.href);
    history.pushState({treehouseNewsArticle:href},'',href);
    syncArticleLocation();
  }

  function showArticle(item, status='') {
    const title = item?.title || 'Artikel';
    const original = articleLink(item?.url);
    const summary = typeof item?.summary==='string' ? item.summary.trim() : '';
    nodes['article-title'].textContent=title;
    nodes['article-byline'].replaceChildren(...(item && Number.isFinite(Date.parse(item.publishedAt)) ? [byline({...item,matches:[]})] : []));
    nodes['article-excerpt'].textContent=summary;
    nodes['article-preview'].hidden=!summary;
    nodes['article-status'].textContent=status || (!summary && original ? 'Die Quelle hat zu dieser Meldung keinen Vorschautext mitgeliefert.' : '');
    nodes['article-status'].hidden=!nodes['article-status'].textContent;
    nodes['article-original'].hidden=!original;
    if (original) nodes['article-original'].href=original.href;
    else nodes['article-original'].removeAttribute('href');
    document.title=item ? title+' · '+siteTitle : siteTitle;
  }

  function hideArticle() {
    if (!nodes || activeArticle===undefined) return;
    articleRequest?.abort();
    articleRequest=undefined;
    activeArticle=undefined;
    nodes['article-page'].hidden=true;
    nodes.feed.hidden=false;
    document.title=siteTitle;
  }

  function restoreFeed() {
    const saved=history.state?.treehouseNewsFeed;
    if (!saved) {
      window.scrollTo({top:0,behavior:'instant'});
      nodes.query.focus({preventScroll:true});
      return;
    }
    topic=topicFilters.some(([key])=>key===saved.topic) ? saved.topic : '';
    depotId=depots.some(({id})=>id===saved.depotId) ? saved.depotId : '';
    focusTicker=watchlist().some(({ticker})=>ticker===saved.focusTicker) ? saved.focusTicker : '';
    limit=Number.isSafeInteger(saved.limit) ? Math.max(pageSize,saved.limit) : pageSize;
    nodes.query.value=typeof saved.query==='string' ? saved.query : '';
    renderWatchlist();
    renderMarket();
    loadWatchlist();
    focusHeadline(saved.headline);
    requestAnimationFrame(()=>{
      if (panel.hidden || activeArticle!==undefined) return;
      window.scrollTo({top:Math.max(0,Number(saved.scroll)||0),behavior:'instant'});
    });
  }

  async function syncArticleLocation() {
    if (project!=='floyd'||panel.hidden) return;
    const value=new URLSearchParams(location.search).get('article');
    if (value===null) {
      if (activeArticle!==undefined) {
        hideArticle();
        restoreFeed();
      }
      return;
    }
    if (activeArticle===value) return;
    articleRequest?.abort();
    articleRequest=undefined;
    activeArticle=value;
    nodes['article-back'].href=newsLocation().href;
    nodes.feed.hidden=true;
    nodes['article-page'].hidden=false;

    const url=articleLink(value);
    const cached=url && openedArticles.get(url.href);
    showArticle(cached, cached ? '' : url ? 'Artikel wird geladen …' : 'Diese Meldung ist nicht verfügbar.');
    window.scrollTo({top:0,behavior:'instant'});
    nodes['article-title'].focus({preventScroll:true});
    if (cached || !url) return;
    const current=new AbortController();
    articleRequest=current;
    try {
      const query=new URLSearchParams({url:url.href});
      const response=await fetch('/api/projects/floyd/news/article?'+query,{cache:'no-store',signal:current.signal});
      if (articleRequest!==current) return;
      if (response.status===404) {
        showArticle(null,'Diese Meldung ist nicht mehr im Newsfeed verfügbar.');
        return;
      }
      if (!response.ok) throw new Error('Article unavailable');
      const item=await response.json();
      if (articleRequest!==current) return;
      if (typeof item?.title!=='string' || !articleLink(item.url)) throw new Error('Invalid article');
      showArticle(item);
    } catch {
      if (articleRequest===current) showArticle(null,'Die Meldung konnte gerade nicht geladen werden.');
    } finally {
      if (articleRequest===current) articleRequest=undefined;
    }
  }

  function link(item) {
    const url = articleLink(item.url);
    if (!url) return node('span','news-headline',item.title);
    const headline = node('a','news-headline',item.title);
    headline.href = newsLocation(url.href).href;
    headline.addEventListener('click',event=>{
      if (!plainClick(event)) return;
      event.preventDefault();
      openArticle({...item,url:url.href},headline.href);
    });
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
    nodes.depots.hidden=project!=='floyd'||!depots.length;
    syncButtons(nodes.depots,[['','Alle Depots'],...depots.map(item=>[item.id,item.name])],'depot',depotId);
    nodes.watchlist.hidden=project!=='floyd';
    if (project==='floyd') window.TreehouseNewsMarket?.renderWatchlist(nodes['watchlist-stocks'],{
      ...marketContext,holdings:stocks,activeTicker:focusTicker,onSelect:selectStock
    });
  }

  function renderEarnings() {
    const current=selectedDepot();
    const dividendTickers=new Set(current?.dividendTickers ?? depots.flatMap(depot=>depot.dividendTickers ?? []));
    const stocks=watchlist().filter(stock=>dividendTickers.has(stock.ticker));
    nodes.earnings.hidden=project!=='floyd'||!stocks.length;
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
    const active=project==='floyd';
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
    const portfolioFilter=Boolean(depotId||focusTicker);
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
    nodes.query.disabled=!active;
    syncButtons(nodes.topics,topicFilters,'topic',topic);
    nodes.topics.hidden=!active;
    nodes.message.textContent=!active ? 'Der Newsfeed ist im Floyd-Bereich verfügbar.'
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
    selector.value=heatmapScope??depotId;
  }

  async function renderHeatmap() {
    if (project!=='floyd'||!marketContext) return;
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
        const response=await fetch('/api/projects/floyd/news/index/'+indexId,{signal:current.controller.signal});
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
    if (project!=='floyd'||!marketContext) return;
    renderHeatmap();
    renderEarnings();
  }

  function isNewsVisible() {
    return project==='floyd' && !panel.hidden && !document.hidden;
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
    if (project !== 'floyd') return;
    request?.abort();
    const current = new AbortController();
    nextFeedRefresh=Date.now()+feedRefreshMs;
    let updated = false;
    request = current;
    message = 'News werden geladen …';
    render();
    try {
      const response = await fetch('/api/projects/floyd/news?language=' + language,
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
    if (project!=='floyd') {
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
    try {
      for (let index=0;index<holdings.length;index+=issuerBatchSize) {
        const batch=holdings.slice(index,index+issuerBatchSize);
        try {
          const response=await fetch('/api/projects/floyd/news/watchlist',{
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

  function mount(root) {
    panel=root;
    nodes=Object.fromEntries(['query','topics','message','articles','more','fetched','market',
      'market-strip','curve','depots','watchlist','watchlist-stocks','heatmap','heatmap-board','heatmap-universe','heatmap-period',
      'earnings','earnings-meta','earnings-dates','feed','article-page','article-back','article-title','article-byline',
      'article-excerpt','article-preview','article-status','article-original'].map(key=>[key,root.querySelector('#news-'+key)]));
    siteTitle=document.title;
    nodes['article-back'].addEventListener('click',event=>{
      if (!plainClick(event)) return;
      event.preventDefault();
      if (history.state?.treehouseNewsArticle===location.href) history.back();
      else {
        history.replaceState(null,'',nodes['article-back'].href);
        syncArticleLocation();
      }
    });
    window.addEventListener('popstate',syncArticleLocation);
    document.addEventListener('visibilitychange',scheduleNewsRefresh);
    window.addEventListener('pageshow',event=>{if(event.persisted) scheduleNewsRefresh();});
    window.TreehouseNewsContext?.mount(nodes['market-strip'],nodes.curve);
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
    nodes.depots.addEventListener('click',event=>{
      const button=event.target.closest('button[data-depot]');
      if (!button||depotId===button.dataset.depot) return;
      depotId=button.dataset.depot;
      focusTicker='';
      limit=pageSize;
      renderWatchlist();
      renderMarket();
      loadWatchlist();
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
    project=context.project;
    marketContext=context;
    depots=project==='floyd' ? context.depots : [];
    if (depotId && !selectedDepot()) depotId='';
    if (!watchlist().some(stock=>stock.ticker===focusTicker)) focusTicker='';
    window.TreehouseNewsContext?.update(project,context.snapshot);
    window.TreehouseNewsMarket?.render(nodes.market,{...marketContext,depots});
    renderWatchlist();
    render();
    renderMarket();
    syncArticleLocation();
    scheduleNewsRefresh();
  }

  function reset() {
    if (!nodes) return;
    hideArticle();
    openedArticles.clear();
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
    depotId='';
    focusTicker='';
    topic='';
    limit=pageSize;
    feed=null;
    nextFeedRefresh=0;
    issuerFeeds.clear();
    nodes.query.value='';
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

  window.TreehouseNews=Object.freeze({mount,update,reset,hideArticle});
})();
