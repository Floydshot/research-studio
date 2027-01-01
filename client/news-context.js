'use strict';

(() => {
  const indicators = new Map([
    ['vix','VIX'], ['fear_greed','Fear & Greed'], ['sp500','S&P 500'],
    ['nasdaq','Nasdaq'], ['dax','DAX'], ['eurusd','EUR/USD']
  ]);
  const fearGreedSources = new Set([
    'https://edition.cnn.com/markets/fear-and-greed','https://www.cnn.com/markets/fear-and-greed'
  ]);
  const labels = {
    en:{curve:'US Yield Curve',curveLoading:'Loading yields…',curveError:'The US yield curve is unavailable.',
      yields:'US Treasury yields by maturity (%)',details:'Yields by maturity',retry:'Try again',source:'Source',
      marketLoading:'Loading market values…',marketPartial:'Some market values are unavailable.',
      marketError:'Market values could not be loaded.'},
    de:{curve:'US-Zinskurve',curveLoading:'Zinskurve wird geladen …',curveError:'US-Zinskurve ist gerade nicht verfügbar.',
      yields:'Rendite von US-Staatsanleihen nach Laufzeit in Prozent',details:'Renditen nach Laufzeit',retry:'Erneut laden',
      source:'Quelle',marketLoading:'Marktkurse werden geladen …',marketPartial:'Einige Marktkurse sind nicht verfügbar.',
      marketError:'Marktkurse konnten nicht geladen werden.'}
  };
  const pending = new Map(), quotes = new Map();
  let strip, curve, tile, api, snapshot, curveData, curveNote = '', stripNote = '';
  let language='en', words=labels.en, formats=formatters(language);
  let chart;

  function formatters(lang) {
    const locale=lang==='de' ? 'de-DE' : 'en-US';
    return {
      percent:new Intl.NumberFormat(locale,{
        style:'percent',signDisplay:'exceptZero',minimumFractionDigits:2,maximumFractionDigits:2
      }),
      number:new Intl.NumberFormat(locale,{maximumFractionDigits:2}),
      fx:new Intl.NumberFormat(locale,{minimumFractionDigits:4,maximumFractionDigits:4}),
      date:new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
    };
  }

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
    return Number.isFinite(Date.parse(value)) ? formats.date.format(new Date(value)) : '';
  }

  function changeFor(quote) {
    if (!Number.isFinite(quote?.previous) || !Number.isFinite(quote.value) || quote.previous<=0) return null;
    const change=(quote.value-quote.previous)/quote.previous;
    return Number.isFinite(change) ? change : null;
  }

  function fearGreedQuote() {
    const reading=snapshot?.fear_and_greed;
    const asOf=Date.parse(reading?.as_of);
    if (reading?.version!==1 || reading.provider!=='CNN' || !fearGreedSources.has(reading.source_url) ||
      !['live','previous'].includes(reading.source_status) || !Number.isFinite(reading.score) ||
      reading.score<0 || reading.score>100 || !Number.isFinite(asOf) || asOf>Date.now()+5*60*1000) return null;
    return {value:Math.round(reading.score),date:reading.as_of,source:reading.provider,sourceUrl:reading.source_url};
  }

  function ecbQuote() {
    const reading=snapshot?.fx_rates;
    const value=reading?.rates?.USD;
    if (reading?.base!=='EUR' || !Number.isFinite(value) || value<=0 || !Number.isFinite(Date.parse(reading.as_of))) return null;
    return {value,date:reading.as_of,source:'ECB',sourceUrl:'https://www.ecb.europa.eu/stats/eurofxref/'};
  }

  function indicatorQuote(symbol) {
    if (symbol==='fear_greed') return fearGreedQuote();
    return quotes.get(symbol) ?? (symbol==='eurusd' ? ecbQuote() : null);
  }

  function quoteHeading(label,quote) {
    const heading=node('dt',null,label);
    if (quote?.sourceUrl) heading.replaceChildren(external(label,quote.sourceUrl));
    return heading;
  }

  function quoteDate(quote) {
    return [quote?.source,displayDate(quote?.date),quote?.currency].filter(Boolean).join(' · ');
  }

  function quoteMove(quote,className) {
    const change=changeFor(quote);
    const delta=node('dd',className,change===null ? '—' : formats.percent.format(change));
    if (change) delta.dataset.sign=change>0 ? 'positive' : 'negative';
    if (quote) delta.title=quoteDate(quote);
    return delta;
  }

  function renderStrip() {
    strip.hidden=!api;
    if (strip.hidden) return;

    const list=node('dl','news-index-moves');
    const row=node('div');
    const quote=quotes.get('sp500');
    row.append(quoteHeading('S&P 500',quote),quoteMove(quote));
    list.append(row);
    strip.replaceChildren(list);
  }

  function renderTile() {
    if (!tile) return;
    tile.hidden=!api;
    if (tile.hidden) return;
    const list=node('dl','news-indicator-grid');
    for (const [symbol,label] of indicators) {
      const quote=indicatorQuote(symbol);
      const row=node('div');
      const value=node('dd','news-indicator-value',quote
        ? (symbol==='eurusd' ? formats.fx : formats.number).format(quote.value) : '—');
      if (quote) value.title=quoteDate(quote);
      row.append(quoteHeading(label,quote),value);
      if (changeFor(quote)!==null) row.append(quoteMove(quote,'news-indicator-move'));
      list.append(row);
    }
    const status=node('span','sr-only',stripNote ? words[stripNote] : '');
    status.setAttribute('role','status');
    tile.replaceChildren(list,status);
  }

  function renderMarket() {
    renderStrip();
    renderTile();
  }

  function maturity({tenor}) {
    return typeof tenor==='string' ? Number(tenor.slice(0,-1))*({y:12,m:1}[tenor.at(-1)?.toLowerCase()]) : NaN;
  }

  function renderCurve() {
    if (!curve) return;
    chart?.destroy();
    chart=null;
    curve.hidden=!api;
    if (curve.hidden) return;
    const header=node('header','news-widget-header');
    const title=node('h3',null,words.curve);
    title.id='news-curve-title';
    header.append(title);
    curve.replaceChildren(header);
    const valid=(curveData?.items ?? []).filter(row=>Number.isFinite(row.yield) && Number.isFinite(maturity(row)));
    const latest=valid.map(item=>item.date).sort().at(-1);
    const points=valid.filter(item=>item.date===latest).sort((a,b)=>maturity(a)-maturity(b));
    if (points.length<2) {
      const message=words[curveNote || (pending.has('yield-curve') ? 'curveLoading' : 'curveError')];
      const status=node('p','news-message',message);
      status.setAttribute('role','status');
      curve.append(status);
      if (!pending.has('yield-curve')) {
        const retry=node('button','dashboard-filter-action',words.retry);
        retry.type='button';
        retry.addEventListener('click',()=>load('yield-curve'));
        curve.append(retry);
      }
      return;
    }

    const asOf=node('small',null,displayDate(latest) + ' · ');
    if (curveData.sourceUrl) asOf.append(external(curveData.source ?? words.source,curveData.sourceUrl));
    header.append(asOf);
    if (window.Chart) {
      const wrap=node('div','news-curve-chart');
      const canvas=node('canvas');
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label',words.yields);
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
        tooltip:{callbacks:{label:({parsed})=>formats.number.format(parsed.y)+' %'}}},
        scales:{x:{ticks:{color:text,maxTicksLimit:6},grid:{display:false}},
          y:{ticks:{color:text,maxTicksLimit:5,callback:value=>formats.number.format(value)+' %'},grid:{color:rule}}}}});
    }
    const details=node('details','news-curve-details');
    details.open=!window.Chart;
    details.append(node('summary',null,words.details));
    const table=node('dl','news-curve-values');
    for (const {tenor,yield:value} of points) {
      const row=node('div');
      row.append(node('dt',null,tenor.toUpperCase()),node('dd',null,formats.number.format(value)+' %'));
      table.append(row);
    }
    details.append(table);
    curve.append(details);
  }

  async function load(section) {
    if (!api || pending.has(section)) return;
    const controller=new AbortController();
    const isCurve=section==='yield-curve';
    pending.set(section,controller);
    if (isCurve) {
      curveNote='';
      renderCurve();
    } else {
      stripNote='marketLoading';
      renderMarket();
    }
    try {
      const response=await fetch(api+'/context/'+section,{method:'POST',cache:'no-store',signal:controller.signal});
      if (pending.get(section)!==controller) return;
      if (!response.ok) {
        if (isCurve) curveNote='curveError';
        else stripNote='marketError';
        return;
      }
      const data=await response.json();
      if (pending.get(section)!==controller) return;
      if (!Array.isArray(data?.items)) throw new Error('Invalid market data');
      if (isCurve) {
        curveData=data;
      } else {
        for (const item of data.items) {
          if (indicators.has(item.symbol) && item.symbol!=='fear_greed' && Number.isFinite(item.value) &&
            (!quotes.has(item.symbol) || quotes.get(item.symbol).date<=item.date)) {
            quotes.set(item.symbol,{source:data.source,sourceUrl:data.sourceUrl,...item});
          }
        }
        stripNote=[...indicators.keys()].some(symbol=>!indicatorQuote(symbol)) ? 'marketPartial' : '';
      }
    } catch (error) {
      if (pending.get(section)===controller && error.name!=='AbortError') {
        if (isCurve) curveNote='curveError';
        else stripNote='marketError';
      }
    } finally {
      if (pending.get(section)===controller) {
        pending.delete(section);
        if (isCurve) renderCurve();
        else renderMarket();
      }
    }
  }

  function mount(stripNode,curveNode,tileNode) {
    strip=stripNode;
    curve=curveNode;
    tile=tileNode;
  }

  function update(endpoint,data,lang='en') {
    if (!strip) return;
    const changed=endpoint!==api;
    const nextLanguage=lang==='de' ? 'de' : 'en';
    const languageChanged=nextLanguage!==language;
    if (changed && api) reset();
    api=endpoint;
    snapshot=data;
    if (languageChanged) {
      language=nextLanguage;
      words=labels[language];
      formats=formatters(language);
    }
    renderMarket();
    if (changed || languageChanged) renderCurve();
    if (changed) {
      if (api) {
        load('yield-curve');
        load('market-public');
      }
    }
  }

  function reset() {
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    quotes.clear();
    api=null;
    snapshot=null;
    curveData=null;
    curveNote='';
    stripNote='';
    strip?.replaceChildren();
    curve?.replaceChildren();
    tile?.replaceChildren();
    renderMarket();
    renderCurve();
  }

  window.TreehouseNewsContext=Object.freeze({mount,update,reset,repaint:renderCurve});
})();
