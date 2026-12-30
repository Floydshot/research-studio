(() => {
  'use strict';

  const ranges = [['1 Tag','1d'],['1 Woche','1w'],['1 Monat','1m'],['3 Monate','3m'],['6 Monate','6m'],
    ['YTD','ytd'],['1 Jahr','1y'],['3 Jahre','3y'],['5 Jahre','5y'],['10 Jahre','10y'],['Max','max']];
  const dayMs = 86400000;
  const palette = ['mint','azure','gold'];

  function sampled(rows, interval) {
    if (interval === 'day') return rows;
    const groups = new Map();
    for (const row of rows) {
      const time = Date.parse(row.date);
      const weekday = (new Date(time).getUTCDay()+6)%7;
      const key = interval === 'week' ? time-weekday*dayMs : row.date.slice(0,7);
      groups.set(key,row);
    }
    return [...groups.values()];
  }

  function movingAverage(rows, length) {
    const values = new Map();
    let sum = 0;
    for (const [index,row] of rows.entries()) {
      sum += row.close;
      if (index >= length) sum -= rows[index-length].close;
      if (index >= length-1) values.set(row.date,sum/length);
    }
    return values;
  }

  function render({body,stock,report,chartData,filing,peers,loadPrices,
    el,amount,signed,reportDate,definition,sourceLink,sourceUrl,toggleGroup}) {
    const state = {range:6,interval:'day',type:'area',scale:'linear',sma:'',events:false,through:'',peer:null};
    const toolbar = el('div','research-price-toolbar');
    const rangeGroup = el('div','research-price-ranges');
    const metrics = el('dl','deep-research-metrics research-price-metrics');
    const plot = el('div','research-price-plot');
    const footer = el('div','research-price-footer');
    const labels = el('div','research-price-legend research-chart');
    const message = el('span','deep-research-muted');
    message.setAttribute('role','status');
    const charting = window.TreehouseResearchCharting;
    const longName = stock.name || stock.ticker;
    let visibleSeries = [];
    let lastPeerSelection = 0;

    function select(parent, text, entries, value, onChange) {
      const label = el('label','research-price-field');
      label.append(el('span','',text));
      const control = el('select','research-chart-select');
      for (const [name,key] of entries) {
        const option = el('option','',name);
        option.value = key;
        control.append(option);
      }
      control.value = value;
      control.addEventListener('change',()=>onChange(control.value));
      label.append(control);
      parent.append(label);
      return control;
    }

    const setting = key => value => { state[key]=value; draw(); };
    select(toolbar,'Intervall',[['Täglich','day'],['Wöchentlich','week'],['Monatlich','month']],state.interval,setting('interval'));
    select(toolbar,'Darstellung',[['Fläche','area'],['Linie','line'],['Säulen','bar']],state.type,setting('type'));
    const scale = select(toolbar,'Skala',[['Linear','linear'],['Logarithmisch','log'],['Prozent','percent']],state.scale,setting('scale'));
    const sma = select(toolbar,'Durchschnitt',[['Aus',''],['SMA 20','20'],['SMA 50','50'],['SMA 200','200']],state.sma,setting('sma'));

    const dateField = el('label','research-price-field');
    const endDate = el('input','research-chart-select');
    endDate.type = 'date';
    endDate.min = report.rows[0].date;
    endDate.max = report.rows.at(-1).date;
    endDate.value = endDate.max;
    endDate.addEventListener('change',()=>{
      if (!endDate.validity.valid) {
        endDate.reportValidity();
        return;
      }
      setting('through')(endDate.value);
    });
    dateField.append(el('span','','Stichtag'),endDate);
    toolbar.append(dateField);

    const options = [...new Map(peers.filter(item=>item.ticker!==stock.ticker).map(item=>[item.ticker,item])).values()]
      .sort((a,b)=>(a.name || a.ticker).localeCompare(b.name || b.ticker,'de'));
    if (options.length) {
      select(toolbar,'Vergleich',[['Kein Vergleich',''],...options.map(item=>[item.name || item.ticker,item.ticker])],'',async ticker=>{
        const revision = ++lastPeerSelection;
        state.peer = null;
        if (!ticker) {
          message.textContent = '';
          draw();
          return;
        }
        message.textContent = 'Vergleichskurse werden geladen …';
        const peer = await loadPrices(options.find(item=>item.ticker===ticker));
        if (!body.isConnected || revision!==lastPeerSelection) return;
        if ((peer?.rows?.length ?? 0)<2) {
          message.textContent = 'Für den Vergleichstitel fehlen vergleichbare Schlusskurse.';
          draw();
          return;
        }
        state.peer = peer;
        message.textContent = '';
        draw();
      });
    }
    const dates = (filing?.quarters ?? []).filter(row=>/^\d{4}-\d{2}-\d{2}$/.test(row.reportedAt ?? '') &&
      row.reportedAt>=row.periodEnd).map(row=>({date:row.reportedAt,label:row.period || 'Quartalsbericht'}));
    if (dates.length) {
      const events = el('label','research-price-switch');
      const input = el('input');
      input.type = 'checkbox';
      input.addEventListener('change',()=>setting('events')(input.checked));
      events.append(input,el('span','','Berichtstermine'));
      toolbar.append(events);
    }

    const open = el('button','deep-research-action','Vollbild');
    open.type = 'button';
    open.addEventListener('click',async ()=>{
      if (document.fullscreenElement===body) {
        await document.exitFullscreen();
      } else if (body.classList.contains('is-expanded')) {
        body.classList.remove('is-expanded');
        open.textContent = 'Vollbild';
      } else {
        try {
          await body.requestFullscreen();
        } catch (_) {
          body.classList.add('is-expanded');
          open.textContent = 'Vollbild beenden';
        }
      }
    });
    body.addEventListener('fullscreenchange',()=>{
      open.textContent = document.fullscreenElement===body ? 'Vollbild beenden' : 'Vollbild';
    });
    body.addEventListener('keydown',event=>{
      if (event.key!=='Escape' || !body.classList.contains('is-expanded')) return;
      body.classList.remove('is-expanded');
      open.textContent = 'Vollbild';
      open.focus();
    });
    const copy = el('button','deep-research-action','Teilen');
    copy.type = 'button';
    copy.addEventListener('click',async ()=>{
      const page = new URL(location.href);
      page.hash = 'research-price-history';
      try {
        await navigator.clipboard.writeText(page.href);
        message.textContent = 'Link zum Kursverlauf kopiert.';
      } catch (_) {
        message.textContent = 'Der Link konnte nicht kopiert werden.';
      }
    });
    const exportButton = el('button','deep-research-action','CSV');
    exportButton.type = 'button';
    exportButton.addEventListener('click',async ()=>{
      try {
        await window.TreehouseResearchChartExport.download('csv',{series:visibleSeries,ticker:stock.ticker,name:longName});
        message.textContent = 'Kursdaten exportiert.';
      } catch (_) {
        message.textContent = 'Der Export ist derzeit nicht verfügbar.';
      }
    });
    const attribution = el('div','deep-research-muted',report.basis);
    const provider = report.sources?.find(([,url])=>sourceUrl(url));
    if (provider) attribution.append(' · ',sourceLink(provider[0],provider[1]));
    footer.append(attribution,copy,exportButton,open,message);
    body.classList.add('research-price-workspace');
    body.replaceChildren(metrics,rangeGroup,toolbar,plot,labels,footer);

    function draw() {
      const normalized = state.scale==='percent' || Boolean(state.peer);
      const windowOptions = {range:ranges[state.range][1],normalized,through:state.through};
      let period = chartData.view(state.peer ? [report,state.peer] : [report],windowOptions);
      if (state.peer && (period.series[0]?.rows.length ?? 0)<2) {
        message.textContent = 'In dieser Spanne gibt es zu wenige gemeinsame Handelstage.';
        period = chartData.view([report],windowOptions);
      }
      const mainRows = period.series[0].rows;
      const first = mainRows[0], last = mainRows.at(-1);
      const limited = windowOptions.range==='1d';
      visibleSeries = period.series.map((item,index)=>({
        ticker:item.ticker,label:item.ticker===stock.ticker ? longName : item.ticker,currency:item.currency,
        unit:normalized ? 'percent' : 'per-share',type:state.type==='bar' ? 'bar' : 'line',
        fill:state.type==='area' && !state.peer,isPrice:true,color:index===0 ? 1 : 2,
        points:sampled(item.rows,limited ? 'day' : state.interval)
      }));
      if (state.sma && !normalized) {
        const values = movingAverage(report.rows,Number(state.sma));
        const points = visibleSeries[0].points.map(row=>({date:row.date,value:values.get(row.date)}));
        if (points.some(row=>Number.isFinite(row.value))) visibleSeries.push({
          ticker:stock.ticker,label:'SMA '+state.sma,metric:'sma'+state.sma,currency:report.currency,
          unit:'per-share',type:'line',isPrice:true,color:3,points
        });
      }
      scale.disabled = Boolean(state.peer);
      scale.value = state.peer ? 'percent' : state.scale;
      sma.disabled = normalized;
      metrics.replaceChildren();
      definition(metrics,'Letzter Schlusskurs',amount(last.close,report.currency),reportDate(last.date));
      const change = 100*(last.close/first.close-1);
      definition(metrics,'Kursveränderung',first===last ? '—' : signed(change),reportDate(first.date)+' – '+reportDate(last.date));
      metrics.lastElementChild.querySelector('dd').classList.add(change<0 ? 'is-negative' : 'is-positive');
      labels.replaceChildren(...visibleSeries.map(item=>{
        const entry = el('span','',item.label);
        entry.style.setProperty('--research-price-swatch','var(--research-chart-'+palette[item.color-1]+')');
        return entry;
      }));
      charting?.dispose(plot.querySelector('.research-chart-summary'));
      const events = state.events ? dates.filter(row=>row.date>=first.date && row.date<=last.date) : [];
      const chart = charting?.summary(visibleSeries,'Schlusskurse von '+longName,{
        logarithmic:!normalized && state.scale==='log',events
      });
      plot.replaceChildren(chart ?? el('p','deep-research-muted','Diagramm nicht verfügbar.'));
    }

    function changeRange(index,focus) {
      state.range=index;
      const controls = toggleGroup(ranges.map(([name])=>name),index,next=>changeRange(next,true),'Zeitraum des Kursverlaufs');
      rangeGroup.replaceChildren(controls);
      draw();
      if (focus) controls.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    }
    changeRange(state.range,false);
  }

  window.TreehouseResearchPrice = Object.freeze({render});
})();
