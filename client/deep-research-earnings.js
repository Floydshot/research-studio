'use strict';

(() => {
  const microsoftIsin = 'US5949181045';
  const dayMs = 86400000;
  const archivePath = '/client/deep-research-msft-calls.json';
  const releaseEventsPath = '/client/deep-research-earnings-events.json';
  const presentationIndexPath = '/client/deep-research-presentation-index.json';
  const documentsPath = '/client/deep-research-earnings-documents.json?v=earnings-reader-nvidia';
  const number = new Intl.NumberFormat('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
  const cardNumber = new Intl.NumberFormat('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1,signDisplay:'exceptZero'});
  const cardDate = new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'});
  const fields = [['Umsatz','revenue'],['Operatives Ergebnis','operatingIncome'],['Gewinn','netIncome'],['Verwässertes EPS','dilutedEps']];
  const frameHosts = new Set(['www.microsoft.com','medius.microsoft.com']);
  const pdfPresentationHosts = new Set(['s2.q4cdn.com','s21.q4cdn.com']);
  const finite = Number.isFinite;
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && finite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10)===value;
  const pct = value => finite(value) ? `${number.format(value)} %` : '—';
  const cardPct = value => finite(value) ? cardNumber.format(value)+'%' : '—';
  const direction = value => value>0 ? 'is-positive' : value<0 ? 'is-negative' : '';
  const states = new WeakMap();
  let microsoftRequest, presentationIndexRequest, documentsRequest, releaseEventsRequest;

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

  function issuerDocuments() {
    documentsRequest ??= fetch(documentsPath,{signal:AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Earnings documents unavailable');
        return response.json();
      }).catch(() => {
        documentsRequest = undefined;
        return {};
      });
    return documentsRequest;
  }

  function readerUrl(document,ticker) {
    if (document.directOnly || document.format==='html') return null;
    const path = document.readerUrl ?? '';
    const dynamic = /^\/research\/quarterly-pdf\/([A-Z0-9][A-Z0-9.-]{0,20})\/[a-f0-9]{24}\.pdf$/.exec(path);
    if (dynamic?.[1]===ticker || /^\/research\/earnings-pdf\/[a-f0-9]{24}\.pdf$/.test(path)) {
      return new URL(path,location.origin);
    }
    return null;
  }

  function earningsDocuments(ticker,isin,filing,archive,builtIn) {
    const saved = window.TreehouseResearchCalendarDocuments?.[ticker];
    const archivedIsin = window.TreehouseResearchListingIsins?.[ticker];
    const documents = new Map();
    for (const document of [
      ...builtIn,
      ...(isin && isin===archivedIsin && Object.hasOwn(archive,ticker) ? archive[ticker] : []),
      ...(isin && saved?.isin===isin ? saved.documents : []),
      ...filing?.quarterlyDocuments ?? []
    ]) {
      const url = https(document.url);
      if (!url || url.port || !day(document.periodEnd) ||
          !['presentation','report','annual','supplement'].includes(document.kind)) continue;
      url.hash = '';
      const key = document.periodEnd+'|'+url.href;
      const prior = documents.get(key);
      documents.set(key,{
        ...prior,...document,url:url.href,
        kind:prior?.kind==='presentation' ? 'presentation' : document.kind,
        title:document.title || prior?.title,
        readerUrl:readerUrl(prior ?? {},ticker)?.pathname ?? document.readerUrl,
        directOnly:prior?.directOnly===true || document.directOnly===true
      });
    }
    return [...documents.values()].sort((a,b) => b.periodEnd.localeCompare(a.periodEnd));
  }

  function documentView(presentation,title,isReport,onError) {
    const unit = isReport ? ['Seite','Seiten'] : ['Folie','Folien'];
    const total = element('span','deep-research-muted research-earnings-presentation-count');
    const heading = element('h5','',title);
    const toolbar = element('div','research-earnings-presentation-toolbar');
    const search = element('input','research-chart-compare-input');
    search.type = 'search';
    search.placeholder = unit[1]+' durchsuchen';
    search.setAttribute('aria-label',search.placeholder);
    const results = element('div','research-earnings-presentation-results');
    const status = element('span','deep-research-muted');
    status.setAttribute('role','status');
    const hits = element('div','research-earnings-presentation-hits');
    const wrap = element('div','research-earnings-presentation');
    const deck = element('div','research-earnings-pdf');
    const original = link('Original öffnen',presentation.original);
    toolbar.append(heading,total,search,original);
    results.append(status,hits);
    wrap.append(toolbar,results,deck);

    let pdf, selectedSlide;
    import('/client/deep-research-pdf.js').then(module => {
      if (!wrap.isConnected) return;
      pdf = module.create(presentation.url.href,title,{isReport,onError});
      if (!pdf) throw new Error('Unsupported earnings document');
      deck.append(pdf.node);
      if (selectedSlide) pdf.showPage(selectedSlide);
    }).catch(() => {
      if (!wrap.isConnected) return;
      deck.append(element('p','deep-research-muted','Das PDF konnte nicht geladen werden.'));
      onError?.();
    });

    function showSlide(number) {
      selectedSlide = number;
      pdf?.showPage(number);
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
      status.textContent = slides.length+' '+unit[slides.length===1 ? 0 : 1]+' gefunden';
      for (const slide of slides) {
        const hit = control(unit[0]+' '+slide,() => showSlide(slide),'research-earnings-step');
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

    search.hidden = true;
    if (!isReport) presentationIndex().then(document => {
      if (!wrap.isConnected) return;
      index = document && Object.hasOwn(document,presentation.indexKey) ? document[presentation.indexKey] : null;
      if (!index?.pages || !index.terms) {
        search.hidden = true;
        status.textContent = '';
        return;
      }
      search.hidden = false;
      total.textContent = index.pages+' '+unit[index.pages===1 ? 0 : 1];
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
      (fields.some(([,key]) => finite(row[key])) || finite(row.basicEps) || https(row.sourceUrl)))
      .map(row => [row.periodEnd,{...row,reportedAt:reportedDate(row,filing)}]));
    if (archive && (!filing?.currency || filing.currency===archive.currency)) {
      for (const row of archive.quarters.filter(row => day(row.periodEnd) && day(row.reportedAt))) {
        dates.set(row.periodEnd,{...dates.get(row.periodEnd),...row});
      }
    }
    return [...dates.values()].sort((a,b) => b.periodEnd.localeCompare(a.periodEnd));
  }

  function releaseArchive() {
    releaseEventsRequest ??= fetch(releaseEventsPath,{signal:AbortSignal.timeout(8000)})
      .then(response => response.ok ? response.json() : null)
      .then(archive => archive?.version===1 ? archive.securities : null)
      .catch(() => null)
      .then(archive => {
        if (!archive) releaseEventsRequest = undefined;
        return archive;
      });
    return releaseEventsRequest;
  }

  function releaseEvent(row,events) {
    const [date,timing,source,note] = Array.isArray(events?.[row.periodEnd]) ? events[row.periodEnd] : [];
    if (day(date) && date>=row.periodEnd && ['after-close','before-open'].includes(timing) && https(source)) {
      return {date,timing,source,note};
    }
    return {
      date:row.reportedAt,timing:row.releaseTiming ?? row.reportReaction?.timing,
      source:row.releaseSource ?? (row.releaseTiming ? row.sourceUrl : null)
    };
  }

  function nativePriceHistory(stock) {
    const prices = stock.price_returns;
    if (prices?.basis!=='price_return' || prices.method!=='split_adjusted_price_return_excluding_distributions' ||
        !['live','previous'].includes(prices.source_status) || prices.currency!==stock.currency ||
        !day(prices.as_of) || !https(prices.source_url)) return null;
    const now = Date.now();
    const closes = new Map();
    for (const [date,close,observed] of prices.recent_closes ?? []) {
      const observedAt = Date.parse(observed);
      const sessionDay = Date.parse(date);
      if (day(date) && date<=prices.as_of && finite(close) && close>0 &&
          observedAt>=sessionDay && observedAt<sessionDay+dayMs && observedAt<=now) closes.set(date,{date,close});
    }
    return {
      currency:stock.currency,rows:[...closes.values()].sort((a,b) => a.date.localeCompare(b.date)),
      source:prices.source_url,basis:`Schlusskurse · ${stock.ticker} · ${stock.currency}`
    };
  }

  function closeToClose(baseline,session,release,history) {
    if (!day(baseline?.date) || !day(session?.date) || !finite(baseline.close) || !(baseline.close>0) ||
        !finite(session.close) || !(session.close>0) || !https(history.source)) return null;
    const span = Date.parse(session.date)-Date.parse(baseline.date);
    if (!(span>0) || span>4*dayMs || session.date>new Date().toISOString().slice(0,10) ||
        (release.timing==='after-close' ? baseline.date!==release.date : session.date!==release.date)) return null;
    return {value:100*(session.close/baseline.close-1),currency:history.currency,
      date:session.date,baselineDate:baseline.date,source:history.source,basis:history.basis};
  }

  function sessionReaction(release,history) {
    const position = history?.rows.findIndex(price => price.date===release.date) ?? -1;
    if (position<0) return null;
    const offset = release.timing==='after-close' ? 0 : -1;
    return closeToClose(history.rows[position+offset],history.rows[position+offset+1],release,history);
  }

  function reaction(row,stock,release,native,history) {
    if (!day(release.date) || !['after-close','before-open'].includes(release.timing)) return null;
    const recorded = row.reportReaction;
    if (recorded?.timing===release.timing && recorded.symbol===stock.ticker && recorded.currency===stock.currency) {
      const observed = closeToClose(recorded.baseline,recorded.nextSession,release,{
        currency:recorded.currency,source:recorded.sourceUrl,
        basis:`Schlusskurse · ${recorded.symbol} · ${recorded.currency}`
      });
      if (observed) return observed;
    }
    return sessionReaction(release,native) ?? sessionReaction(release,history);
  }

  function epsSurprise(row,currency) {
    const expected = row.epsConsensus;
    if (expected?.currency!==currency || !https(expected.sourceUrl) || !finite(expected.value) ||
        expected.value<=0) return null;
    const actual = expected.basis==='adjusted' ? expected.actual : row.dilutedEps;
    return finite(actual) ? 100*(actual/expected.value-1) : null;
  }

  function cardMetric(label,value) {
    const row = element('span','research-earnings-quarter-metric');
    row.append(element('span','deep-research-muted',label),value);
    return row;
  }

  function render({stock,isin,filing,panel,amount,definition,reportPeriod,reportDate,prices}) {
    const microsoft = stock.ticker==='MSFT' && (!stock.isin || stock.isin===microsoftIsin);
    if (filing?.fund) return null;
    const initialRows = reports(filing);
    const chartFinancials = !microsoft && stock.currency==='USD' && window.TreehouseResearchChartData?.chartFinancials;
    const listed = isin && (window.TreehouseResearchListingIsins?.[stock.ticker]===isin ||
      window.TreehouseResearchCalendarDocuments?.[stock.ticker]?.isin===isin);
    if (!microsoft && !chartFinancials && !filing && !listed) return null;
    const section = panel('earnings-call','Earnings Call');
    const shelf = element('div','research-earnings-archive');
    const body = element('div','deep-research-market-body research-earnings-details');
    const documentShelf = element('div','research-earnings-document-archive');
    section.append(shelf,body,documentShelf);
    const state = states.get(stock) ?? {period:null};
    states.set(stock,state);
    let rows = initialRows, currency = filing?.currency ?? 'USD', history, events;
    let currentMetrics, marketNote, currentDeck, currentDocumentHost, currentReportDate;
    const archiveRequest = issuerDocuments();
    let catalogue = {};
    const native = nativePriceHistory(stock);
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
    const getDocuments = () => earningsDocuments(stock.ticker,isin,filing,catalogue,rows.flatMap(row =>
      presentationUrl(row.presentationUrl) ? [{
        url:row.presentationUrl,periodEnd:row.periodEnd,kind:'presentation',title:'Präsentation '+reportPeriod(row)
      }] : []));
    function showDocumentArchive() {
      const documents = getDocuments();
      const presentations = documents.filter(document => document.kind==='presentation');
      const latestPeriod = rows[0]?.periodEnd ?? documents.find(document => document.kind!=='supplement')?.periodEnd;
      const current = documents.filter(document => document.periodEnd===latestPeriod);
      const latestReport = current.some(document => document.kind==='presentation') ? null :
        current.find(document => document.kind==='report') ?? current.find(document => document.kind==='annual');
      documentShelf.replaceChildren();
      for (const [heading,items] of [['Präsentationen',presentations],['Bericht',[latestReport].filter(Boolean)]]) {
        if (!items.length) continue;
        const group = element('section','research-earnings-document-group');
        const headingNode = element('h4','',heading);
        headingNode.id = 'research-earnings-'+(heading==='Präsentationen' ? 'presentations' : 'latest-report');
        group.setAttribute('aria-labelledby',headingNode.id);
        const list = element('ul','research-earnings-document-list');
        for (const document of items) {
          const item = element('li');
          const label = document.kind==='presentation' ? 'Präsentation' :
            document.kind==='annual' ? 'Geschäftsbericht' : 'Finanzbericht';
          const title = document.title ?? label;
          const reader = readerUrl(document,stock.ticker);
          const links = element('div','research-earnings-document-links');
          links.append(link(title,reader?.href ?? document.url));
          if (reader) {
            const original = link('Original',document.url);
            original.setAttribute('aria-label',title+' · Original öffnen');
            links.append(original);
          }
          const period = element('time','deep-research-muted',reportDate(document.periodEnd));
          period.dateTime = document.periodEnd;
          period.title = 'Berichtsperiode bis '+period.textContent;
          item.append(links,period);
          list.append(item);
        }
        group.append(headingNode,list);
        documentShelf.append(group);
      }
    }
    const yearOf = row => String(row.fiscalYear ?? row.periodEnd.slice(0,4));
    const dateFor = row => {
      const {date} = releaseEvent(row,events);
      return day(date) ? reportDate(date) : '';
    };
    const reactionFor = row => reaction(row,stock,releaseEvent(row,events),native,history);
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
      showDocumentArchive();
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
        const date = element('span','deep-research-muted research-earnings-quarter-date');
        const surprise = epsSurprise(row,currency);
        const actual = finite(row.dilutedEps) ? amount(row.dilutedEps,currency) : '—';
        const eps = element('span','research-earnings-quarter-eps '+direction(surprise),finite(surprise) ? cardPct(surprise) : actual);
        const event = element('span','research-earnings-quarter-return');
        const epsRow = cardMetric('EPS',eps);
        epsRow.title = !finite(surprise) ? 'Verwässertes GAAP-EPS' : row.epsConsensus?.basis==='adjusted'
          ? 'Bereinigtes EPS gegenüber dem Konsens' : 'EPS gegenüber dem Konsens';
        button.append(top,date,epsRow,cardMetric('1 Tag',event));
        cards.set(row.periodEnd,{button,event,date});
        rail.append(button);
      }
      const row = selected();
      if (row) choose(row,true);
      if (focusPeriod) cards.get(focusPeriod)?.button.focus({preventScroll:true});
      paintReactions();
    }
    function paintReactions() {
      for (const row of rows) {
        const card = cards.get(row.periodEnd);
        if (!card) continue;
        const quote = reactionFor(row);
        const {date} = releaseEvent(row,events);
        card.date.textContent = day(date) ? cardDate.format(Date.parse(date)) : '—';
        card.event.textContent = cardPct(quote?.value);
        card.event.className = `research-earnings-quarter-return ${direction(quote?.value)}`;
        card.event.title = quote?.basis ?? '';
      }
      const row = selected();
      if (row && currentMetrics && marketNote) {
        currentReportDate.textContent = dateFor(row);
        paintMetrics(row);
      }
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
      if (!finite(row.dilutedEps) && finite(row.basicEps)) {
        definition(currentMetrics,'Unverwässertes EPS',amount(row.basicEps,currency));
      }
      const surprise = epsSurprise(row,currency);
      if (finite(surprise)) {
        const expected = row.epsConsensus;
        const adjusted = expected.basis==='adjusted';
        const consensus = 'Konsens '+amount(expected.value,currency);
        const context = adjusted ? 'Ist '+amount(expected.actual,currency)+' / '+consensus : consensus;
        definition(currentMetrics,adjusted ? 'Bereinigtes EPS vs. Konsens' : 'EPS vs. Konsens',pct(surprise),context);
        const color = direction(surprise);
        if (color) currentMetrics.lastElementChild.querySelector('dd')?.classList.add(color);
        marketNote.append(link(expected.provider || 'EPS-Konsens',expected.sourceUrl));
      }
      const release = releaseEvent(row,events);
      const quote = reactionFor(row);
      if (quote) {
        definition(currentMetrics,'Kursreaktion',pct(quote.value),
          `${reportDate(quote.baselineDate)} → ${reportDate(quote.date)} · ${quote.currency}`);
        const color = direction(quote.value);
        if (color) currentMetrics.lastElementChild.querySelector('dd')?.classList.add(color);
        marketNote.append(link(quote.basis || 'Historische Schlusskurse',quote.source));
      } else {
        definition(currentMetrics,'Kursreaktion','—',release.timing ?
          'Schlusskurse fehlen' : 'Veröffentlichungszeit nicht belegt');
      }
      const issuer = link('Veröffentlichungstermin',release.source);
      if (issuer) marketNote.append(issuer);
      if (release.note) marketNote.append(element('span','deep-research-muted',release.note));
    }
    function showDocument(row) {
      currentDeck?.destroy();
      currentDeck = undefined;
      const host = element('div','research-earnings-document');
      currentDocumentHost = host;
      body.append(host);
      const existing = presentationUrl(row?.presentationUrl);
      let picker;

      function showSource(sources,index=0) {
        const source = sources[index];
        if (!source) {
          host.replaceChildren(element('p','deep-research-muted','Für dieses Quartal ist kein PDF verifiziert.'));
          return;
        }
        currentDeck?.destroy();
        if (picker && [...picker.options].some(option => option.value===source.original)) picker.value = source.original;
        currentDeck = documentView(source,source.title,source.isReport,index+1<sources.length
          ? () => { if (host.isConnected && currentDocumentHost===host) showSource(sources,index+1); }
          : undefined);
        host.replaceChildren(currentDeck.node);
      }

      const builtIn = existing && {...existing,title:'Präsentation '+reportPeriod(row)};
      archiveRequest.then(archive => {
        if (!host.isConnected || currentDocumentHost!==host) return;
        catalogue = archive;
        const documents = getDocuments();
        const periodEnd = row?.periodEnd ?? documents.find(document => document.kind!=='supplement')?.periodEnd;
        const matching = documents.filter(document => document.periodEnd===periodEnd && document.kind!=='supplement');
        const decks = matching.filter(document => document.kind==='presentation');
        const reports = matching.filter(document => document.kind!=='presentation');
        const olderReports = documents.filter(document =>
          ['annual','report'].includes(document.kind) && document.periodEnd<periodEnd);
        const supplements = documents.filter(document => document.kind==='supplement');
        const tried = new Set([existing?.original]);
        const sources = builtIn ? [builtIn] : [];
        const extras = [];
        const references = element('div','research-earnings-market-note');
        const htmlLinks = new Set();
        for (const item of matching.filter(document=>document.format==='html' || document.directOnly)) {
          const original = link(item.title || 'Originalbericht öffnen',item.url);
          if (original && !htmlLinks.has(original.href)) {
            htmlLinks.add(original.href);
            references.append(original);
          }
        }
        if (row && !htmlLinks.has(row.sourceUrl) && !/\.pdf(?:$|[?#])/i.test(row.sourceUrl ?? '')) {
          const source = link('Abschluss öffnen', row.sourceUrl);
          if (source) references.append(source);
        }
        if (references.childElementCount) body.insertBefore(references,host);
        for (const document of [...decks,...reports,...olderReports,...supplements]) {
          const url = readerUrl(document,stock.ticker);
          if (!url || tried.has(document.url)) continue;
          if (document.periodEnd!==periodEnd && document.kind!=='supplement' && !sources.length && htmlLinks.size) continue;
          tried.add(document.url);
          const isReport = document.kind==='report' || document.kind==='annual';
          const label = document.kind==='annual' ? 'Geschäftsbericht' : isReport ? 'Finanzbericht' : 'Präsentation';
          const period = row && document.periodEnd===row.periodEnd ? reportPeriod(row)
            : day(document.periodEnd) ? reportDate(document.periodEnd) : '';
          const target = document.kind==='supplement' ? extras : sources;
          target.push({
            url,
            indexKey:document.url,
            original:document.url,
            title:document.periodEnd!==periodEnd && period ? `${label} vom ${period}` : document.title ?? label,
            isReport,
            periodEnd:document.periodEnd
          });
        }
        const alternative = sources[0]?.isReport ? null : sources.find(source => source.isReport);
        const choices = [...new Set([sources[0],...sources.filter(source => source.periodEnd===periodEnd),alternative,
          ...extras].filter(Boolean))];
        if (choices.length>1) {
          picker = element('select','research-chart-select research-earnings-document-picker');
          picker.setAttribute('aria-label','PDF auswählen');
          for (const source of choices) {
            const option = element('option','',source.title);
            option.value = source.original;
            picker.append(option);
          }
          picker.addEventListener('change',() => {
            const source = choices[picker.selectedIndex];
            showSource(source===sources[0] ? sources : [source]);
          });
          body.insertBefore(picker,host);
        }
        if (sources.length || !htmlLinks.size) showSource(sources);
      });
    }

    function show(row) {
      const heading = element('div','research-earnings-detail-heading');
      heading.append(element('h4','',reportPeriod(row)));
      currentReportDate = element('span','deep-research-muted',dateFor(row));
      heading.append(currentReportDate);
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
      if (webcast && !frameHosts.has(webcast.hostname)) heading.append(link('Earnings Call öffnen',webcast.href));
      body.replaceChildren(heading,currentMetrics,marketNote,media);
      showDocument(row);
    }
    if (rows.length) fillCards();
    else {
      shelf.hidden = true;
      if (filing && !microsoft) showDocument();
    }
    archiveRequest.then(archive => {
      if (!section.isConnected) return;
      catalogue = archive;
      showDocumentArchive();
      if (!chartFinancials && !microsoft && !rows.length && !documentShelf.childElementCount && !filing) section.remove();
    });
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
          const periods = new Map(extendedRows.map(row => [row.periodEnd,row]));
          for (const row of rows) periods.set(row.periodEnd,{...periods.get(row.periodEnd),...row});
          rows = [...periods.values()].sort((a,b) => b.periodEnd.localeCompare(a.periodEnd));
          shelf.hidden = false;
          fillCards();
        }
      }).catch(() => {}).then(async () => {
        await archiveRequest;
        if (!rows.length && !filing && !documentShelf.childElementCount) section.remove();
      });
    }
    releaseArchive().then(archive => {
      if (!archive || !section.isConnected || !Object.hasOwn(archive,stock.ticker)) return;
      events = archive[stock.ticker];
      paintReactions();
    });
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
      if (!result || !section.isConnected || result.ticker!==stock.ticker ||
          result.quoteSymbol!==stock.ticker || result.quoteCurrency!==stock.currency) return;
      history = {...result,source:result.sources?.find(([,url]) => https(url))?.[1]};
      paintReactions();
    }).catch(() => {});
    return section;
  }

  window.TreehouseResearchEarnings = Object.freeze({render});
})();
