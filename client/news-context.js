'use strict';

(() => {
  const sections = [
    {key:'indicators', title:'Indices and market indicators', link:'https://eulerpool.com/financial-data-api/market-indicators'},
    {key:'commodities', title:'Commodities', link:'https://eulerpool.com/developers/api/commodity/prices/all'},
    {key:'economic', title:'Economic calendar', link:'https://eulerpool.com/macro/calendar', filters:['Upcoming','Reported']},
    {key:'earnings', title:'Earnings calendar', link:'https://eulerpool.com/developers/api/analytics/earnings/calendar', filters:['This week','Next week']},
    {key:'yield-curve', title:'US Treasury yield curve', link:'https://eulerpool.com/bonds/US10Y/curve'},
    {key:'rates', title:'Rate expectations', link:'https://eulerpool.com/developers/api/macro/rate/probabilities'},
    {key:'deals', title:'Pending M&A', link:'https://eulerpool.com/developers/api/deals/merger/terms'},
    {key:'insiders', title:'US insider filings', link:'https://eulerpool.com/tools/insider-trading'}
  ];
  const timeZone = 'Europe/Berlin';
  const day = new Intl.DateTimeFormat('sv-SE',{timeZone});
  const date = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone});
  const clock = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone});
  const decimal = new Intl.NumberFormat('en-GB',{maximumFractionDigits:2});
  const compact = new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:2});
  let root, cards = [];

  function node(tag,className,text) {
    const element = document.createElement(tag);
    if (className) element.className=className;
    if (text) element.textContent=text;
    return element;
  }

  function formatDate(value) {
    const instant = Date.parse(value);
    return Number.isFinite(instant) ? date.format(instant) : '';
  }

  function num(value,suffix='') {
    return Number.isFinite(value) ? decimal.format(value) + suffix : '';
  }

  function external(name,url) {
    const link=node('a',null,name);
    link.href=url;
    link.target='_blank';
    link.rel='noopener noreferrer';
    return link;
  }

  function reading(item) {
    if (!Number.isFinite(item?.value)) return '';
    const value=item.value*(item.multiplier || 1);
    return [compact.format(value),item.currency?.toUpperCase()].filter(Boolean).join(' ');
  }

  function weekBounds(next) {
    const now=new Date(day.format(Date.now())+'T00:00:00Z');
    const weekday=(now.getUTCDay()+6)%7;
    now.setUTCDate(now.getUTCDate()-weekday+(next ? 7 : 0));
    const first=now.toISOString().slice(0,10);
    now.setUTCDate(now.getUTCDate()+6);
    return [first,now.toISOString().slice(0,10)];
  }

  function displayRows(card,items) {
    switch(card.key) {
      case 'indicators': return items.map(row=>{
        const change=Number.isFinite(row.previous) && row.previous>0
          ? row.unit==='percent' ? (row.value-row.previous)*100 : (row.value/row.previous-1)*100
          : null;
        const sign=change>0 ? '+' : '';
        return {label:row.name,meta:formatDate(row.date),value:num(row.value,row.unit==='percent' ? '%' : ''),
          detail:change==null ? '' : sign+num(change,row.unit==='percent' ? ' bp' : '%')};
      });
      case 'commodities': return items.map(row=>({label:row.symbol,meta:formatDate(row.date),value:num(row.price),detail:row.unit || row.currency}));
      case 'economic': return items.filter(item=>card.filter ? item.actual!=null
        : item.actual==null && (item.fullDay ? item.scheduledAt.slice(0,10) >= day.format(Date.now()) : Date.parse(item.scheduledAt) >= Date.now()))
        .sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)*(card.filter ? -1 : 1))
        .map(row=>({
          label:row.name, meta:[row.countryCode?.toUpperCase(),formatDate(row.scheduledAt),
            row.fullDay ? 'All day' : Number.isFinite(Date.parse(row.scheduledAt)) ? clock.format(new Date(row.scheduledAt)) : ''].filter(Boolean).join(' · '),
          value:reading(row.actual) || reading(row.consensus) || reading(row.forecast) || reading(row.previous),
          detail:row.actual ? 'Actual' : row.consensus ? 'Consensus' : row.forecast ? 'Forecast' : row.previous ? 'Previous' : ''
        }));
      case 'earnings': {
        const [first,last]=weekBounds(card.filter);
        return items.filter(row=>row.reportDate>=first && row.reportDate<=last).sort((a,b)=>a.reportDate.localeCompare(b.reportDate)).map(row=>({
          label:row.companyName || row.ticker, meta:[row.ticker,formatDate(row.reportDate),row.timeOfDay].filter(Boolean).join(' · '),
          value:num(row.epsActual ?? row.epsEstimate), detail:row.epsActual!=null ? 'Reported EPS' : row.epsEstimate!=null ? 'Expected EPS' : ''
        }));
      }
      case 'yield-curve': return curvePoints(items).map(row=>({label:row.tenor,meta:formatDate(row.date),value:num(row.yield,'%')}));
      case 'rates': return items.map(row=>({
        label:row.bank,meta:['Next meeting',formatDate(row.meetingDate)].join(' '),
        value:num(row.expectedChangeBp,' bp') || num(row.policyRate,'%'),
        detail:[[row.probabilityCut,'cut'],[row.probabilityHold,'hold'],[row.probabilityHike,'hike']]
          .filter(([value])=>Number.isFinite(value)).map(([value,label])=>num(value,'%')+' '+label).join(' · ')
      }));
      case 'deals': return items.map(row=>({
        label:row.target,meta:[row.acquirer,row.expectedClosing ? 'Expected '+(formatDate(row.expectedClosing) || row.expectedClosing) : formatDate(row.announced)]
          .filter(Boolean).join(' · '),value:num(row.spreadPct,'%'),detail:row.spreadPct==null ? '' : 'Spread',url:row.url
      }));
      case 'insiders': return items.map(row=>({
        label:row.company || row.ticker,meta:[row.owner,row.relationship].filter(Boolean).join(' · '),
        value:formatDate(row.filingDate),detail:row.form
      }));
      default: return [];
    }
  }

  function curvePoints(items) {
    const maturity = ({tenor}) => Number.parseInt(tenor,10)*({y:12,m:1}[tenor.at(-1).toLowerCase()]);
    const points=items.filter(item=>Number.isFinite(maturity(item)));
    const latest=points.map(item=>item.date).sort().at(-1);
    return points.filter(item=>item.date===latest).sort((a,b)=>maturity(a)-maturity(b));
  }

  function plot(card,items) {
    if (card.key !== 'yield-curve' || !window.Chart) return;
    const points=curvePoints(items);
    if (points.length<2) return;
    const wrap=node('div','news-tool-chart');
    const canvas=node('canvas');
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label','US Treasury yield curve in percent');
    wrap.append(canvas);
    card.results.append(wrap);
    const style=getComputedStyle(root);
    card.chart=new window.Chart(canvas,{type:'line',data:{
      labels:points.map(item=>item.tenor),
      datasets:[{data:points.map(item=>item.yield),borderColor:style.getPropertyValue('--accent-copy-blue').trim(),borderWidth:2,pointRadius:2}]
    },options:{maintainAspectRatio:false,animation:false,plugins:{legend:{display:false}},
      scales:{x:{ticks:{color:style.getPropertyValue('--muted').trim()},grid:{display:false}},
        y:{ticks:{color:style.getPropertyValue('--muted').trim(),callback:value=>value+'%'},grid:{display:false}}}}});
  }

  function render(card) {
    card.chart?.destroy();
    card.chart=null;
    card.results.replaceChildren();
    if (!card.data) return;
    const rows=displayRows(card,card.data.items);
    if (!rows.length) {
      card.results.append(node('p','news-market-label','No matching entries in the retrieved window.'));
      return;
    }
    plot(card,card.data.items);
    const list=node('ul','news-market-list');
    for (const row of rows.slice(0,14)) {
      const li=node('li','news-market-row');
      const identity=node('span');
      if (row.url && /^https:\/\//.test(row.url)) identity.append(external(row.label,row.url));
      else identity.textContent=row.label;
      if (row.meta) identity.append(node('small',null,row.meta));
      const value=node('span',null,row.value);
      if (row.detail) value.append(node('small',null,row.detail));
      li.append(identity,value);
      list.append(li);
    }
    card.results.append(list);
  }

  async function load(card) {
    if (root.hidden || card.request) return;
    const controller=new AbortController();
    card.request=controller;
    card.button.disabled=true;
    card.status.textContent='Loading…';
    try {
      const response=await fetch('/api/projects/floyd/news/context/'+card.key,
        {method:'POST',cache:'no-store',signal:controller.signal});
      if (card.request!==controller) return;
      if (!response.ok) {
        card.status.textContent=response.status===429 ? 'Daily request used for this panel.'
          : response.status===401 ? 'Sign in again to load these data.'
            : 'Eulerpool could not provide these data.';
        return;
      }
      const data=await response.json();
      if (card.request!==controller) return;
      if (data.section!==card.key || !Array.isArray(data.items)) throw new Error('Invalid market data');
      card.data=data;
      card.status.textContent='Retrieved '+formatDate(data.fetchedAt);
      card.tools.hidden=!card.filters;
      render(card);
    } catch (error) {
      if (card.request===controller && error.name!=='AbortError') card.status.textContent='Could not load these data.';
    } finally {
      if (card.request===controller) {
        card.request=null;
        card.button.disabled=false;
        card.button.hidden=Boolean(card.data);
      }
    }
  }

  function mount(section) {
    root=section;
    cards=sections.map(definition=>{
      const container=node('section','news-widget');
      container.dataset.section=definition.key;
      const header=node('header','news-widget-header');
      header.append(node('h4',null,definition.title),external('Eulerpool ↗',definition.link));
      const body=node('div','news-tool-body');
      const button=node('button','dashboard-filter-action','Load data');
      button.type='button';
      button.setAttribute('aria-label','Load '+definition.title.toLowerCase());
      const tools=node('div','dashboard-toggle-group');
      tools.setAttribute('role','group');
      tools.setAttribute('aria-label',definition.title+' period');
      tools.hidden=true;
      const status=node('p');
      status.setAttribute('role','status');
      const results=node('div','news-tool-results');
      const card={...definition,container,button,tools,status,results,filter:0};
      for (const [index,label] of (definition.filters ?? []).entries()) {
        const filter=node('button',null,label);
        filter.type='button';
        filter.setAttribute('aria-pressed',String(index===0));
        filter.addEventListener('click',()=>{
          card.filter=index;
          [...tools.children].forEach((item,position)=>item.setAttribute('aria-pressed',String(position===index)));
          render(card);
        });
        tools.append(filter);
      }
      button.addEventListener('click',()=>load(card));
      body.append(button,tools,status,results);
      container.append(header,body);
      return card;
    });
    root.querySelector('#news-context-grid').replaceChildren(...cards.map(card=>card.container));
  }

  function update(project) {
    root.hidden=project!=='floyd';
  }

  function reset() {
    for (const card of cards) {
      card.request?.abort();
      card.request=null;
      card.data=null;
      card.filter=0;
      [...card.tools.children].forEach((item,index)=>item.setAttribute('aria-pressed',String(index===0)));
      card.button.hidden=false;
      card.button.disabled=false;
      card.tools.hidden=true;
      card.status.textContent='';
      render(card);
    }
  }

  window.TreehouseNewsContext=Object.freeze({mount,update,reset});
})();
