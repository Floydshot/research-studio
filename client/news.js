'use strict';

(() => {
  const pageSize = 20;
  const timeZone = 'Europe/Berlin';
  const dateFormat = new Intl.DateTimeFormat('de-DE', {dateStyle:'full', timeZone});
  const timestamp = new Intl.DateTimeFormat('de-DE', {dateStyle:'short',timeStyle:'short',timeZone});
  const clock = new Intl.DateTimeFormat('de-DE', {timeStyle:'short',timeZone});
  const dayFormat = new Intl.DateTimeFormat('sv-SE', {timeZone});
  const topics = new Map([
    ['', 'Alle'], ['latest', 'Aktuell'], ['markets', 'Märkte'], ['economy', 'Wirtschaft'],
    ['technology', 'Technologie'], ['companies', 'Unternehmen'], ['politics', 'Politik'],
    ['wealth', 'Vermögen'], ['crypto', 'Krypto'], ['sustainability', 'Nachhaltigkeit'],
    ['forecasts', 'Prognosen'], ['healthcare', 'Pharma'], ['ai', 'KI']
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
    ['prognosen','forecasts'], ['forecast','forecasts'], ['forecasts','forecasts'],
    ['pharma','healthcare'], ['healthcare','healthcare'], ['health care','healthcare'],
    ['ki','ai'], ['ai','ai'], ['artificial intelligence','ai'], ['kunstliche intelligenz','ai']
  ]);
  const issuerAliases = {
    GOOGL:['Google'], META:['Meta Platforms'], AMD:['Advanced Micro Devices'],
    'CS.PA':['AXA'], 'MUV2.DE':['Münchener Rück'], 'D05.SI':['DBS Bank','DBS Group']
  };
  const feeds = new Map();
  const extraFeeds = new Map();
  let nodes, project, marketContext, request, extraRequest, extraError = '', message = '';
  let depots = [], depotId = '', focusTicker = '', scope = 'all', topic = '', limit = pageSize;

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
    return [item.category, ...(item.topics ?? [])].map(label=>topicAliases.get(words(label))).filter(Boolean);
  }

  function link(item) {
    const headline = node('a','news-headline',item.title);
    headline.href = item.url;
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
    const category = topics.get(topicKeys(item)[0]) ?? item.category;
    if (category) row.append(node('span','news-category',category));
    row.append(node('span',null,item.source));
    if (item.matches.length) row.append(node('span','news-holding-label',item.matches.join(', ')));
    return row;
  }

  function syncButtons(container, entries, key, selected, className) {
    const existing = new Map([...container.children].map(element=>[element.dataset[key],element]));
    for (const [index,[id,label,title]] of entries.entries()) {
      const button = existing.get(id) ?? node('button',className);
      existing.delete(id);
      button.type = 'button';
      button.dataset[key] = id;
      if (button.textContent !== label) button.textContent = label;
      if (title) button.title = title;
      button.setAttribute('aria-pressed',String(selected===id));
      if (container.children[index] !== button) container.insertBefore(button,container.children[index] ?? null);
    }
    for (const obsolete of existing.values()) obsolete.remove();
  }

  function renderWatchlist(stocks) {
    const depot = selectedDepot();
    nodes.depots.hidden = project !== 'floyd' || !depots.length;
    syncButtons(nodes.depots,[['','Alle Depots'],...depots.map(item=>[item.id,item.name])],'depot',depotId,'tab');
    nodes.watchlist.hidden = project !== 'floyd';
    nodes['watchlist-meta'].textContent = (depot?.name ?? 'Alle Depots') + ' · ' + stocks.length + ' Titel';
    const everyStock = stocks.map(({stock,ticker})=>[ticker,stock.name,ticker]);
    if (everyStock.length) everyStock.unshift(['','Alle Titel']);
    syncButtons(nodes['watchlist-stocks'],everyStock,'stock',focusTicker,'news-watchlist-stock');
    if (!stocks.length) nodes['watchlist-status'].textContent = 'Für dieses Depot sind keine Titel hinterlegt.';
    else nodes['watchlist-status'].textContent = extraError;
    const focused = stocks.find(stock=>stock.ticker===focusTicker);
    const identifier = focused?.isin || focused?.ticker;
    nodes['watchlist-load'].hidden = !stocks.length || extraFeeds.has(identifier ?? '');
    nodes['watchlist-load'].disabled = Boolean(extraRequest);
    nodes['watchlist-load'].textContent = extraRequest ? 'Meldungen werden geladen …'
      : focused ? 'Weitere Meldungen zu ' + focused.stock.name : 'Weitere Depotmeldungen laden';
    return identifier;
  }

  function render() {
    const feed = feeds.get(nodes.language.value);
    const active = project === 'floyd';
    const stocks = watchlist().map(newsStock);
    const identifier = renderWatchlist(stocks);
    const supplemental = [
      ...(extraFeeds.get('')?.items ?? []), ...(identifier ? extraFeeds.get(identifier)?.items ?? [] : [])
    ];
    const articles = new Map((feed?.items ?? []).map(item=>[item.url,item]));
    if (scope === 'holdings' || depotId || focusTicker) {
      for (const item of supplemental) articles.set(item.url,item);
    }
    const search = words(nodes.query.value);
    const matched = [...articles.values()].sort((first,second)=>second.publishedAt.localeCompare(first.publishedAt))
      .map(item=>({...item,matches:matchHoldings(item,stocks)}));
    const scoped = depotId || scope === 'holdings' ? matched.filter(item=>item.matches.length) : matched;
    const visible = scoped.filter(item=>(!focusTicker || item.matches.includes(focusTicker)) &&
      (!topic || topic === 'latest' || topicKeys(item).includes(topic)) &&
      (!search || words([item.title,item.source,item.category,...item.matches].join(' ')).includes(search)));
    const spotlight = active && !search && scope === 'all' && !depotId && !topic ? visible[0] : null;
    const list = spotlight ? visible.slice(1) : visible;
    nodes.lead.hidden = !spotlight;
    nodes.lead.replaceChildren();
    if (spotlight) {
      const heading = node('h3');
      heading.append(link(spotlight));
      nodes.lead.append(byline(spotlight),heading);
    }
    nodes.articles.replaceChildren(...list.slice(0,limit).map(item=>{
      const entry = node('li');
      const heading = node('h4');
      heading.append(link(item));
      entry.append(byline(item),heading);
      return entry;
    }));
    nodes.more.hidden = list.length <= limit;
    nodes.fetched.hidden = !feed;
    if (feed) {
      nodes.fetched.dateTime = feed.fetchedAt;
      nodes.fetched.textContent = 'Abgerufen am ' + timestamp.format(new Date(feed.fetchedAt));
    }
    nodes.reload.disabled = !active || Boolean(request);
    nodes.language.disabled = !active;
    nodes.query.disabled = !active;
    for (const button of nodes.scope.children) {
      button.disabled = !active;
      button.setAttribute('aria-pressed',String(button.dataset.scope===scope));
    }
    syncButtons(nodes.topics,[...topics],'topic',topic,'news-topic');
    nodes.topics.hidden = !active;
    nodes.message.textContent = !active ? 'Der Newsfeed ist im Floyd-Bereich verfügbar.'
      : message || (!visible.length && (feed || supplemental.length)
        ? !scoped.length && (depotId || scope === 'holdings') ? 'Keine passenden Depotmeldungen im geladenen Feed.'
          : 'Keine Meldungen für diese Auswahl.'
        : '');
  }

  function renderMarket() {
    if (project==='floyd' && marketContext) {
      window.TreehouseNewsMarket?.render(nodes.market,{...marketContext,holdings:watchlist()});
    }
  }

  async function load() {
    if (project !== 'floyd') return;
    request?.abort();
    const current = new AbortController();
    const language = nodes.language.value;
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
      feeds.set(language,data);
      message = '';
    } catch (error) {
      if (request === current && error.name !== 'AbortError') message = 'Der Newsfeed konnte nicht geladen werden.';
    } finally {
      if (request === current) {
        request = null;
        render();
      }
    }
  }

  async function loadWatchlist() {
    if (project !== 'floyd' || extraRequest) return;
    const focused = watchlist().map(newsStock).find(stock=>stock.ticker===focusTicker);
    const identifier = focused?.isin || focused?.ticker || '';
    if (extraFeeds.has(identifier)) return;
    const current = new AbortController();
    const url = '/api/projects/floyd/news/watchlist' + (identifier ? '?identifier=' + encodeURIComponent(identifier) : '');
    extraRequest = current;
    extraError = '';
    scope = 'holdings';
    render();
    try {
      const response = await fetch(url,{method:'POST',cache:'no-store',signal:current.signal});
      if (extraRequest !== current) return;
      if (!response.ok) {
        extraError = response.status === 429 ? 'Der zusätzliche Feed ist heute bereits ausgeschöpft.'
          : 'Der zusätzliche Eulerpool-Feed ist gerade nicht verfügbar.';
        return;
      }
      const data = await response.json();
      if (extraRequest !== current) return;
      if (!Array.isArray(data?.items)) throw new Error('Invalid watchlist feed');
      extraFeeds.set(identifier,data);
      if (!data.items.length) extraError = 'Eulerpool hat keine zusätzlichen Meldungen geliefert.';
    } catch (error) {
      if (extraRequest === current && error.name !== 'AbortError') extraError = 'Zusätzliche Meldungen konnten nicht geladen werden.';
    } finally {
      if (extraRequest === current) {
        extraRequest = null;
        render();
      }
    }
  }

  function mount(root) {
    nodes = Object.fromEntries(['today','lead','language','reload','scope','query','topics','message','articles','more','fetched','market',
      'market-strip','curve','depots','watchlist','watchlist-meta','watchlist-stocks','watchlist-load','watchlist-status']
      .map(key=>[key,root.querySelector('#news-'+key)]));
    window.TreehouseNewsContext?.mount(nodes['market-strip'],nodes.curve);
    nodes.query.addEventListener('input',()=>{limit=pageSize;render();});
    nodes.scope.addEventListener('click',event=>{
      const button = event.target.closest('button[data-scope]');
      if (!button) return;
      scope=button.dataset.scope;
      if (scope==='all') focusTicker='';
      limit=pageSize;
      render();
    });
    nodes.depots.addEventListener('click',event=>{
      const button = event.target.closest('button[data-depot]');
      if (!button) return;
      depotId=button.dataset.depot;
      focusTicker='';
      scope=depotId ? 'holdings' : 'all';
      limit=pageSize;
      extraError='';
      nodes.query.value='';
      render();
      renderMarket();
    });
    nodes['watchlist-stocks'].addEventListener('click',event=>{
      const button = event.target.closest('button[data-stock]');
      if (!button) return;
      focusTicker=focusTicker===button.dataset.stock ? '' : button.dataset.stock;
      scope='holdings';
      limit=pageSize;
      extraError='';
      render();
    });
    nodes['watchlist-load'].addEventListener('click',loadWatchlist);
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
    nodes.reload.addEventListener('click',load);
    nodes.language.addEventListener('change',()=>{
      limit=pageSize;
      message='';
      if (!feeds.has(nodes.language.value)) load();
      else {
        request?.abort();
        request=null;
        render();
      }
    });
  }

  function update(context) {
    if (!nodes) return;
    const changedProject=project !== context.project;
    project=context.project;
    marketContext=context;
    depots=project==='floyd' ? context.depots : [];
    if (!selectedDepot()) depotId='';
    if (!watchlist().some(stock=>stock.ticker===focusTicker)) focusTicker='';
    const now=new Date();
    nodes.today.textContent=dateFormat.format(now);
    nodes.today.dateTime=dayFormat.format(now);
    window.TreehouseNewsContext?.update(project,context.snapshot);
    render();
    renderMarket();
    if (changedProject && project==='floyd') load();
  }

  function reset() {
    if (!nodes) return;
    request?.abort();
    extraRequest?.abort();
    request=null;
    extraRequest=null;
    project=null;
    marketContext=null;
    message='';
    extraError='';
    depots=[];
    depotId='';
    focusTicker='';
    scope='all';
    topic='';
    limit=pageSize;
    feeds.clear();
    extraFeeds.clear();
    nodes.query.value='';
    nodes.language.value='de';
    nodes.market.replaceChildren();
    window.TreehouseNewsContext?.reset();
    render();
  }

  window.TreehouseNews=Object.freeze({mount,update,reset});
})();
