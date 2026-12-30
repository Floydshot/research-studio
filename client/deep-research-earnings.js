'use strict';

(() => {
  const microsoftIsin = 'US5949181045';
  const dayMs = 86400000;
  const archivePath = '/client/deep-research-msft-calls.json';
  const transcriptPath = '/client/deep-research-msft-transcript-index.json';
  const number = new Intl.NumberFormat('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
  const fields = [['Umsatz','revenue'],['Operatives Ergebnis','operatingIncome'],['Gewinn','netIncome'],['Verwässertes EPS','dilutedEps']];
  const frameHosts = new Set(['www.microsoft.com','medius.microsoft.com','view.officeapps.live.com']);
  const finite = Number.isFinite;
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && finite(Date.parse(value));
  const pct = value => finite(value) ? `${number.format(value)} %` : '—';
  const direction = value => value>0 ? 'is-positive' : value<0 ? 'is-negative' : '';
  const states = new WeakMap();
  let microsoftRequest, transcriptRequest;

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

  function embed(address,title,webcast=false) {
    const url = https(address);
    if (!url || !frameHosts.has(url.hostname)) return null;
    if (url.hostname==='view.officeapps.live.com') {
      if (!['/op/view.aspx','/op/embed.aspx'].includes(url.pathname)) return null;
      const documentUrl = https(url.searchParams.get('src'));
      if (!documentUrl || !['cdn-dynmedia-1.microsoft.com','download.microsoft.com','c.s-microsoft.com'].includes(documentUrl.hostname)) return null;
      url.pathname = '/op/embed.aspx';
    }
    const frame = element('iframe',webcast ? 'research-earnings-player' : 'research-earnings-document');
    frame.src = url.href;
    frame.title = title;
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    if (webcast) {
      frame.allow = 'fullscreen; encrypted-media; picture-in-picture';
      frame.allowFullscreen = true;
    }
    return frame;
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

  function documentView(parent,address,label,title=label,webcast=false) {
    const url = https(address);
    if (!url) {
      parent.append(element('p','deep-research-muted',`${label} ist für dieses Quartal nicht hinterlegt.`));
      return;
    }
    const frame = embed(url.href,title,webcast);
    const toolbar = element('div','research-earnings-document-toolbar');
    toolbar.append(link(`${label} im Original öffnen`,url.href));
    if (frame && !webcast) {
      toolbar.append(control('Vergrößern',() => {
        const dialog = element('dialog','research-earnings-dialog');
        dialog.setAttribute('aria-label',title);
        const close = control('Schließen',() => dialog.close(),'research-earnings-step');
        dialog.append(close,embed(url.href,title));
        dialog.addEventListener('close',() => dialog.remove(),{once:true});
        parent.append(dialog);
        dialog.showModal();
      },'research-earnings-step'));
    }
    parent.append(toolbar);
    if (frame) parent.append(frame);
  }

  function topicsList(parent,topics,onDocument) {
    const list = element('div','research-earnings-topics');
    topics.forEach(topic => {
      const item = element('article','research-earnings-topic');
      item.append(element('h5','',topic.title),element('p','',topic.text));
      if (topic.speaker) item.append(element('span','deep-research-muted',topic.speaker));
      if (onDocument) item.append(control('Im Transkript zeigen',onDocument,'research-earnings-step'));
      list.append(item);
    });
    parent.append(list);
  }

  function transcriptSearch(parent,topics,onDocument) {
    if (!topics.length) return;
    const toolbar = element('div','research-earnings-search');
    const search = element('input','research-chart-compare-input');
    search.type = 'search';
    search.placeholder = 'Call-Themen durchsuchen';
    search.setAttribute('aria-label',search.placeholder);
    const speakers = [...new Set(topics.map(topic => topic.speaker).filter(Boolean))].sort();
    const filter = element('select','research-chart-select');
    filter.setAttribute('aria-label','Sprecher');
    for (const speaker of ['',...speakers]) {
      const option = element('option','',speaker || 'Alle Sprecher');
      option.value = speaker;
      filter.append(option);
    }
    const results = element('div','research-earnings-search-results');
    const match = () => {
      const query = search.value.trim().toLocaleLowerCase('de');
      const matches = topics.filter(topic => (!filter.value || topic.speaker===filter.value) &&
        `${topic.title} ${topic.text} ${topic.speaker ?? ''} ${topic.keywords ?? ''}`.toLocaleLowerCase('de').includes(query));
      results.replaceChildren();
      if (matches.length) topicsList(results,matches,onDocument);
      else results.append(element('p','deep-research-muted','Keine passenden Call-Themen.'));
    };
    search.addEventListener('input',match);
    filter.addEventListener('change',match);
    toolbar.append(search);
    if (speakers.length>1) toolbar.append(filter);
    parent.append(toolbar,results);
    match();
  }

  function indexedTranscriptSearch(parent,period) {
    const group = element('div','research-earnings-transcript-search');
    const toolbar = element('div','research-earnings-search');
    const query = element('input','research-chart-compare-input');
    query.type = 'search';
    query.placeholder = 'Transkript durchsuchen';
    query.setAttribute('aria-label',query.placeholder);
    const range = element('select','research-chart-select');
    range.setAttribute('aria-label','Transkriptabschnitt');
    for (const [value,label] of [['all','Ganzer Call'],['0','Vortrag'],['1','Fragen']]) {
      const option = element('option','',label);
      option.value = value;
      range.append(option);
    }
    const hits = element('div','research-earnings-search-results');
    hits.setAttribute('role','status');
    toolbar.append(query,range);
    group.append(toolbar,hits);
    parent.append(group);
    let index;
    function search() {
      hits.replaceChildren();
      const terms = [...new Set(query.value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
      if (!terms.length || !index) return;
      const counts = terms.map(term => {
        const postings = Object.hasOwn(index.terms,term) ? index.terms[term] : [];
        const occurrences = new Map();
        for (let i=0;i<postings.length;i+=2) occurrences.set(postings[i],postings[i+1]);
        return occurrences;
      });
      const matches = index.speakers.flatMap(([part,speaker],i) => {
        if (range.value!=='all' && String(part)!==range.value) return [];
        if (!counts.every(count => count.has(i))) return [];
        const count = counts.reduce((total,term) => total+term.get(i),0);
        return [{speaker,part,count}];
      }).sort((a,b) => b.count-a.count);
      if (!matches.length) hits.append(element('p','deep-research-muted','Keine Treffer in diesem Abschnitt.'));
      else {
        const list = element('ul','research-earnings-transcript-matches');
        for (const {speaker,part,count} of matches) {
          const item = element('li');
          item.append(element('strong','',speaker),element('span','deep-research-muted',
            `${part===1 ? 'Q&A' : 'Vortrag'} · ${count} Treffer`));
          list.append(item);
        }
        hits.append(list);
      }
    }
    query.addEventListener('input',search);
    range.addEventListener('change',search);
    transcriptRequest ??= fetch(transcriptPath,{signal:AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Transcript index unavailable');
        return response.json();
      }).then(data => data.isin===microsoftIsin ? data.periods : null).catch(() => {
        transcriptRequest = undefined;
        return null;
      });
    transcriptRequest.then(data => {
      if (!group.isConnected) return;
      index = data?.[period];
      if (index) search();
      else group.remove();
    });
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
    const state = states.get(stock) ?? {period:null,view:'Bericht'};
    states.set(stock,state);
    let rows = initialRows, currency = filing?.currency ?? 'USD', history;
    let currentMetrics, marketNote;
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
      const heading = element('div','research-earnings-detail-heading');
      heading.append(element('h4','',reportPeriod(row)));
      if (dateFor(row)) heading.append(element('span','deep-research-muted',dateFor(row)));
      currentMetrics = element('dl','deep-research-metrics deep-research-fiscal');
      marketNote = element('div','research-earnings-market-note');
      paintMetrics(row);
      const tabs = element('div','dashboard-toggle-group deep-research-toggles research-earnings-tabs');
      tabs.setAttribute('role','group');
      tabs.setAttribute('aria-label','Earnings-Call-Ansicht');
      const content = element('div','research-earnings-view');
      const updates = row.topics ?? [];
      const groups = {'Bericht':row.reportUrl ?? row.sourceUrl,'Ganzer Call':row.playerUrl ?? row.webcastUrl,
        'Vortrag':row.presentationUrl ?? (updates.some(item=>item.kind==='vortrag') ? row.transcriptUrl : null),
        'Q&A':row.transcriptUrl,
        'Transkript':row.transcriptUrl};
      const keys = Object.keys(groups).filter(key => https(groups[key]));
      const changeView = (tab,focusFrame=false) => {
        state.view = tab;
        for (const button of tabs.children) button.setAttribute('aria-pressed',String(button.textContent===tab));
        content.replaceChildren();
        const goToTranscript = row.transcriptUrl ? () => changeView('Transkript',true) : null;
        switch (tab) {
          case 'Ganzer Call':
            documentView(content,row.playerUrl ?? row.webcastUrl,'Webcast',`Earnings Call ${reportPeriod(row)}`,true);
            break;
          case 'Vortrag': {
            const notes = updates.filter(topic => topic.kind==='vortrag' || topic.kind==='guidance');
            if (notes.length) topicsList(content,notes,goToTranscript);
            documentView(content,row.presentationUrl ?? row.transcriptUrl,'Vortrag',`Vortrag ${reportPeriod(row)}`);
            break;
          }
          case 'Q&A': {
            const questions = updates.filter(topic => topic.kind==='qa');
            content.append(element('h5','','Fragen der Analysten'));
            if (questions.length) transcriptSearch(content,questions,goToTranscript);
            else documentView(content,row.transcriptUrl,'Originaltranskript',`Q&A ${reportPeriod(row)}`);
            break;
          }
          case 'Transkript':
            if (microsoft && row.transcriptUrl) indexedTranscriptSearch(content,row.periodEnd);
            else transcriptSearch(content,updates,null);
            documentView(content,row.transcriptUrl,'Originaltranskript',`Transkript ${reportPeriod(row)}`);
            if (focusFrame) {
              const frame = content.querySelector('iframe');
              frame?.focus();
              frame?.scrollIntoView({block:'nearest'});
            }
            break;
          default: docReport(content,row);
        }
      };
      if (row.playerUrl || row.webcastUrl) {
        const play = control('▶ Abspielen',() => changeView('Ganzer Call'),'research-earnings-step research-earnings-play');
        heading.append(play);
      }
      for (const tab of keys) tabs.append(control(tab,() => changeView(tab)));
      body.replaceChildren(heading,currentMetrics,marketNote);
      if (keys.length) {
        body.append(tabs,content);
        changeView(keys.includes(state.view) ? state.view : keys[0]);
      }
    }
    function docReport(target,row) {
      const url = https(row.reportUrl ?? row.sourceUrl);
      if (url?.hostname==='www.microsoft.com' && url.pathname.endsWith('/press-release-webcast') && row.hasReportAnchor) url.hash = 'erHeader';
      const topics = (row.topics ?? []).filter(topic => topic.kind==='vortrag' || topic.kind==='guidance');
      if (topics.length) topicsList(target,topics,null);
      documentView(target,url?.href,'Quartalsbericht',`Bericht ${reportPeriod(row)}`);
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
    Promise.resolve(prices).then(result => {
      if (!result || !section.isConnected) return;
      history = result;
      paintReactions();
    }).catch(() => {});
    return section;
  }

  window.TreehouseResearchEarnings = Object.freeze({render});
})();
