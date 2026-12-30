'use strict';

(() => {
  const microsoftIsin = 'US5949181045';
  const dayMs = 86400000;
  const archivePath = '/client/deep-research-msft-calls.json';
  const presentationIndexPath = '/client/deep-research-presentation-index.json';
  const number = new Intl.NumberFormat('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
  const fields = [['Umsatz','revenue'],['Operatives Ergebnis','operatingIncome'],['Gewinn','netIncome'],['Verwässertes EPS','dilutedEps']];
  const frameHosts = new Set(['www.microsoft.com','medius.microsoft.com','view.officeapps.live.com']);
  const pdfPresentationHosts = new Set(['s2.q4cdn.com','s21.q4cdn.com']);
  const officeDocumentHosts = new Set(['cdn-dynmedia-1.microsoft.com','download.microsoft.com','c.s-microsoft.com']);
  const finite = Number.isFinite;
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && finite(Date.parse(value));
  const pct = value => finite(value) ? `${number.format(value)} %` : '—';
  const direction = value => value>0 ? 'is-positive' : value<0 ? 'is-negative' : '';
  const states = new WeakMap();
  let microsoftRequest, presentationIndexRequest;

  function element(tag,className='',text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text!==undefined) node.textContent = text;
    return node;
  }

  function control(label,action,className='') {
    const node = element('button',className,label);
    node.type = 'button';
    node.addEventListener('click',action);
    return node;
  }

  function https(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      return url.protocol==='https:' && !url.username && !url.password ? url : null;
    } catch { return null; }
  }

  function link(label,address) {
    const url = https(address);
    if (!url) return null;
    const node = element('a','',label);
    node.href = url.href;
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
    return node;
  }

  function presentationUrl(address) {
    const url = https(address);
    if (!url) return null;
    if (url.hostname==='view.officeapps.live.com') {
      const original = url.href;
      if (!['/op/view.aspx','/op/embed.aspx'].includes(url.pathname)) return null;
      const source = https(url.searchParams.get('src'));
      if (!source || !officeDocumentHosts.has(source.hostname) || !/(?:\.pptx|\/SlidesFY\d{2}q[1-4])$/i.test(source.pathname)) return null;
      url.pathname = '/op/embed.aspx';
      return {url,indexKey:source.href,original};
    }
    if (!pdfPresentationHosts.has(url.hostname) || !/\.pdf$/i.test(url.pathname)) return null;
    return {url,indexKey:url.href,original:url.href};
  }

  function frame(address,title,className) {
    const node = element('iframe',className);
    node.src = address;
    node.title = title;
    node.loading = 'lazy';
    node.referrerPolicy = 'no-referrer';
    node.allowFullscreen = true;
    return node;
  }

  function presentationIndex() {
    presentationIndexRequest ??= fetch(presentationIndexPath,{signal:AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Presentation index unavailable');
        return response.json();
      }).catch(() => {
        presentationIndexRequest = undefined;
        return null;
      });
    return presentationIndexRequest;
  }

  function presentationView(presentation,period,latest) {
    const total = element('span','deep-research-muted research-earnings-presentation-count');
    const heading = element('h5','',(latest ? 'Neueste Präsentation · ' : 'Präsentation · ')+period);
    const toolbar = element('div','research-earnings-presentation-toolbar');
    const search = element('input','research-chart-compare-input');
    search.type = 'search';
    search.placeholder = 'Folien durchsuchen';
    search.setAttribute('aria-label',search.placeholder);
    const results = element('div','research-earnings-presentation-results');
    const status = element('span','deep-research-muted');
    status.setAttribute('role','status');
    const hits = element('div','research-earnings-presentation-hits');
    const wrap = element('div','research-earnings-presentation');
    const title = 'Präsentation '+period;
    const office = presentation.url.hostname==='view.officeapps.live.com';
    const deck = office ? frame(presentation.url.href,title,'research-earnings-deck') : element('div','research-earnings-pdf');
    const loading = element('div','research-earnings-deck-loading','Präsentation wird geladen …');
    loading.setAttribute('role','status');
    const viewport = element('div','research-earnings-deck-viewport');
    viewport.append(deck);
    if (office) {
      viewport.append(loading);
      deck.addEventListener('load',() => { loading.hidden = true; });
    }
    const original = link('Original öffnen',presentation.original);
    toolbar.append(heading,total,search,original);
    results.append(status,hits);
    wrap.append(toolbar,results,viewport);

    let pdf, selectedSlide;
    if (!office) {
      import('/client/deep-research-pdf.js').then(module => {
        if (!wrap.isConnected) return;
        pdf = module.create(presentation.url.href,title);
        if (!pdf) throw new Error('Unsupported presentation');
        deck.append(pdf.node);
        if (selectedSlide) pdf.showPage(selectedSlide);
      }).catch(() => {
        if (wrap.isConnected) deck.append(element('p','deep-research-muted','Die Präsentation konnte nicht geladen werden.'));
      });
    }

    function showSlide(number) {
      selectedSlide = number;
      if (office) {
        const url = new URL(presentation.url);
        url.searchParams.set('wdSlideIndex',number);
        loading.hidden = false;
        deck.src = url.href;
      } else pdf?.showPage(number);
      for (const hit of hits.children) hit.setAttribute('aria-pressed',String(Number(hit.dataset.slide)===number));
    }

    let index;
    function find() {
      hits.replaceChildren();
      status.textContent = '';
      const terms = [...new Set(search.value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
      if (!terms.length) return;
      if (!index) {
        status.textContent = 'Suchindex wird geladen …';
        return;
      }
      const postings = terms.map(term => Object.hasOwn(index.terms,term) ? index.terms[term] : []);
      const slides = postings[0].filter(slide => postings.every(entry => entry.includes(slide)));
      status.textContent = slides.length===1 ? '1 Folie gefunden' : slides.length+' Folien gefunden';
      for (const slide of slides) {
        const hit = control('Folie '+slide,() => showSlide(slide),'research-earnings-step');
        hit.dataset.slide = slide;
        hit.setAttribute('aria-pressed','false');
        hits.append(hit);
      }
    }
    search.addEventListener('input',find);
    search.addEventListener('keydown',event => {
      if (event.key!=='Enter' || !hits.firstElementChild) return;
      event.preventDefault();
      hits.firstElementChild.click();
    });

    presentationIndex().then(document => {
      if (!wrap.isConnected) return;
      index = document && Object.hasOwn(document,presentation.indexKey) ? document[presentation.indexKey] : null;
      if (!index?.pages || !index.terms) {
        search.hidden = true;
        status.textContent = '';
        return;
      }
      total.textContent = index.pages+' Folien';
      find();
    });
    return {node:wrap,destroy:() => pdf?.destroy()};
  }

  function microsoftArchive() {
    microsoftRequest ??= fetch(archivePath,{signal:AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Earnings archive unavailable');
        return response.json();
      }).then(archive => archive.isin===microsoftIsin && archive.currency==='USD' && Array.isArray(archive.quarters) ? archive : null)
      .catch(() => {
        microsoftRequest = undefined;
        return null;
      });
    return microsoftRequest;
  }

  function reportedDate(row,filing) {
    const guidance = filing?.annualGuidance;
    return row.reportedAt ?? (row.sourceUrl && row.sourceUrl===guidance?.sourceUrl &&
      guidance.asOf>=row.periodEnd ? guidance.asOf : null);
  }

  function reports(filing,archive) {
    const dates = new Map((filing?.quarters ?? []).filter(row => day(row.periodEnd) &&
      fields.some(([,key]) => finite(row[key]))).map(row => [row.periodEnd,{...row,reportedAt:reportedDate(row,filing)}]));
    if (archive && (!filing?.currency || filing.currency===archive.currency)) {
      for (const row of archive.quarters.filter(row => day(row.periodEnd) && day(row.reportedAt))) {
        dates.set(row.periodEnd,{...dates.get(row.periodEnd),...row});
      }
    }
    return [...dates.values()].sort((a,b) => b.periodEnd.localeCompare(a.periodEnd));
  }

  function reaction(row,stock,history) {
    const event = row.reportReaction;
    if (event?.timing==='after-close' && event.symbol===stock.ticker && event.currency===stock.currency &&
        event.baseline?.date===row.reportedAt && event.nextSession?.date>row.reportedAt &&
        finite(event.baseline.close) && event.baseline.close>0 && finite(event.nextSession.close) &&
        event.nextSession.close>0 && https(event.sourceUrl)) {
      return {value:100*(event.nextSession.close/event.baseline.close-1),currency:event.currency,
        date:event.nextSession.date,source:event.sourceUrl,basis:`Schlusskurse · ${event.symbol} · ${event.currency}`};
    }
    if (row.releaseTiming!=='after-close' || history?.ticker!==stock.ticker || history.currency!=='EUR' || !day(row.reportedAt)) return null;
    const position = history.rows.findIndex(price => price.date===row.reportedAt);
    if (position<0) return null;
    const close = history.rows[position], next = history.rows[position+1];
    const releaseTime = Date.parse(close.date);
    const expectedSession = new Date(releaseTime+(new Date(releaseTime).getUTCDay()===5 ? 3 : 1)*dayMs).toISOString().slice(0,10);
    const source = history.sources?.find(([,url]) => https(url))?.[1];
    if (next?.date!==expectedSession || !(close.close>0) || !(next.close>0) || !source) return null;
    return {value:100*(next.close/close.close-1),currency:'EUR',date:next.date,source,basis:history.basis};
  }

  function epsSurprise(row,currency) {
    const expected = row.epsConsensus;
    if (expected?.currency!==currency || !https(expected.sourceUrl) || !finite(expected.value) ||
        expected.value<=0 || !finite(row.dilutedEps)) return null;
    return 100*(row.dilutedEps/expected.value-1);
  }

  function render({stock,filing,panel,amount,definition,reportPeriod,reportDate,prices}) {
    const microsoft = stock.ticker==='MSFT' && (!stock.isin || stock.isin===microsoftIsin);
    if (filing?.fund) return null;
    const initialRows = reports(filing);
    const chartFinancials = !microsoft && stock.currency==='USD' && window.TreehouseResearchChartData?.chartFinancials;
    if (!microsoft && !chartFinancials && !initialRows.length) return null;
    const section = panel('earnings-call','Earnings Call');
    const shelf = element('div','research-earnings-archive');
    const body = element('div','deep-research-market-body research-earnings-details');
    section.append(shelf,body);
    const state = states.get(stock) ?? {period:null};
    states.set(stock,state);
    let rows = initialRows, currency = filing?.currency ?? 'USD', history;
    let currentMetrics, marketNote, currentDeck;
    const cards = new Map();
    const toolbar = element('div','research-earnings-archive-toolbar');
    const page = element('select','research-chart-select');
    page.setAttribute('aria-label','Geschäftsjahr auswählen');
    const rail = element('div','research-earnings-quarters');
    rail.setAttribute('role','group');
    rail.setAttribute('aria-label','Berichtsquartale');
    const previous = control('‹',() => move(1),'research-earnings-step');
    previous.setAttribute('aria-label','Älteres Quartal');
    const next = control('›',() => move(-1),'research-earnings-step');
    next.setAttribute('aria-label','Neueres Quartal');
    const selected = () => rows.find(row => row.periodEnd===state.period) ?? rows[0];
    const yearOf = row => String(row.fiscalYear ?? row.periodEnd.slice(0,4));
    const dateFor = row => day(row.reportedAt) ? reportDate(row.reportedAt) : '';
    toolbar.append(previous,page,next);
    shelf.append(toolbar,rail);
    page.addEventListener('change',() => {
      const row = rows.find(row => yearOf(row)===page.value);
      if (row) choose(row,true);
    });
    function move(step) {
      const row = rows[rows.indexOf(selected())+step];
      if (row) choose(row,true);
    }
    function choose(row,reveal=false) {
      state.period = row.periodEnd;
      for (const [period,{button}] of cards) button.setAttribute('aria-pressed',String(period===state.period));
      const index = rows.indexOf(row);
      previous.disabled = index>=rows.length-1;
      next.disabled = index<=0;
      page.value = yearOf(row);
      show(row);
      if (reveal) {
        const card = cards.get(row.periodEnd)?.button;
        if (card && rail.clientWidth) {
          rail.scrollLeft = card.offsetLeft-(rail.clientWidth-card.offsetWidth)/2;
        }
      }
    }
    function fillCards() {
      const focusPeriod = document.activeElement?.dataset.period;
      cards.clear();
      rail.replaceChildren();
      page.replaceChildren();
      for (const year of new Set(rows.map(yearOf))) {
        const option = element('option','',`Geschäftsjahr ${year}`);
        option.value = year;
        page.append(option);
      }
      for (const row of rows) {
        const button = control('',() => choose(row),'research-earnings-quarter');
        button.dataset.period = row.periodEnd;
        const top = element('span','research-earnings-quarter-title',reportPeriod(row));
        const date = element('span','deep-research-muted',dateFor(row));
        const surprise = epsSurprise(row,currency);
        const eps = element('span',`research-earnings-quarter-eps ${direction(surprise)}`,finite(surprise)
          ? `EPS vs. Konsens ${pct(surprise)}` : finite(row.dilutedEps) ? `EPS ${amount(row.dilutedEps,currency)}` : '');
        const event = element('span','research-earnings-quarter-return');
        button.append(top,date,eps,event);
        cards.set(row.periodEnd,{button,event});
        rail.append(button);
      }
      const row = selected();
      if (row) choose(row,true);
      if (focusPeriod) cards.get(focusPeriod)?.button.focus({preventScroll:true});
      paintReactions();
    }
    function paintReactions() {
      for (const row of rows) {
        const node = cards.get(row.periodEnd)?.event;
        if (!node) continue;
        const quote = reaction(row,stock,history);
        node.textContent = quote ? `${pct(quote.value)} · 1 Tag` : '';
        node.className = `research-earnings-quarter-return ${direction(quote?.value)}`;
        node.title = quote?.basis ?? '';
      }
      const row = selected();
      if (row && currentMetrics && marketNote) paintMetrics(row);
    }
    function paintMetrics(row) {
      currentMetrics.replaceChildren();
      marketNote.replaceChildren();
      const prior = rows.find(item => item.periodEnd===`${Number(row.periodEnd.slice(0,4))-1}${row.periodEnd.slice(4)}`);
      for (const [title,key] of fields) {
        if (!finite(row[key])) continue;
        const delta = prior?.[key]>0 ? `${pct(100*(row[key]/prior[key]-1))} zum Vorjahr` : '';
        definition(currentMetrics,title,amount(row[key],currency,key!=='dilutedEps'),delta);
      }
      const surprise = epsSurprise(row,currency);
      if (finite(surprise)) {
        definition(currentMetrics,'EPS vs. Konsens',pct(surprise),`Konsens ${amount(row.epsConsensus.value,currency)}`);
        marketNote.append(link(row.epsConsensus.provider || 'EPS-Konsens',row.epsConsensus.sourceUrl));
      }
      const quote = reaction(row,stock,history);
      if (quote) {
        definition(currentMetrics,'Kursreaktion am Folgetag',pct(quote.value),`${reportDate(quote.date)} · ${quote.currency}`);
        const color = direction(quote.value);
        if (color) currentMetrics.lastElementChild.querySelector('dd')?.classList.add(color);
        marketNote.append(link(quote.basis || 'Historische Schlusskurse',quote.source));
      }
    }
    function show(row) {
      currentDeck?.destroy();
      currentDeck = undefined;
      const heading = element('div','research-earnings-detail-heading');
      heading.append(element('h4','',reportPeriod(row)));
      if (dateFor(row)) heading.append(element('span','deep-research-muted',dateFor(row)));
      currentMetrics = element('dl','deep-research-metrics deep-research-fiscal');
      marketNote = element('div','research-earnings-market-note');
      paintMetrics(row);
      const webcast = https(row.playerUrl ?? row.webcastUrl);
      const media = element('div','research-earnings-media');
      media.hidden = true;
      if (webcast && frameHosts.has(webcast.hostname)) {
        const play = control('▶ Abspielen',() => {
          media.hidden = !media.hidden;
          play.setAttribute('aria-expanded',String(!media.hidden));
          play.textContent = media.hidden ? '▶ Abspielen' : 'Webcast schließen';
          if (media.hidden) media.replaceChildren();
          else {
            const player = frame(webcast.href,'Earnings Call '+reportPeriod(row),'research-earnings-player');
            player.allow = 'fullscreen; encrypted-media; picture-in-picture';
            media.append(player);
          }
        },'research-earnings-step research-earnings-play');
        play.setAttribute('aria-expanded','false');
        heading.append(play);
      }
      body.replaceChildren(heading,currentMetrics,marketNote,media);
      const slides = presentationUrl(row.presentationUrl);
      const latestDeck = slides ? row : rows.find(item => presentationUrl(item.presentationUrl));
      if (latestDeck) {
        currentDeck = presentationView(slides ?? presentationUrl(latestDeck.presentationUrl),reportPeriod(latestDeck),!slides);
        body.append(currentDeck.node);
      } else if (rows.length) {
        body.append(element('p','deep-research-muted','Keine Präsentation hinterlegt.'));
      }
    }
    if (rows.length) fillCards();
    else shelf.hidden = true;
    if (microsoft) {
      if (!rows.length) body.append(element('p','deep-research-muted','Microsoft-Quartale werden geladen …'));
      microsoftArchive().then(archive => {
        if (!section.isConnected) return;
        if (!archive && !initialRows.length) {
          body.replaceChildren(element('p','deep-research-muted','Das Microsoft-Quartalsarchiv konnte nicht geladen werden.'));
          return;
        }
        if (archive) {
          rows = reports(filing,archive);
          currency = archive.currency;
          shelf.hidden = false;
          fillCards();
        }
      });
    }
    if (chartFinancials) {
      chartFinancials(stock).then(extended => {
        if (!section.isConnected) return;
        const extendedRows = reports(extended);
        if (extendedRows.length>rows.length) {
          rows = extendedRows;
          shelf.hidden = false;
          fillCards();
        } else if (!rows.length) section.remove();
      }).catch(() => { if (!rows.length) section.remove(); });
    }
    queueMicrotask(() => {
      const content = section.parentElement;
      if (!content) return;
      const observer = new MutationObserver(() => {
        if (section.isConnected) return;
        currentDeck?.destroy();
        observer.disconnect();
      });
      observer.observe(content,{childList:true});
    });
    Promise.resolve(prices).then(result => {
      if (!result || !section.isConnected) return;
      history = result;
      paintReactions();
    }).catch(() => {});
    return section;
  }

  window.TreehouseResearchEarnings = Object.freeze({render});
})();
