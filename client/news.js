'use strict';

(() => {
  const amountsPerPage = 20;
  const timeZone = 'Europe/Berlin';
  const calendar = new Intl.DateTimeFormat('en-GB', {dateStyle:'full', timeZone});
  const articleTime = new Intl.DateTimeFormat('en-GB', {dateStyle:'medium',timeStyle:'short',timeZone});
  const views = new Map();
  let nodes, project, holdings = [], request, message = '';
  let scope = 'all', topic = '', limit = amountsPerPage;

  function node(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content) element.textContent = content;
    return element;
  }

  function words(value) {
    return String(value ?? '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
  }

  function matchHoldings(item) {
    const title = ' ' + words(item.title) + ' ';
    return holdings.filter(stock => {
      if (item.tickers.includes(stock.ticker)) return true;
      if (item.title.includes('$' + stock.ticker + ' ') || item.title.endsWith('$' + stock.ticker)) return true;
      return stock.names.some(name => title.includes(' ' + name + ' '));
    }).map(stock => stock.ticker);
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
    const date = node('time',null,articleTime.format(new Date(item.publishedAt)));
    date.dateTime = item.publishedAt;
    date.title = 'Europe/Berlin';
    if (item.category) row.append(node('span','news-category',item.category));
    row.append(date,node('span',null,item.source));
    if (item.matches.length) row.append(node('span','news-holding-label',item.matches.join(', ')));
    return row;
  }

  function renderTopics(items) {
    const categories = [...new Set(items.map(item=>item.category).filter(Boolean))].sort();
    const display = ['',...categories];
    if (topic && !categories.includes(topic)) topic = '';
    const buttons = new Map([...nodes.topics.children].map(element=>[element.dataset.topic,element]));
    for (const [value,button] of buttons) if (!display.includes(value)) button.remove();
    for (const [index,value] of display.entries()) {
      const button = buttons.get(value) ?? node('button',null,value || 'All topics');
      button.type = 'button';
      button.dataset.topic = value;
      button.setAttribute('aria-pressed',String(value === topic));
      if (nodes.topics.children[index] !== button) nodes.topics.insertBefore(button,nodes.topics.children[index] ?? null);
    }
    nodes.topics.hidden = !categories.length;
  }

  function render() {
    const snapshot = views.get(nodes.language.value);
    const active = project === 'floyd';
    const items = snapshot?.items ?? [];
    const search = words(nodes.query.value);
    const matched = items.map(item=>({...item,matches:matchHoldings(item)}));
    const scoped = scope === 'holdings' ? matched.filter(item=>item.matches.length) : matched;
    renderTopics(scoped);
    const visible = scoped.filter(item=>(!topic || item.category === topic) &&
      (!search || words([item.title,item.source,item.category,...item.matches].join(' ')).includes(search)));
    const spotlight = active && !search && scope === 'all' && !topic ? visible[0] : null;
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
    nodes.fetched.hidden = !snapshot;
    if (snapshot) {
      nodes.fetched.dateTime = snapshot.fetchedAt;
      nodes.fetched.textContent = 'Retrieved ' + articleTime.format(new Date(snapshot.fetchedAt));
      nodes.fetched.title = 'Europe/Berlin';
    }
    nodes.reload.disabled = !active || Boolean(request);
    nodes.language.disabled = !active;
    nodes.query.disabled = !active || !snapshot;
    for (const button of nodes.scope.children) {
      button.disabled = !active || !snapshot;
      button.setAttribute('aria-pressed',String(button.dataset.scope === scope));
    }
    nodes.message.textContent = !active ? 'The Eulerpool feed is available in the Floyd workspace.'
      : message || (!visible.length && snapshot
        ? scope === 'holdings' && !scoped.length ? 'No headlines in this feed mention your holdings.'
          : search || topic ? 'No headlines match these filters.' : 'No headlines returned for this language.'
        : '');
  }

  async function load() {
    if (project !== 'floyd') return;
    request?.abort();
    const current = new AbortController();
    const language = nodes.language.value;
    request = current;
    message = 'Loading news…';
    render();
    try {
      const response = await fetch('/api/projects/floyd/news?language=' + language,
        {cache:'no-store',signal:current.signal});
      if (request !== current) return;
      if (!response.ok) {
        message = response.status === 401 ? 'Sign in again to load the feed.'
          : response.status === 429 ? 'The feed is busy. Try again shortly.'
            : 'Eulerpool news is unavailable. Try refreshing the feed.';
        return;
      }
      const data = await response.json();
      if (request !== current) return;
      if (!Array.isArray(data?.items) || !Number.isFinite(Date.parse(data.fetchedAt))) throw new Error('Invalid news feed');
      views.set(language,data);
      message = '';
    } catch (error) {
      if (request === current && error.name !== 'AbortError') message = 'Could not load the feed.';
    } finally {
      if (request === current) {
        request = null;
        render();
      }
    }
  }

  function mount(root) {
    nodes = Object.fromEntries(['today','lead','language','reload','scope','query','topics','message','articles','more','fetched','market','market-jump']
      .map(key=>[key,root.querySelector('#news-'+key)]));
    window.TreehouseNewsContext?.mount(root.querySelector('#news-context'));
    nodes['market-jump'].addEventListener('click',()=>root.querySelector('#news-context-title').focus());
    nodes.query.addEventListener('input',()=>{limit=amountsPerPage;render();});
    nodes.scope.addEventListener('click',event=>{
      const button = event.target.closest('button[data-scope]');
      if (!button) return;
      scope=button.dataset.scope;
      topic='';
      limit=amountsPerPage;
      render();
    });
    nodes.topics.addEventListener('click',event=>{
      const button=event.target.closest('button[data-topic]');
      if (!button) return;
      topic=button.dataset.topic;
      limit=amountsPerPage;
      render();
    });
    nodes.more.addEventListener('click',()=>{
      const offset=nodes.articles.children.length;
      limit+=amountsPerPage;
      render();
      nodes.articles.children[offset]?.querySelector('a').focus({preventScroll:true});
    });
    nodes.reload.addEventListener('click',load);
    nodes.language.addEventListener('change',()=>{
      topic='';
      limit=amountsPerPage;
      message='';
      if (!views.has(nodes.language.value)) load();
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
    holdings=context.holdings.map(stock=>({
      ticker:stock.ticker,
      names:[stock.name,...(Array.isArray(stock.aliases) ? stock.aliases : [])].map(words).filter(name=>name.length>=4)
    }));
    const now=new Date();
    nodes.today.textContent=calendar.format(now);
    nodes.today.dateTime=new Intl.DateTimeFormat('sv-SE',{timeZone}).format(now);
    window.TreehouseNewsMarket?.render(nodes.market,context);
    window.TreehouseNewsContext?.update(project);
    nodes['market-jump'].hidden=project!=='floyd';
    render();
    if (changedProject && project === 'floyd') load();
  }

  function reset() {
    if (!nodes) return;
    request?.abort();
    request=null;
    project=null;
    message='';
    holdings=[];
    scope='all';
    topic='';
    limit=amountsPerPage;
    views.clear();
    nodes.query.value='';
    nodes.language.value='de';
    nodes.market.replaceChildren();
    window.TreehouseNewsContext?.reset();
    render();
  }

  window.TreehouseNews=Object.freeze({mount,update,reset});
})();
