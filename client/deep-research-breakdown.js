(() => {
  'use strict';

  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const decimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const change = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const defaultSegmentColors = [
    'var(--teal, #a3d8c8)', 'var(--chart-reference, #a6bfe0)', 'var(--amber, #edc388)', '#c6b8db'
  ];
  const segmentColor = index => `var(--revenue-palette-${index % 10 + 1}, ${defaultSegmentColors[index % defaultSegmentColors.length]})`;
  const translatedNames = new Map([
    ['Advertising', 'Werbung'], ['Family of Apps other revenue', 'Sonstiger Umsatz von Family of Apps'],
    ['United States and Canada', 'USA und Kanada'], ['Europe', 'Europa'],
    ['Asia-Pacific', 'Asien-Pazifik'], ['Rest of World', 'Übrige Welt']
  ]);
  const rowName = row => translatedNames.get(row.name) ?? row.name;
  const amount = value => {
    if (!finite(value)) return '—';
    if (Math.abs(value) >= 1e9) return decimal.format(value / 1e9) + ' Mrd.';
    return decimal.format(value / 1e6) + ' Mio.';
  };
  const percentage = value => finite(value) ? decimal.format(value) + ' %' : '—';

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function control(label, onClick) {
    const button = element('button', '', label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  function compareTable(rows, context) {
    const { year, currency, total, title, selectRow } = context;
    const viewport = element('div', 'deep-research-table-scroll');
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', title + ', Geschäftsjahr ' + year);
    viewport.tabIndex = 0;
    const table = element('table', 'deep-research-revenue-table');
    const head = element('thead');
    const header = element('tr');
    for (const column of ['Geschäftsjahr ' + year, 'Anteil', currency, 'ggü. Vorjahr']) {
      const th = element('th', '', column);
      th.scope = 'col';
      header.append(th);
    }
    head.append(header);
    const body = element('tbody');
    for (const [index, row] of rows.entries()) {
      const value = row.values?.[year];
      const previous = row.values?.[year - 1];
      const share = finite(value) && finite(total) && total > 0 ? 100 * value / total : null;
      const growth = finite(value) && finite(previous) && previous > 0 ? 100 * (value - previous) / previous : null;
      const tr = element('tr');
      const label = element('th');
      label.scope = 'row';
      if (selectRow) {
        const rowDetails = control(rowName(row), () => selectRow(index));
        rowDetails.className = 'deep-research-revenue-row-details';
        rowDetails.setAttribute('aria-haspopup', 'dialog');
        label.append(rowDetails);
      } else label.textContent = rowName(row);
      const comparison = element('td', 'deep-research-revenue-share');
      comparison.append(element('span', '', percentage(share)));
      if (finite(share)) {
        const track = element('span', 'deep-research-share-track');
        const fill = element('span');
        fill.style.inlineSize = Math.max(0, Math.min(100, share)) + '%';
        fill.style.setProperty('--revenue-series-color', segmentColor(index));
        track.setAttribute('aria-hidden', 'true');
        track.append(fill);
        comparison.append(track);
      }
      tr.append(label, comparison, element('td', '', amount(value)), element('td', '', finite(growth) ? change.format(growth) + ' %' : '—'));
      body.append(tr);
    }
    table.append(head, body);
    viewport.append(table);
    return viewport;
  }

  function render({ rows, years, currency, title, detail, options }) {
    const dataSets = options?.length ? options : [{ rows }];
    const periods = years.filter(item => Number.isInteger(item.year) &&
      dataSets.some(set=>set.rows.some(row=>finite(row.values?.[item.year])))).sort((a, b) => a.year - b.year);
    const section = element('div', 'deep-research-revenue');
    if (!periods.length) return section;
    let selectedSet = 0;
    let activeYear = periods.at(-1).year;
    let visibleRows = new Set(dataSets[0].rows.keys());

    const toolbar = element('div', 'deep-research-revenue-controls');
    const variants = element('div', 'dashboard-toggle-group');
    variants.setAttribute('role', 'group');
    variants.setAttribute('aria-label', 'Umsatzaufteilung');
    const variantButtons = dataSets.map((item, index) => control(item.label, () => {
      if (selectedSet === index) return;
      selectedSet = index;
      visibleRows = new Set(item.rows.keys());
      updateSet();
    }));
    if (dataSets.length > 1) toolbar.append(variants);
    variants.append(...variantButtons);
    const enlarge = control('Grafik vergrößern', () => openDetail(activeYear));
    enlarge.className = 'deep-research-action';
    enlarge.setAttribute('aria-haspopup', 'dialog');
    toolbar.append(enlarge);

    function openDetail(year, selectedRow) {
      const modal = element('dialog','deep-research-region-detail');
      const rows = dataSets[selectedSet].rows;
      const heading = element('h3','',(rows[selectedRow] ? rowName(rows[selectedRow]) : title) + ' · ' + year);
      heading.id = 'research-revenue-detail-title';
      modal.setAttribute('aria-labelledby',heading.id);
      const header = element('header');
      const close = control('Schließen',()=>modal.close());
      close.className = 'deep-research-action';
      header.append(heading,close);
      const total = periods.find(item=>item.year===year)?.revenue;
      const chart = element('div','deep-research-region-bars');
      for (const [index,row] of rows.entries()) {
        const value = row.values?.[year];
        if (!finite(value)) continue;
        const share = finite(total) && total > 0 ? 100*value/total : null;
        const barRow = element('div',index === selectedRow ? 'is-selected' : '');
        const track = element('span','deep-research-region-track');
        const fill = element('span');
        fill.style.inlineSize = Math.max(0, Math.min(100,share ?? 0)) + '%';
        fill.style.background = segmentColor(index);
        track.setAttribute('aria-hidden','true');
        track.append(fill);
        barRow.append(element('strong','',rowName(row)),element('span','',amount(value) + ' ' + currency),track,element('span','',percentage(share)));
        chart.append(barRow);
      }
      modal.append(header,chart,compareTable(rows,{year,currency,total,title}));
      modal.addEventListener('close',()=>modal.remove(),{once:true});
      section.append(modal);
      modal.showModal();
    }

    const classification = element('p', 'deep-research-revenue-detail');
    const legend = element('div', 'dashboard-toggle-group deep-research-revenue-legend');
    legend.setAttribute('role', 'group');
    legend.setAttribute('aria-label', 'Reihen im Diagramm ein- oder ausblenden');
    const chart = element('div', 'deep-research-revenue-chart');
    chart.setAttribute('role', 'group');
    chart.setAttribute('aria-label', 'Umsatzvergleich nach Geschäftsjahr');
    chart.style.gridTemplateColumns = `repeat(${periods.length}, minmax(44px, 1fr))`;
    const yearsGroup = element('div', 'dashboard-toggle-group deep-research-revenue-years');
    yearsGroup.setAttribute('role', 'group');
    yearsGroup.setAttribute('aria-label', 'Geschäftsjahr');
    const yearButtons = periods.map(({ year }) => control(String(year), () => updateYear(year)));
    yearsGroup.append(...yearButtons);
    const tableHost = element('div', 'deep-research-revenue-results');
    tableHost.setAttribute('aria-live', 'polite');
    const layout = element('div', 'deep-research-revenue-layout');
    const visualPane = element('div', 'deep-research-revenue-pane');
    const tablePane = element('div', 'deep-research-revenue-pane');
    visualPane.append(chart, legend);
    tablePane.append(yearsGroup, tableHost);
    layout.append(visualPane, tablePane);
    section.append(toolbar, classification, layout);

    function updateChart() {
      const data = dataSets[selectedSet].rows;
      const max = Math.max(1, ...periods.map(({ year }) => data.reduce((sum, row) => {
        const value = row.values?.[year];
        return finite(value) && value > 0 ? sum + value : sum;
      }, 0)));
      chart.replaceChildren(...periods.map(({ year }) => {
        const column = control('', event => {
          updateYear(year);
          const row = event.target.closest('.deep-research-revenue-slice')?.dataset.row;
          openDetail(year, row === undefined ? undefined : Number(row));
        });
        column.className = 'deep-research-revenue-column';
        column.setAttribute('aria-pressed', String(year === activeYear));
        column.setAttribute('aria-haspopup', 'dialog');
        const stack = element('span', 'deep-research-revenue-stack');
        stack.setAttribute('aria-hidden', 'true');
        let visibleTotal = 0;
        data.forEach((row, index) => {
          const value = row.values?.[year];
          if (!finite(value) || !visibleRows.has(index)) return;
          visibleTotal += value;
          if (value <= 0) return;
          const slice = element('span', 'deep-research-revenue-slice');
          slice.dataset.row = String(index);
          slice.style.blockSize = value / max * 100 + '%';
          slice.style.setProperty('--revenue-series-color', segmentColor(index));
          slice.title = rowName(row) + ' · ' + amount(value) + ' ' + currency;
          stack.append(slice);
        });
        const sum = visibleRows.size ? amount(visibleTotal) : '—';
        column.setAttribute('aria-label', 'Geschäftsjahr ' + year + ', ' + sum + (visibleRows.size ? ' ' + currency : ''));
        column.append(element('span', 'deep-research-revenue-plot-value', sum), stack, element('span', 'deep-research-revenue-plot-year', String(year)));
        return column;
      }));
    }

    function updateTable() {
      const year = activeYear;
      const total = periods.find(item => item.year === year)?.revenue;
      yearButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(periods[index].year === year)));
      tableHost.replaceChildren(compareTable(dataSets[selectedSet].rows, {
        year, currency, total, title, selectRow: index => openDetail(year, index)
      }));
    }

    function updateYear(year) {
      if (year === activeYear) return;
      activeYear = year;
      for (const [index, column] of Array.from(chart.children).entries()) {
        column.setAttribute('aria-pressed', String(periods[index].year === year));
      }
      updateTable();
    }

    function updateSet() {
      variantButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(selectedSet === index)));
      const dataSet = dataSets[selectedSet];
      classification.textContent = dataSet.detail ?? '';
      classification.hidden = !dataSet.detail;
      legend.replaceChildren(...dataSet.rows.map((row, index) => {
        const button = control(rowName(row), () => {
          if (visibleRows.has(index)) visibleRows.delete(index);
          else visibleRows.add(index);
          button.setAttribute('aria-pressed', String(visibleRows.has(index)));
          updateChart();
        });
        button.style.setProperty('--revenue-series-color', segmentColor(index));
        button.setAttribute('aria-pressed', 'true');
        return button;
      }));
      updateChart();
      updateTable();
    }

    if (detail) {
      const notes = element('details', 'deep-research-revenue-note');
      notes.append(element('summary', '', 'Datengrundlage'), element('p', '', detail));
      section.append(notes);
    }
    updateSet();
    return section;
  }

  window.TreehouseResearchBreakdown = { render };
})();
