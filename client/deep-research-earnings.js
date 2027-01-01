'use strict';

(() => {
  const microsoftIsin = 'US5949181045';
  const dayMs = 86400000;
  const archivePath = '/client/deep-research-msft-calls.json';
  const releaseEventsPath = '/client/deep-research-earnings-events.json';
  const presentationIndexPath = '/client/deep-research-presentation-index.json';
  const documentsPath = '/client/deep-research-earnings-documents.json?v=quarter-cards-issuer-coverage';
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

  function earningsDocuments(ticker,isin,filing,archive,builtIn,quarterly) {
    const saved = window.TreehouseResearchCalendarDocuments?.[ticker];
    const archivedIsin = window.TreehouseResearchListingIsins?.[ticker];
    const documents = new Map();
    for (const document of [
      ...builtIn,
      ...(isin && isin===archivedIsin && Object.hasOwn(archive,ticker) ? archive[ticker] : []),
      ...(isin && saved?.isin===isin ? saved.documents : []),
      ...filing?.quarterlyDocuments ?? [],
      ...quarterly ?? []
    ]) {
      const url = https(document.url);
      if (!url || url.port || !day(document.periodEnd) ||
          !['presentation','report','annual'].includes(document.kind)) continue;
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
    const metadata = element('div','research-earnings-presentation-toolbar');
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
    metadata.append(heading,total,original,search);
    results.append(status,hits);
    wrap.append(metadata,results,deck);

    let pdf, selectedSlide;
    import('/client/deep-research-pdf.js?v=pdf-toolbar-line').then(module => {
      if (!wrap.isConnected) return;
      pdf = module.create(presentation.url.href,title,{isReport,onError,metadata,results});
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

  function documentPeriods(rows,documents,reportDate) {
    const periods = new Map(rows.map(row=>[row.periodEnd,row]));
    for (const document of documents) {
      const {periodEnd} = document;
      const alias = document.providerPeriodEnd;
      const provider = periods.get(alias);
      if (provider && alias!==periodEnd && provider.providerPeriodEnd===alias) {
        const published = periods.get(periodEnd);
        periods.delete(alias);
        periods.set(periodEnd,{...provider,...published,periodEnd,providerPeriodEnd:alias,
          period:published?.period ?? 'Quartal bis '+reportDate(periodEnd)});
      }
    }
    for (const document of documents) {
      const {periodEnd,kind} = document;
      if (kind==='annual' || (kind==='report' && !document.format && !document.readerUrl) || periods.has(periodEnd)) continue;
      const aliases = [...periods.values()].filter(row=>row.providerPeriodEnd===periodEnd);
      if (aliases.length===1) continue;
      periods.set(periodEnd,{periodEnd,period:reportDate(periodEnd),documentOnly:true});
    }
    return [...periods.values()].sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd));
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
    const chartData = window.TreehouseResearchChartData;
    const listed = isin && (window.TreehouseResearchListingIsins?.[stock.ticker]===isin ||
      window.TreehouseResearchCalendarDocuments?.[stock.ticker]?.isin===isin || chartData?.hasFinancials(stock));
    if (!microsoft && !chartFinancials && !filing && !listed) return null;
    const section = panel('earnings-call','Earnings Call');
    const shelf = element('div','research-earnings-archive');
    const body = element('div','deep-research-market-body research-earnings-details');
    section.append(shelf,body);
    const state = states.get(stock) ?? {period:null};
    states.set(stock,state);
    let financialRows = initialRows;
    let rows = initialRows, currency = filing?.currency ?? stock.currency, history, events;
    let currentMetrics, marketNote, currentDeck, currentReportDate;
    const archiveRequest = Promise.all([issuerDocuments(),chartData?.readQuarterly?.(stock)]);
    let catalogue = {};
    let latestDocuments;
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
    const findPeriod = period => rows.find(row=>row.periodEnd===period) ??
      (period ? rows.find(row=>row.providerPeriodEnd===period) : undefined);
    const selected = () => findPeriod(state.period) ?? rows[0];
    const getDocuments = () => earningsDocuments(stock.ticker,isin,filing,catalogue,financialRows.flatMap(row =>
      presentationUrl(row.presentationUrl) ? [{
        url:row.presentationUrl,periodEnd:row.periodEnd,kind:'presentation',title:'Präsentation '+reportPeriod(row)
      }] : []),latestDocuments);
    function matchingDocuments(row,documents) {
      return documents.filter(document=>document.periodEnd===row.periodEnd ||
        (document.periodEnd===row.providerPeriodEnd && !rows.some(period=>period.periodEnd===document.periodEnd)));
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
    function choose(row,reveal=false,remember=true) {
      if (remember) state.period = row.periodEnd;
      for (const [period,{button}] of cards) button.setAttribute('aria-pressed',String(period===row.periodEnd));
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
      const documents = getDocuments();
      rows = documentPeriods(financialRows,documents,reportDate);
      shelf.hidden = !rows.length;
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
        if (matchingDocuments(row,documents).some(document=>document.kind==='presentation')) {
          button.append(element('span','research-earnings-quarter-document','Präsentation'));
        }
        cards.set(row.periodEnd,{button,event,date});
        rail.append(button);
      }
      const row = selected();
      if (row) choose(row,true,false);
      if (focusPeriod) cards.get(findPeriod(focusPeriod)?.periodEnd)?.button.focus({preventScroll:true});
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
      if (row && currentReportDate) currentReportDate.textContent = dateFor(row);
      if (row && currentMetrics && marketNote && !row.documentOnly) paintMetrics(row);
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
      body.append(host);
      const documents = getDocuments();
      const matching = matchingDocuments(row,documents);
      const olderAnnual = documents.find(document=>document.kind==='annual' && document.periodEnd<row.periodEnd);
      const currentSource = https(row.sourceUrl);
      if (currentSource && !matching.some(document=>document.url===currentSource.href)) {
        matching.push({kind:'report',periodEnd:row.periodEnd,url:currentSource.href});
      }
      const ordered = [
        ...matching.filter(document=>document.kind==='presentation'),
        ...matching.filter(document=>document.kind!=='presentation').sort((a,b)=>
          Number(Boolean(readerUrl(b,stock.ticker)))-Number(Boolean(readerUrl(a,stock.ticker)))),
        ...(!matching.some(document=>document.kind==='annual') && olderAnnual ? [olderAnnual] : [])
      ];
      const choices = ordered.filter((document,index)=>ordered.findIndex(item=>item.url===document.url)===index);
      if (!choices.length) {
        host.append(element('p','deep-research-muted','Für dieses Quartal ist kein PDF verifiziert.'));
        return;
      }

      function showSource(document) {
        currentDeck?.destroy();
        currentDeck = undefined;
        const isReport = document.kind!=='presentation';
        const label = document.kind==='annual' ? 'Geschäftsbericht' : isReport ? 'Finanzbericht' : 'Quartalspräsentation';
        const title = document.title ?? label+' · '+reportDate(document.periodEnd);
        const existing = document.kind==='presentation' && row.presentationUrl===document.url && presentationUrl(row.presentationUrl);
        const url = readerUrl(document,stock.ticker) ?? (!document.directOnly && existing?.url);
        function showOriginal() {
          currentDeck?.destroy();
          currentDeck = undefined;
          const original = link('Original öffnen',document.url);
          const reference = element('div','research-earnings-presentation-toolbar');
          reference.append(element('h5','',title),original);
          host.replaceChildren(reference);
        }
        if (!url) {
          showOriginal();
          return;
        }
        const deck = documentView({url,indexKey:document.url,original:document.url},title,isReport,()=>{
          if (host.isConnected && currentDeck===deck) showOriginal();
        });
        currentDeck = deck;
        host.replaceChildren(currentDeck.node);
      }

      if (choices.length>1) {
        const picker = element('select','research-chart-select research-earnings-document-picker');
        picker.setAttribute('aria-label','Dokument auswählen');
        for (const document of choices) {
          const label = document.kind==='annual' ? 'Geschäftsbericht' :
            document.kind==='report' ? 'Finanzbericht' : 'Quartalspräsentation';
          picker.append(element('option','',(document.title ?? label)+' · '+reportDate(document.periodEnd)));
        }
        picker.addEventListener('change',()=>showSource(choices[picker.selectedIndex]));
        body.insertBefore(picker,host);
      }
      showSource(choices[0]);
    }

    function show(row) {
      const heading = element('div','research-earnings-detail-heading');
      heading.append(element('h4','',reportPeriod(row)));
      currentReportDate = element('span','deep-research-muted',dateFor(row));
      heading.append(currentReportDate);
      currentMetrics = element('dl','deep-research-metrics deep-research-fiscal');
      marketNote = element('div','research-earnings-market-note');
      if (!row.documentOnly) paintMetrics(row);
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
      body.replaceChildren(heading,...(row.documentOnly ? [] : [currentMetrics,marketNote]),media);
      showDocument(row);
    }
    fillCards();
    const archivedReports = microsoft ? microsoftArchive() : chartFinancials ? chartFinancials(stock) : Promise.resolve(null);
    const documentsReady = archiveRequest.then(([archive,quarterly])=>{
      catalogue = archive;
      if (isin && quarterly?.isin===isin) latestDocuments = quarterly.quarterlyDocuments;
      if (section.isConnected) fillCards();
    });
    const reportsReady = archivedReports.then(archive=>{
      if (!section.isConnected || !archive) return;
      if (microsoft) {
        financialRows = reports(filing,archive);
        currency = archive.currency;
      } else {
        const periods = new Map(reports(archive).map(row=>[row.periodEnd,row]));
        for (const row of financialRows) periods.set(row.periodEnd,{...periods.get(row.periodEnd),...row});
        financialRows = [...periods.values()];
      }
      fillCards();
    }).catch(()=>{});
    Promise.all([documentsReady,reportsReady]).then(()=>{
      if (!rows.length) section.remove();
    });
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
