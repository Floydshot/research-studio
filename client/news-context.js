'use strict';

(() => {
  const product = [
    ['sp500','S&P 500'], ['nasdaq','Nasdaq'], ['vix','VIX'], ['tnx_10y','US 10Y'],
    ['eurusd','EUR/USD'], ['GOLD','Gold'], ['BRENT','Brent'], ['BTC','Bitcoin']
  ];
  const number = new Intl.NumberFormat('de-DE',{maximumFractionDigits:2});
  const fx = new Intl.NumberFormat('de-DE',{minimumFractionDigits:4,maximumFractionDigits:4});
  const date = new Intl.DateTimeFormat('de-DE',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const api = '/api/projects/floyd/news/context/';
  const pending = new Map(), quotes = new Map();
  let strip, curve, project, snapshot, curveData, curveNote = '', stripNote = '', attempted = false;
  let chart;

  function node(tag,className,content) {
    const element = document.createElement(tag);
    if (className) element.className=className;
    if (content !== undefined && content !== null) element.textContent=content;
    return element;
  }

  function external(name,url) {
    const link=node('a',null,name);
    link.href=url;
    link.target='_blank';
    link.rel='noopener noreferrer';
    return link;
  }

  function displayDate(value) {
    return Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '';
  }

  function changeFor(quote) {
    if (!Number.isFinite(quote?.previous) || !Number.isFinite(quote.value) || quote.previous === 0) return null;
    return (quote.unit === 'percent' ? (quote.value-quote.previous)*100 : (quote.value/quote.previous-1)*100);
  }

  function ecbQuote() {
    const row=snapshot?.fx_rates;
    const value=row?.rates?.USD;
    if (row?.base==='EUR' && Number.isFinite(value) && value>0) return {
      value, date:row.as_of, source:'EZB', sourceUrl:'https://www.ecb.europa.eu/stats/eurofxref/'
    };
  }

  function renderStrip() {
    strip.hidden=project!=='floyd';
    if (strip.hidden) return;
    const missing=product.filter(([symbol])=>symbol!=='eurusd' && symbol!=='tnx_10y' && !quotes.has(symbol));
    const list=node('dl','news-market-tiles');
    for (const [symbol,label] of product) {
      const row=node('div','news-market-tile');
      const quote=quotes.get(symbol) ?? (symbol==='eurusd' ? ecbQuote() : null);
      const heading=node('dt',null,label);
      if (quote?.sourceUrl) heading.replaceChildren(external(label,quote.sourceUrl));
      const value=Number.isFinite(quote?.value)
        ? (symbol==='eurusd' ? fx : number).format(quote.value) + (quote.unit==='percent' ? ' %' : '') : '–';
      const figures=node('dd');
      const current=node('strong',null,value);
      if (quote) current.title=[quote.currency,quote.source,displayDate(quote.date)].filter(Boolean).join(' · ');
      const change=changeFor(quote);
      const sourceDate=node('small','news-market-date',displayDate(quote?.date));
      figures.append(current);
      if (change!==null) {
        const direction=change>0 ? 'is-positive' : change<0 ? 'is-negative' : '';
        const shown=(change>0 ? '+' : '') + number.format(change) + (quote.unit==='percent' ? ' bp' : ' %');
        figures.append(node('span',direction,shown));
      }
      row.append(heading,figures,sourceDate);
      list.append(row);
    }
    const actions=node('div','news-strip-actions');
    const status=node('span','news-message',stripNote);
    status.setAttribute('role','status');
    actions.append(status);
    if (missing.length && !attempted) {
      const button=node('button','dashboard-filter-action','Eulerpool-Kurse laden');
      button.type='button';
      button.disabled=pending.has('market-strip');
      button.addEventListener('click',()=>load('market-strip'));
      actions.append(button);
    }
    strip.replaceChildren(list,actions);
  }

  function maturity({tenor}) {
    return typeof tenor==='string' ? Number(tenor.slice(0,-1))*({y:12,m:1}[tenor.at(-1)?.toLowerCase()]) : NaN;
  }

  function renderCurve() {
    chart?.destroy();
    chart=null;
    curve.hidden=project!=='floyd';
    if (curve.hidden) return;
    const header=node('header','news-widget-header');
    const title=node('h3',null,'US-Zinskurve');
    title.id='news-curve-title';
    header.append(title);
    curve.replaceChildren(header);
    const valid=(curveData?.items ?? []).filter(row=>Number.isFinite(row.yield) && Number.isFinite(maturity(row)));
    const latest=valid.map(item=>item.date).sort().at(-1);
    const points=valid.filter(item=>item.date===latest).sort((a,b)=>maturity(a)-maturity(b));
    if (points.length<2) {
      const message=curveNote || (pending.has('yield-curve') ? 'Zinskurve wird geladen …' : 'US-Zinskurve ist gerade nicht verfügbar.');
      const status=node('p','news-message',message);
      status.setAttribute('role','status');
      curve.append(status);
      if (!pending.has('yield-curve')) {
        const retry=node('button','dashboard-filter-action','Erneut laden');
        retry.type='button';
        retry.addEventListener('click',()=>load('yield-curve'));
        curve.append(retry);
      }
      return;
    }

    const asOf=node('small',null,displayDate(latest) + ' · ');
    if (curveData.sourceUrl) asOf.append(external(curveData.source ?? 'Quelle',curveData.sourceUrl));
    header.append(asOf);
    if (window.Chart) {
      const wrap=node('div','news-curve-chart');
      const canvas=node('canvas');
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label','Rendite von US-Staatsanleihen nach Laufzeit in Prozent');
      wrap.append(canvas);
      curve.append(wrap);
      const style=getComputedStyle(curve);
      const text=style.getPropertyValue('--muted').trim();
      const accent=style.getPropertyValue('--news-accent').trim();
      const rule=style.getPropertyValue('--line-soft').trim();
      chart=new window.Chart(canvas,{type:'line',data:{
        labels:points.map(item=>item.tenor.toUpperCase()),
        datasets:[{data:points.map(item=>item.yield),borderColor:accent,backgroundColor:accent,borderWidth:2,pointRadius:2,pointHoverRadius:5}]
      },options:{maintainAspectRatio:false,animation:false,plugins:{legend:{display:false},
        tooltip:{callbacks:{label:({parsed})=>number.format(parsed.y)+' %'}}},
        scales:{x:{ticks:{color:text,maxTicksLimit:6},grid:{display:false}},
          y:{ticks:{color:text,maxTicksLimit:5,callback:value=>number.format(value)+' %'},grid:{color:rule}}}}});
    }
    const details=node('details','news-curve-details');
    details.open=!window.Chart;
    details.append(node('summary',null,'Renditen nach Laufzeit'));
    const table=node('dl','news-curve-values');
    for (const {tenor,yield:value} of points) {
      const row=node('div');
      row.append(node('dt',null,tenor.toUpperCase()),node('dd',null,number.format(value)+' %'));
      table.append(row);
    }
    details.append(table);
    curve.append(details);
  }

  async function load(section) {
    if (project!=='floyd' || pending.has(section)) return;
    const controller=new AbortController();
    const isCurve=section==='yield-curve';
    const isPublic=section==='market-public';
    pending.set(section,controller);
    if (isCurve) {
      curveNote='';
      renderCurve();
    } else if (!isPublic) {
      stripNote='Marktkurse werden geladen …';
      renderStrip();
    }
    try {
      const response=await fetch(api+section,{method:'POST',cache:'no-store',signal:controller.signal});
      if (pending.get(section)!==controller) return;
      if (!response.ok) {
        if (isCurve) curveNote='US-Zinskurve konnte nicht geladen werden.';
        else if (!isPublic) stripNote=response.status===429 ? 'Das Eulerpool-Abruflimit für heute ist erreicht.' : 'Eulerpool-Marktkurse sind gerade nicht verfügbar.';
        return;
      }
      const data=await response.json();
      if (pending.get(section)!==controller) return;
      if (!Array.isArray(data?.items)) throw new Error('Invalid market data');
      if (isCurve) {
        curveData=data;
        if (data.benchmark) quotes.set('tnx_10y',data.benchmark);
      } else {
        for (const item of data.items) {
          if (Number.isFinite(item.value) && (!isPublic || !quotes.has(item.symbol))) {
            quotes.set(item.symbol,{source:data.source,sourceUrl:data.sourceUrl,...item});
          }
        }
        if (!isPublic) stripNote=data.unavailable?.length ? 'Einige Marktkurse sind aktuell nicht verfügbar.' : '';
      }
    } catch (error) {
      if (pending.get(section)===controller && error.name!=='AbortError') {
        if (isCurve) curveNote='US-Zinskurve konnte nicht geladen werden.';
        else if (!isPublic) stripNote='Marktkurse konnten nicht geladen werden.';
      }
    } finally {
      if (pending.get(section)===controller) {
        pending.delete(section);
        if (!isCurve && !isPublic) attempted=true;
        renderStrip();
        if (isCurve) renderCurve();
      }
    }
  }

  function mount(stripNode,curveNode) {
    strip=stripNode;
    curve=curveNode;
  }

  function update(currentProject,data) {
    if (!strip) return;
    const changed=currentProject!==project;
    project=currentProject;
    snapshot=data;
    renderStrip();
    if (changed) {
      renderCurve();
      if (project==='floyd') {
        load('yield-curve');
        load('market-public');
      }
    }
  }

  function reset() {
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    quotes.clear();
    project=null;
    snapshot=null;
    curveData=null;
    curveNote='';
    stripNote='';
    attempted=false;
    strip?.replaceChildren();
    renderStrip();
    renderCurve();
  }

  window.TreehouseNewsContext=Object.freeze({mount,update,reset});
})();
