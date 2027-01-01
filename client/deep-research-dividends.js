(() => {
  'use strict';

  const microsoftIsin = 'US5949181045';
  const periods = [['year', 'Jahr'], ['quarter', 'Quartal'], ['payment', 'Zahlung'], ['rolling', '12 Monate']];
  const ranges = [['3', '3 Jahre'], ['5', '5 Jahre'], ['10', '10 Jahre'], ['20', '20 Jahre'], ['max', 'Max']];
  const views = [['amount', 'Betrag'], ['growth', 'Wachstum']];
  const dateFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const months = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'short', year: 'numeric' });
  const decimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const percent = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, signDisplay: 'exceptZero', style: 'percent' });
  const choices = new Map();
  const sectionId = 'research-dividends-per-share';
  let microsoftArchive;
  let sharedAnchor;

  function el(tag, className = '', text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function isDate(date) {
    return /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  }

  function yearsBefore(date, years) {
    const shifted = (Number(date.slice(0, 4)) - years) + date.slice(4);
    return isDate(shifted) ? shifted : shifted.slice(0, 8) + '28';
  }

  function sum(rows) {
    return rows.reduce((total, row) => total + row.amount, 0);
  }

  const validEvent = row => isDate(row?.date) && Number.isFinite(row.amount) && row.amount > 0;
  const sortEvents = rows => [...rows].sort((a, b) => a.date.localeCompare(b.date));

  function snapshotHistory(stock) {
    const report = stock.dividend_growth;
    if (report?.ticker !== stock.ticker || report.currency !== stock.currency || !/^[A-Z]{3}$/.test(report.currency)
        || !isDate(report.end) || report.date_basis !== 'ex_dividend_date' || !Array.isArray(report.cash_events)
        || !report.cash_events.every(validEvent)) return null;
    const events = sortEvents(report.cash_events.filter(event => event.date <= report.end));
    const oldestStored = yearsBefore(report.end, 11);
    const coveredFrom = isDate(report.history_since) && report.history_since > oldestStored ? report.history_since : oldestStored;
    return {
      events,
      end: report.end,
      coveredFrom,
      currency: report.currency,
      source: report.source_url,
      confirmedEmpty: report.status === 'no_dividend' && events.length === 0,
      accumulating: report.distribution_policy === 'accumulating'
    };
  }

  function issuerHistory(asset, snapshot) {
    if (asset?.ticker !== 'MSFT' || asset.isin !== microsoftIsin || asset.currency !== 'USD' || !isDate(asset.retrievedOn)
        || !Array.isArray(asset.events) || !asset.events.length || !asset.events.every(row => validEvent(row) && isDate(row.payDate) && isDate(row.announced)
          && row.announced <= row.date && row.date <= row.payDate)) return snapshot;
    const today = new Date().toISOString().slice(0, 10);
    const comparable = snapshot?.currency === asset.currency ? snapshot : null;
    const latestPaid = asset.events.findLast(event => event.payDate <= today)?.payDate;
    const through = [asset.retrievedOn, comparable?.end, latestPaid].filter(Boolean).sort().at(-1);
    const end = today < through ? today : through;
    const issuerEvents = sortEvents(asset.events.filter(event => event.date <= end));
    if (!issuerEvents.length) return snapshot;
    const publishedThrough = issuerEvents.at(-1).date;
    const later = comparable?.events.filter(event => event.date > publishedThrough) ?? [];
    return {
      events: [...issuerEvents, ...later],
      end,
      coveredFrom: asset.events[0].date,
      currency: asset.currency,
      source: asset.source,
      supplementalSource: later.length ? snapshot.source : null,
      paymentDates: true,
      hasSpecial: issuerEvents.some(event => event.special),
      nextPayment: asset.events.find(event => event.announced <= today && event.payDate > today)
    };
  }

  function calendarRows(events, quarterly, coveredFrom, end) {
    const grouped = new Map();
    for (const event of events) {
      const year = Number(event.date.slice(0, 4));
      const quarter = Math.ceil(Number(event.date.slice(5, 7)) / 3);
      const month = String(quarter * 3).padStart(2, '0');
      const day = [1, 4].includes(quarter) ? '31' : '30';
      const date = quarterly ? `${year}-${month}-${day}` : `${year}-12-31`;
      const label = quarterly ? `Q${quarter} ${year}` : String(year);
      const startMonth = quarterly ? String(quarter * 3 - 2).padStart(2, '0') : '01';
      const closed = `${year}-${startMonth}-01` >= coveredFrom && date <= end;
      const row = grouped.get(date) ?? { date, label, amount: 0, closed };
      row.amount += event.amount;
      grouped.set(date, row);
    }
    return [...grouped.values()];
  }

  function lastDayOfMonth(year, month) {
    return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  }

  function rollingRows(events, coveredFrom, end) {
    const first = new Date(coveredFrom);
    const start = new Date(Date.UTC(first.getUTCFullYear() + 1, first.getUTCMonth(), 1));
    const rows = [];
    const next = new Date(start);
    while (true) {
      const date = lastDayOfMonth(next.getUTCFullYear(), next.getUTCMonth());
      if (date > end) break;
      const left = yearsBefore(date, 1);
      rows.push({ date, label: months.format(new Date(date)), amount: sum(events.filter(event => left < event.date && event.date <= date)), closed: true });
      next.setUTCMonth(next.getUTCMonth() + 1);
    }
    if (rows.at(-1)?.date !== end && yearsBefore(end, 1) >= coveredFrom) {
      const left = yearsBefore(end, 1);
      rows.push({ date: end, label: dateFormat.format(new Date(end)), amount: sum(events.filter(event => left < event.date && event.date <= end)), closed: true });
    }
    return rows;
  }

  function paymentRows(events, report, growth) {
    const grouped = new Map();
    for (const event of events) {
      const date = report.paymentDates ? event.payDate : event.date;
      if (!date || date > report.end || growth && event.special) continue;
      const row = grouped.get(date) ?? { date, amount: 0, closed: true };
      row.amount += event.amount;
      row.special ||= Boolean(event.special);
      grouped.set(date, row);
    }
    return sortEvents(grouped.values()).map(row => ({
      ...row, label: dateFormat.format(new Date(row.date)) + (row.special ? ' · inkl. Sonderdividende' : '')
    }));
  }

  function previousPayment(rows, row, expectedPayments) {
    const target = Date.parse(yearsBefore(row.date, 1));
    const maxDeviation = expectedPayments === 12 ? 13 : 35;
    let match;
    let deviation = maxDeviation * 86_400_000;
    for (const candidate of rows) {
      if (candidate.date >= row.date) continue;
      const distance = Math.abs(Date.parse(candidate.date) - target);
      if (distance < deviation) {
        deviation = distance;
        match = candidate;
      }
    }
    return match;
  }

  function projectedRows(report, state, stock) {
    const eligible = report.events.filter(event => state.special || !event.special);
    const rows = state.period === 'rolling' ? rollingRows(eligible, report.coveredFrom, report.end)
      : state.period === 'payment' ? paymentRows(eligible, report, state.view === 'growth')
      : calendarRows(eligible, state.period === 'quarter', report.coveredFrom, report.end);
    const byDate = new Map(rows.map(row => [row.date, row]));
    const visibleFrom = state.range === 'max' ? report.coveredFrom
      : `${Number(report.end.slice(0, 4)) - Number(state.range) + 1}-01-01`;
    return rows.filter(row => row.date >= visibleFrom).map(row => {
      let value = row.amount;
      if (state.view === 'growth') {
        const year = Number(row.date.slice(0, 4));
        const month = Number(row.date.slice(5, 7)) - 1;
        const priorDate = state.period !== 'rolling' ? yearsBefore(row.date, 1)
          : row.date === lastDayOfMonth(year, month) ? lastDayOfMonth(year - 1, month) : null;
        const prev = state.period === 'payment' ? previousPayment(rows, row, stock.dividend_growth?.expected_payments_per_year) : byDate.get(priorDate);
        value = row.closed && prev?.closed && prev.amount > 0 ? 100 * (row.amount / prev.amount - 1) : null;
      }
      return { ...row, value };
    }).filter(row => Number.isFinite(row.value));
  }

  function button(label, action, className = '') {
    const node = el('button', className, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function toggleGroup(options, active, onChange, label) {
    const group = el('div', 'dashboard-toggle-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [value, name] of options) {
      const control = button(name, () => {
        for (const item of group.children) item.setAttribute('aria-pressed', String(item === control));
        onChange(value);
      });
      control.setAttribute('aria-pressed', String(active === value));
      group.append(control);
    }
    return group;
  }

  function select(label, options, value, onChange) {
    const wrapper = el('label', 'research-dividend-select');
    wrapper.append(el('span', 'deep-research-muted', label));
    const control = el('select');
    for (const [key, text] of options) {
      const item = el('option', '', text);
      item.value = key;
      control.append(item);
    }
    control.value = value;
    control.addEventListener('change', () => onChange(control.value));
    wrapper.append(control);
    return wrapper;
  }

  function link(label, target) {
    try {
      const url = new URL(target);
      if (url.protocol !== 'https:') return '';
      const node = el('a', '', label);
      node.href = url.href;
      node.target = '_blank';
      node.rel = 'noopener noreferrer';
      return node;
    } catch (_) {
      return '';
    }
  }

  function stateFor(stock) {
    if (choices.has(stock.ticker)) return choices.get(stock.ticker);
    const url = new URL(location.href);
    const flag = url.hash === '#' + sectionId;
    const read = (key, options, fallback) => {
      const value = flag && url.searchParams.get(key);
      return options.some(([id]) => id === value) ? value : fallback;
    };
    const state = {
      period: read('dividend-period', periods, 'year'),
      view: read('dividend-view', views, 'amount'),
      range: read('dividend-range', ranges, '20'),
      special: flag && url.searchParams.get('dividend-special') === '1'
    };
    choices.set(stock.ticker, state);
    return state;
  }

  function drawChart(section, content, stock, report, heading) {
    const state = stateFor(stock);
    const title = el('p', 'research-dividend-dialog-title', heading);
    const status = el('p', 'research-dividend-status deep-research-muted');
    status.setAttribute('role', 'status');
    const description = el('p', 'deep-research-muted research-dividend-description');
    const plot = el('div', 'research-dividend-plot');
    const stats = el('dl', 'deep-research-metrics research-dividend-metrics');
    const footer = el('p', 'deep-research-muted research-dividend-source');
    const dialog = el('dialog', 'research-dividend-dialog');
    const exporters = el('details', 'research-dividend-export');
    const exportTitle = el('summary', 'dashboard-filter-action', 'Export');
    const exportMenu = el('div', 'research-dividend-export-menu');
    const toolbar = el('div', 'research-dividend-toolbar');
    const actions = el('div', 'research-dividend-actions');
    const filters = el('div', 'research-dividend-filters');
    const legend = el('div', 'research-dividend-legend');
    legend.append(el('span', 'research-dividend-regular', report.hasSpecial ? 'Regulär' : 'Barausschüttungen'));
    let series;

    function update(key, value) {
      state[key] = value;
      status.textContent = '';
      paint();
    }
    filters.append(toggleGroup(periods, state.period, value => update('period', value), 'Dividendenintervall'));
    filters.append(toggleGroup(views, state.view, value => update('view', value), 'Dividendenkennzahl'));
    filters.append(select('Spanne', ranges, state.range, value => update('range', value)));
    if (report.hasSpecial) {
      const field = el('label', 'research-dividend-special');
      const control = el('input');
      control.type = 'checkbox';
      control.checked = state.special;
      control.addEventListener('change', () => update('special', control.checked));
      field.append(control, 'Sonderdividende');
      legend.append(field);
    }

    async function share() {
      const url = new URL(location.href);
      url.hash = sectionId;
      for (const [key, value] of Object.entries(state)) url.searchParams.set('dividend-' + key, key === 'special' ? Number(value) : value);
      try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = 'Link kopiert.';
      } catch (_) {
        const field = el('input', 'research-dividend-share-link');
        field.value = url.href;
        field.readOnly = true;
        field.setAttribute('aria-label', 'Link zu dieser Dividendenansicht');
        status.replaceChildren(field);
        field.focus();
        field.select();
      }
    }

    function toggleFullscreen() {
      if (dialog.open) {
        dialog.close();
        return;
      }
      dialog.append(content);
      fullscreen.textContent = 'Vollbild schließen';
      dialog.showModal();
      fullscreen.focus();
    }
    const fullscreen = button('Vollbild', toggleFullscreen, 'dashboard-filter-action');
    dialog.setAttribute('aria-label', heading);
    dialog.addEventListener('close', () => {
      section.insertBefore(content, dialog);
      fullscreen.textContent = 'Vollbild';
      fullscreen.focus();
    });

    async function exportAs(format) {
      exporters.open = false;
      exportTitle.focus();
      if (!series?.points.length) return;
      try {
        const canvas = plot.querySelector('canvas');
        const chart = canvas && window.Chart?.getChart(canvas);
        const style = getComputedStyle(section);
        await window.TreehouseResearchChartExport.download(format, {
          ticker: stock.ticker,
          name: stock.name + ' · ' + heading,
          series: [series],
          charts: chart ? [chart] : [],
          background: style.getPropertyValue('--bg').trim(),
          foreground: style.color
        });
      } catch (_) {
        status.textContent = 'Export aktuell nicht verfügbar.';
      }
    }
    for (const format of ['csv', 'xlsx', 'png', 'pdf']) exportMenu.append(button(format.toUpperCase(), () => exportAs(format)));
    exporters.append(exportTitle, exportMenu);
    actions.append(button('Teilen', share, 'dashboard-filter-action'), exporters, fullscreen);
    toolbar.append(filters, actions);

    function metric(label, value, note) {
      const entry = el('div');
      entry.append(el('dt', '', label), el('dd', '', value));
      if (note) entry.append(el('dd', 'deep-research-muted deep-research-delta', note));
      return entry;
    }

    function paint() {
      const charting = window.TreehouseResearchCharting;
      const previousPlot = plot.querySelector('.research-chart-summary');
      if (previousPlot) charting?.dispose(previousPlot);
      const rows = projectedRows(report, state, stock);
      const growth = state.view === 'growth';
      const payment = state.period === 'payment';
      const actualPaymentDate = payment && report.paymentDates;
      const currency = report.currency;
      const amount = value => decimal.format(value) + ' ' + currency;
      const terms = { year: 'Nach Kalenderjahr', quarter: 'Nach Kalenderquartal', payment: 'Einzelne Ausschüttungen', rolling: 'Rollierende Summe je Monatsende' };
      description.textContent = [terms[state.period], growth ? 'Veränderung zum Vorjahr' : currency + ' je Aktie', actualPaymentDate ? 'Zahltag' : 'Ex-Tag'].join(' · ');
      if (rows.length && charting) {
        const name = growth ? 'Dividendenwachstum' : heading;
        series = { ticker: stock.ticker, label: name, currency, unit: growth ? 'percent' : 'per-share', type: 'bar', color: 1, points: rows };
        plot.replaceChildren(charting.summary(series, name + ' · ' + stock.name));
      } else {
        series = null;
        plot.replaceChildren(el('p', 'deep-research-muted research-dividend-empty', 'Für diese Auswahl liegen keine vergleichbaren Werte vor.'));
      }
      exporters.hidden = !series;
      const settled = report.events.filter(event => !event.special && event.date <= report.end && (!event.payDate || event.payDate <= report.end));
      const latest = settled.at(-1);
      const lastYear = report.coveredFrom <= yearsBefore(report.end, 1)
        ? sum(settled.filter(event => yearsBefore(report.end, 1) < event.date)) : null;
      const growth5y = stock.dividend_growth?.growth_periods?.['5y']?.rate_pct;
      stats.replaceChildren(...[
        latest && metric(latest.payDate ? 'Letzte Zahlung' : 'Letzte Ausschüttung', amount(latest.amount), dateFormat.format(new Date(latest.payDate ?? latest.date))),
        lastYear !== null && metric('Letzte 12 Monate', amount(lastYear)),
        report.nextPayment && metric('Nächste angekündigte Zahlung', amount(report.nextPayment.amount), dateFormat.format(new Date(report.nextPayment.payDate))),
        Number.isFinite(growth5y) && metric('5 Jahre Wachstum p. a.', percent.format(growth5y / 100), 'Rollierende 12 Monate nach Ex-Tag')
      ].filter(Boolean));
      footer.replaceChildren('Brutto · Aktuelle Aktien- bzw. ADS-Basis · Daten ab ' + dateFormat.format(new Date(report.events[0].date)) + ' · Stand ' + dateFormat.format(new Date(report.end)),
        report.source ? ' · ' : '', link('Quelle', report.source),
        report.supplementalSource ? ' · ' : '', link('Neuere Ex-Tage', report.supplementalSource));
    }

    content.replaceChildren(title, toolbar, description, plot, legend, stats, footer, status);
    section.append(dialog);
    paint();
  }

  function fromFinancials(stock, filing) {
    const history = filing?.dividendHistory;
    const end = filing?.financialsCheckedAt?.slice(0,10);
    if (!history || history.currency!==stock.currency || !isDate(end) || !Array.isArray(history.payments) ||
        !/^https:\/\/finance\.yahoo\.com\//.test(history.sourceUrl ?? '')) return null;
    const events = sortEvents(history.payments.map(([date,amount])=>({date,amount})).filter(row=>validEvent(row) && row.date<=end));
    const coveredFrom = events[0]?.date ?? end;
    return {events,end,coveredFrom,currency:history.currency,source:history.sourceUrl,confirmedEmpty:events.length===0};
  }

  function render(stock, filing) {
    const market = snapshotHistory(stock);
    const published = fromFinancials(stock,filing);
    const snapshot = published?.events.length>0 && (!market || published.coveredFrom<market.coveredFrom && published.end>=market.end) ? published : market ?? published;
    const isMicrosoft = stock.ticker === 'MSFT' && (filing?.isin ?? stock.isin ?? microsoftIsin) === microsoftIsin;
    if (!isMicrosoft && !snapshot?.events.length && !snapshot?.confirmedEmpty) return null;
    const heading = filing?.fund || snapshot?.accumulating ? 'Ausschüttung je Anteil' : 'Dividende je Aktie';
    const section = el('section', 'deep-research-module research-dividends');
    section.id = sectionId;
    const title = el('h3', '', heading);
    title.id = sectionId + '-title';
    section.setAttribute('aria-labelledby', title.id);
    const header = el('header', 'deep-research-module-head');
    const content = el('div', 'research-dividend-content');
    header.append(title);
    section.append(header, content);

    function present(report) {
      if (report?.events.length) drawChart(section, content, stock, report, heading);
      else content.replaceChildren(el('p', 'deep-research-muted', report?.accumulating ? 'Thesaurierende Anteilsklasse ohne Barausschüttung.'
        : report?.confirmedEmpty ? 'In der verfügbaren Historie sind keine Barausschüttungen gemeldet.' : 'Dividendenhistorie derzeit nicht verfügbar.'));
      if (location.hash === '#' + sectionId && sharedAnchor !== location.href) {
        sharedAnchor = location.href;
        queueMicrotask(() => section.scrollIntoView({ block: 'start' }));
      }
    }

    if (isMicrosoft) {
      microsoftArchive ??= fetch('/client/deep-research-msft-dividends.json')
        .then(response => response.ok ? response.json() : null).catch(() => null);
      content.append(el('p', 'deep-research-muted', 'Dividendenhistorie wird geladen …'));
      microsoftArchive.then(asset => {
        if (section.isConnected) present(issuerHistory(asset, snapshot));
      });
    } else present(snapshot);
    return section;
  }

  window.TreehouseResearchDividends = Object.freeze({ render });
})();
