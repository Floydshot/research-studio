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
  const feeds = new Map(), issuerFeeds = new Map();
  const issuerBatchSize = 12;
  const issuerRefreshMs = 15 * 60 * 1000;
  let nodes, project, marketContext, request, depotRequest, message = '';
  let depots = [], depotId = '', focusTicker = '', scope = 'all', topic = '', limit = pageSize;
  let missingIssuers = 0;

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

  function renderWatchlist() {
    const stocks=watchlist();
    const depot=selectedDepot();
    nodes.depots.hidden=project!=='floyd'||!depots.length;
    syncButtons(nodes.depots,[['','Alle Depots'],...depots.map(item=>[item.id,item.name])],'depot',depotId,'tab');
    nodes.watchlist.hidden=project!=='floyd';
    nodes['watchlist-meta'].textContent=(depot?.name ?? 'Alle Depots')+' · '+stocks.length+' Titel';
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

  function relatedThemes(stocks) {
    const sectors=words(stocks.map(({stock})=>[stock.sector,stock.category,stock.cluster].join(' ')).join(' '));
    const themes=[
      [/technology|semiconductors|chip|software|tech/,/technologie|halbleiter|chip|software|cloud|artificial intelligence|kunstliche intelligenz|\bki\b/],
      [/financial|banken|banks|insurance|versicherung/,/banken|banking|versicher|insurance|ruckversicher|reinsur/],
      [/energy|energie|oil|gas/,/erdoel|erdol|oil|opec|olpreis|petroleum|brent|energie/],
      [/industrial|industrie|aerospace/,/industry|industrie|lieferketten|aerospace|luftfahrt|maschinenbau/],
      [/health|pharma|gesundheit/,/pharma|biotech|healthcare|gesundheits|medikament/],
      [/real estate|immobilien/,/real estate|reits|immobilien/]
    ];
    return themes.filter(([pattern])=>pattern.test(sectors)).map(([,pattern])=>pattern);
  }

  function reduceIssuerRepetition(items) {
    const counts=new Map();
    return items.filter(item=>{
      if (!item.matches.length) return true;
      if (item.matches.every(ticker=>(counts.get(ticker) ?? 0)>=4)) return false;
      for (const ticker of item.matches) counts.set(ticker,(counts.get(ticker) ?? 0)+1);
      return true;
    });
  }

  function articleArtwork(item) {
    const art=node('div','news-lead-art');
    art.setAttribute('aria-hidden','true');
    const fallback=()=>{
      const stock=watchlist().find(stock=>item.matches.includes(stock.ticker));
      if (stock && marketContext?.companyLogo) art.replaceChildren(marketContext.companyLogo(stock.ticker,'news-lead-logo',undefined,true));
      else art.replaceChildren(node('span','news-lead-mark'));
    };
    let imageUrl;
    try {
      const url=new URL(item.image);
      if (url.protocol==='https:' && !url.username && !url.password) imageUrl=url.href;
    } catch {}
    if (imageUrl) {
      const image=node('img','news-lead-image');
      image.alt='';
      image.referrerPolicy='no-referrer';
      image.addEventListener('error',fallback,{once:true});
      image.src=imageUrl;
      art.append(image);
    } else fallback();
    return art;
  }

  function render() {
    const language=nodes.language.value;
    const feed=feeds.get(language);
    const active=project==='floyd';
    const stocks=watchlist().map(newsStock);
    const issuerDate=stocks.map(({ticker})=>issuerFeeds.get(language+':'+ticker)?.fetchedAt)
      .filter(value=>Number.isFinite(Date.parse(value))).sort().at(-1);
    const supplemental=stocks.flatMap(({ticker})=>issuerFeeds.get(language+':'+ticker)?.items ?? []);
    const articles=new Map((feed?.items ?? []).map(item=>[item.url,item]));
    if (scope==='holdings'||depotId||focusTicker) {
      for (const item of supplemental) {
        const previous=articles.get(item.url);
        articles.set(item.url,previous ? {...previous,...item,
          tickers:[...new Set([...(previous.tickers ?? []),...(item.tickers ?? [])])],
          isins:[...new Set([...(previous.isins ?? []),...(item.isins ?? [])])]
        } : item);
      }
    }
    const search=words(nodes.query.value);
    const themes=depotId&&scope==='all' ? relatedThemes(stocks) : [];
    const matched=[...articles.values()].sort((first,second)=>second.publishedAt.localeCompare(first.publishedAt))
      .map(item=>({...item,matches:matchHoldings(item,stocks)}));
    const scoped=depotId||scope==='holdings' ? matched.filter(item=>item.matches.length ||
      themes.some(pattern=>pattern.test(words(item.title)))) : matched;
    const filtered=scoped.filter(item=>(!focusTicker||item.matches.includes(focusTicker)) &&
      (!topic||topic==='latest'||topicKeys(item).includes(topic)) &&
      (!search||words([item.title,item.source,item.category,...item.matches].join(' ')).includes(search)));
    const visible=(depotId||scope==='holdings')&&!focusTicker ? reduceIssuerRepetition(filtered) : filtered;
    const spotlight=active&&!search ? visible[0] : null;
    const list=spotlight ? visible.slice(1) : visible;
    nodes.lead.hidden=!spotlight;
    nodes.lead.replaceChildren();
    if (spotlight) {
      const editorial=node('div','news-lead-copy');
      const heading=node('h3');
      heading.append(link(spotlight));
      editorial.append(byline(spotlight),heading);
      if (spotlight.summary) editorial.append(node('p','news-lead-summary',spotlight.summary));
      nodes.lead.append(editorial,articleArtwork(spotlight));
    }
    nodes.articles.replaceChildren(...list.slice(0,limit).map(item=>{
      const entry=node('li');
      const heading=node('h4');
      heading.append(link(item));
      entry.append(byline(item),heading);
      return entry;
    }));
    nodes.more.hidden=list.length<=limit;
    const fetchedAt=(depotId||scope==='holdings') ? issuerDate ?? feed?.fetchedAt : feed?.fetchedAt;
    nodes.fetched.hidden=!fetchedAt;
    if (fetchedAt) {
      nodes.fetched.dateTime=fetchedAt;
      nodes.fetched.textContent='Datenstand '+timestamp.format(new Date(fetchedAt));
    }
    nodes.reload.disabled=!active||Boolean(request||depotRequest);
    nodes.language.disabled=!active;
    nodes.query.disabled=!active;
    for (const button of nodes.scope.children) {
      button.disabled=!active;
      button.setAttribute('aria-pressed',String(button.dataset.scope===scope));
    }
    syncButtons(nodes.topics,[...topics],'topic',topic,'news-topic');
    nodes.topics.hidden=!active;
    nodes.message.textContent=!active ? 'Der Newsfeed ist im Floyd-Bereich verfügbar.'
      : depotRequest ? 'Depotmeldungen werden geladen …'
      : missingIssuers ? 'Für '+missingIssuers+' Titel antwortet die Nachrichtenquelle gerade nicht.'
      : message || (!visible.length && (feed||supplemental.length)
        ? !scoped.length && (depotId||scope==='holdings') ? 'Keine passenden Depotmeldungen im geladenen Zeitraum.'
          : 'Keine Meldungen für diese Auswahl.'
        : '');
  }

  function renderMarket() {
    if (project!=='floyd'||!marketContext) return;
    const holdings=watchlist();
    const selected=selectedDepot();
    const bases=selected ? [selected] : depots;
    const positionValue=stock=>{
      const units=bases.reduce((sum,depot)=>sum+(Number(depot.shares?.[stock.ticker])||0),0);
      return units*(marketContext.quoteEUR?.(stock)?.value ?? 0);
    };
    nodes.heatmap.hidden=!holdings.length;
    window.TreehouseNewsMarket?.render(nodes.market,{...marketContext,holdings});
    window.TreehouseNewsMarket?.renderHeatmap(nodes['heatmap-board'],{...marketContext,holdings,positionValue});
    renderEarnings();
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

  async function loadWatchlist(force=false) {
    depotRequest?.abort();
    depotRequest=null;
    missingIssuers=0;
    if (project!=='floyd'||(!depotId&&scope!=='holdings')) {
      render();
      return;
    }
    const language=nodes.language.value;
    const cutoff=Date.now()-issuerRefreshMs;
    const holdings=watchlist().map(newsStock).filter(({ticker})=>force || (issuerFeeds.get(language+':'+ticker)?.at ?? 0)<cutoff);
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
            issuerFeeds.set(language+':'+stock.ticker,{at,fetchedAt:data.fetchedAt,items:data.items.filter(item=>matchHoldings(item,[stock]).length)});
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
    scope='holdings';
    limit=pageSize;
    renderWatchlist();
    render();
    if (!depotRequest) loadWatchlist();
  }

  function mount(root) {
    nodes=Object.fromEntries(['today','lead','language','reload','scope','query','topics','message','articles','more','fetched','market',
      'market-strip','curve','depots','watchlist','watchlist-meta','watchlist-stocks','heatmap','heatmap-board',
      'earnings','earnings-meta','earnings-dates'].map(key=>[key,root.querySelector('#news-'+key)]));
    window.TreehouseNewsContext?.mount(nodes['market-strip'],nodes.curve);
    nodes.query.addEventListener('input',()=>{limit=pageSize;render();});
    nodes.scope.addEventListener('click',event=>{
      const button=event.target.closest('button[data-scope]');
      if (!button||scope===button.dataset.scope) return;
      scope=button.dataset.scope;
      if (scope==='all') focusTicker='';
      limit=pageSize;
      renderWatchlist();
      render();
      if (!depotRequest||(!depotId&&scope==='all')) loadWatchlist();
    });
    nodes.depots.addEventListener('click',event=>{
      const button=event.target.closest('button[data-depot]');
      if (!button||depotId===button.dataset.depot) return;
      depotId=button.dataset.depot;
      focusTicker='';
      scope=depotId ? 'holdings' : 'all';
      topic='';
      limit=pageSize;
      nodes.query.value='';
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
    nodes.reload.addEventListener('click',()=>{load();loadWatchlist(true);});
    nodes.language.addEventListener('change',()=>{
      limit=pageSize;
      message='';
      if (!feeds.has(nodes.language.value)) load();
      else {
        request?.abort();
        request=null;
      }
      loadWatchlist();
    });
  }

  function update(context) {
    if (!nodes) return;
    const changedProject=project!==context.project;
    project=context.project;
    marketContext=context;
    depots=project==='floyd' ? context.depots : [];
    if (!selectedDepot()) depotId='';
    if (!watchlist().some(stock=>stock.ticker===focusTicker)) focusTicker='';
    const now=new Date();
    nodes.today.textContent=dateFormat.format(now);
    nodes.today.dateTime=dayFormat.format(now);
    window.TreehouseNewsContext?.update(project,context.snapshot);
    renderWatchlist();
    render();
    renderMarket();
    if (changedProject&&project==='floyd') load();
  }

  function reset() {
    if (!nodes) return;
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
    scope='all';
    topic='';
    limit=pageSize;
    feeds.clear();
    issuerFeeds.clear();
    nodes.query.value='';
    nodes.language.value='de';
    nodes.market.replaceChildren();
    nodes['watchlist-stocks'].replaceChildren();
    nodes['heatmap-board'].replaceChildren();
    nodes['earnings-dates'].replaceChildren();
    nodes.heatmap.hidden=true;
    nodes.earnings.hidden=true;
    window.TreehouseNewsContext?.reset();
    renderWatchlist();
    render();
  }

  window.TreehouseNews=Object.freeze({mount,update,reset});
})();
