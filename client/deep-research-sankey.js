(() => {
  'use strict';

  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const number = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const exact = new Intl.NumberFormat('de-DE');
  const el = (tag, className = '', text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svgEl = (tag, attributes = {}, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const compact = (value, withSign = false) => {
    const formatter = withSign ? signed : number;
    if (Math.abs(value) >= 1e9) return formatter.format(value / 1e9) + ' Mrd.';
    if (Math.abs(value) >= 1e6) return formatter.format(value / 1e6) + ' Mio.';
    return formatter.format(value);
  };
  const difference = (reported, components) => {
    const value = reported - components.reduce((total, component) => total + component, 0);
    return Math.abs(value) < Math.max(1, Math.abs(reported) * 1e-12) ? 0 : value;
  };

  function profit(row) {
    const { revenue, operatingIncome, incomeBeforeTax, netIncome } = row;
    if (![revenue, operatingIncome, incomeBeforeTax, netIncome].every(finite)) return null;
    const operatingCosts = [
      ['Umsatzkosten', row.costOfRevenue], ['Forschung & Entwicklung', row.researchAndDevelopment],
      ['Fulfillment', row.fulfillment], ['Technologie & Infrastruktur', row.technologyAndInfrastructure],
      ['Marketing & Vertrieb', row.marketingAndSales], ['Verwaltungskosten', row.generalAndAdministrative],
      ['Sonstige Betriebskosten', row.otherOperatingExpense]
    ];
    const costs = operatingCosts.filter(([, value]) => finite(value) && value >= 0);
    const residual = difference(revenue - operatingIncome, costs.map(([, value]) => value));
    if (residual || !costs.length) costs.push([costs.length ? 'Übrige Betriebskosten' : 'Betriebskosten', residual]);
    const other = incomeBeforeTax - operatingIncome, tax = incomeBeforeTax - netIncome;
    const taxLabel = row.equityMethodInvestment ? 'Steuern & Beteiligungsergebnis' : tax < 0 ? 'Steuergutschrift' : 'Ertragsteuern';
    const series = [
      { label: 'Umsatz', value: revenue, total: true },
      ...costs.map(([label, value]) => ({ label, value: -value })),
      { label: 'Betriebsergebnis', value: operatingIncome, total: true },
      { label: other < 0 ? 'Sonstige Aufwendungen' : 'Sonstige Erträge', value: other },
      { label: 'Ergebnis vor Steuern', value: incomeBeforeTax, total: true },
      { label: taxLabel, value: -tax },
      { label: 'Nettogewinn', value: netIncome, total: true }
    ];
    const stages = [revenue, operatingIncome, incomeBeforeTax, netIncome];
    if (stages.some(value => value < 0) || costs.some(([, value]) => value < 0)) return { series };
    const columns = [
      [{ id: 'revenue', label: 'Umsatz', value: revenue }],
      [{ id: 'op', label: 'Betriebsergebnis', value: operatingIncome }, ...costs.map(([label, value], i) => ({ id: 'cost' + i, label, value, tone: 'out' }))],
      [{ id: 'pretax', label: 'Ergebnis vor Steuern', value: incomeBeforeTax }],
      [{ id: 'net', label: 'Nettogewinn', value: netIncome, tone: 'result' }]
    ];
    const links = [
      ['revenue', 'op', operatingIncome],
      ...costs.map(([, value], i) => ['revenue', 'cost' + i, value, 'out']),
      ['op', 'pretax', Math.min(operatingIncome, incomeBeforeTax)],
      ['pretax', 'net', Math.min(incomeBeforeTax, netIncome), 'result']
    ];
    if (other > 0) {
      columns[1].splice(1, 0, { id: 'other', label: 'Sonstige Erträge', value: other });
      links.push(['other', 'pretax', other]);
    } else if (other < 0) {
      columns[2].push({ id: 'other', label: 'Sonstige Aufwendungen', value: -other, tone: 'out' });
      links.push(['op', 'other', -other, 'out']);
    }
    if (tax > 0) {
      columns[3].push({ id: 'tax', label: taxLabel, value: tax, tone: 'out' });
      links.push(['pretax', 'tax', tax, 'out']);
    } else if (tax < 0) {
      columns[2].push({ id: 'tax', label: taxLabel, value: -tax });
      links.push(['tax', 'net', -tax, 'result']);
    }
    return { columns, links, series };
  }

  function cashFlow(row, subtractFinanceLeases) {
    const { netIncome, operatingCashFlow, capitalExpenditures, financeLeasePrincipal } = row;
    if (![netIncome, operatingCashFlow, capitalExpenditures].every(finite)) return null;
    const adjustments = [
      ['Abschreibungen', row.depreciationAndAmortization], ['Aktienbasierte Vergütung', row.stockBasedCompensation]
    ].filter(([, value]) => finite(value));
    const rest = difference(operatingCashFlow - netIncome, adjustments.map(([, value]) => value));
    adjustments.push(['Übrige Überleitungen', rest]);
    const hasDisposals = finite(row.propertyAndEquipmentProceeds);
    const deductions = hasDisposals
      ? [['Nettoinvestitionen in Sachanlagen', capitalExpenditures - row.propertyAndEquipmentProceeds]]
      : [['Investitionen', capitalExpenditures]];
    const subtractLeasePrincipal = subtractFinanceLeases && !hasDisposals && finite(financeLeasePrincipal);
    if (subtractLeasePrincipal) deductions.push(['Tilgung von Finanzierungsleasing', financeLeasePrincipal]);
    const freeCashFlow = operatingCashFlow - deductions.reduce((total, [, value]) => total + value, 0);
    const freeCashFlowLabel = hasDisposals ? 'Freier Cashflow laut Unternehmen'
      : subtractLeasePrincipal ? 'Freier Cashflow' : 'Freier Cashflow vor Leasingtilgung';
    const series = [
      { label: 'Nettogewinn', value: netIncome, total: true },
      ...adjustments.map(([label, value]) => ({ label, value })),
      { label: 'Operativer Cashflow', value: operatingCashFlow, total: true },
      ...deductions.map(([label, value]) => ({ label, value: -value })),
      { label: freeCashFlowLabel, value: freeCashFlow, total: true }
    ];
    if ([netIncome, operatingCashFlow, ...deductions.map(([, value]) => value)].some(value => value < 0)) return { series };
    const positive = adjustments.map(([label, value], i) => ({ id: 'adjustment' + i, label, value })).filter(({ value }) => value > 0);
    const negative = adjustments.map(([label, value], i) => ({ id: 'adjustment' + i, label, value: -value, tone: 'out' })).filter(({ value }) => value > 0);
    const beforeDeductions = netIncome + positive.reduce((sum, { value }) => sum + value, 0);
    const columns = [
      [{ id: 'net', label: 'Nettogewinn', value: netIncome }, ...positive],
      [{ id: 'adjusted', label: 'Vor negativen Überleitungen', value: beforeDeductions }],
      [{ id: 'ocf', label: 'Operativer Cashflow', value: operatingCashFlow }, ...negative],
      [{ id: 'fcf', label: freeCashFlowLabel, value: freeCashFlow, tone: 'result' }, ...deductions.map(([label, value], i) => ({ id: 'deduction' + i, label, value, tone: 'out' }))]
    ];
    const links = [
      ['net', 'adjusted', netIncome], ...positive.map(({ id, value }) => [id, 'adjusted', value]),
      ['adjusted', 'ocf', operatingCashFlow], ...negative.map(({ id, value }) => ['adjusted', id, value, 'out']),
      ['ocf', 'fcf', freeCashFlow, 'result'], ...deductions.map(([, value], i) => ['ocf', 'deduction' + i, value, 'out'])
    ];
    if (!negative.length) {
      columns.splice(1, 1);
      links.splice(0, positive.length + 2, ['net', 'ocf', netIncome], ...positive.map(({ id, value }) => [id, 'ocf', value]));
    }
    if (freeCashFlow < 0) {
      const spending = operatingCashFlow - freeCashFlow;
      columns[columns.length - 1] = [{ id: 'spending', label: subtractLeasePrincipal ? 'Investitionen & Leasingtilgung' : 'Nettoinvestitionen', value: spending, tone: 'out' }];
      columns.at(-2).push({ id: 'gap', label: 'Negativer freier Cashflow', value: -freeCashFlow, tone: 'out' });
      links.splice(links.findIndex(([source]) => source === 'ocf'), deductions.length + 1,
        ['ocf', 'spending', operatingCashFlow, 'out'], ['gap', 'spending', -freeCashFlow, 'out']);
    }
    return { columns, links, series };
  }

  const WIDTH = 1000, HEIGHT = 370, INSET = 24, GAP = 22;
  function title(svg, label) { svg.append(svgEl('title', {}, label)); }
  function chart(label, height = HEIGHT) {
    const viewport = el('div', 'research-flow-plot');
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', label);
    const svg = svgEl('svg', { viewBox: `0 0 ${WIDTH} ${height}`, role: 'img', 'aria-label': label });
    title(svg, label);
    viewport.append(svg);
    return { viewport, svg };
  }
  function flowLabel(svg, name, value, x, y, anchor = 'start') {
    const label = svgEl('text', { x, y, 'text-anchor': anchor, class: 'research-flow-label' });
    label.append(svgEl('tspan', { x }, name), svgEl('tspan', { x, dy: 17, class: 'research-flow-number' }, compact(value)));
    svg.append(label);
  }
  function sankey(model, label) {
    const { viewport, svg } = chart(label);
    const columns = model.columns.map(column => column.filter(node => node.value > 0));
    const totals = columns.map(column => column.reduce((total, node) => total + node.value, 0));
    const scale = Math.min(...columns.map((column, i) => (
      HEIGHT - 2 * INSET - Math.max(0, column.length - 1) * GAP
    ) / (totals[i] || 1)));
    const points = new Map();
    columns.forEach((column, i) => {
      const x = 28 + i * (WIDTH - 60) / (columns.length - 1);
      let y = (HEIGHT - totals[i] * scale - (column.length - 1) * GAP) / 2;
      for (const item of column) {
        const h = item.value * scale;
        points.set(item.id, { ...item, x, y, h, start: y, end: y });
        y += h + GAP;
      }
    });
    const layers = model.links.filter(([, , value]) => value > 0);
    layers.sort(([a, b], [c, d]) => points.get(a).y - points.get(c).y || points.get(b).y - points.get(d).y);
    for (const [source, target, value, tone = 'flow'] of layers) {
      const a = points.get(source), b = points.get(target), h = value * scale;
      const start = a.start, end = b.end, x = a.x + 7, middle = (x + b.x) / 2;
      const path = svgEl('path', {
        d: `M${x} ${start} C${middle} ${start} ${middle} ${end} ${b.x} ${end} v${h} C${middle} ${end + h} ${middle} ${start + h} ${x} ${start + h} Z`,
        'data-tone': tone, class: 'research-flow-ribbon'
      });
      title(path, `${a.label} → ${b.label} · ${compact(value)}`);
      svg.append(path);
      a.start += h;
      b.end += h;
    }
    columns.forEach((column, i) => {
      const items = column.map(item => points.get(item.id));
      const labels = [];
      for (const item of items) labels.push(Math.max(item.y + item.h / 2 - 3, (labels.at(-1) ?? -16) + 32, 18));
      if (labels.length) labels[labels.length - 1] = Math.min(labels.at(-1), HEIGHT - 23);
      for (let j = labels.length - 2; j >= 0; j--) labels[j] = Math.min(labels[j], labels[j + 1] - 32);
      items.forEach((item, index) => {
        const { x, y, h, tone, label: name, value } = item;
        svg.append(svgEl('rect', { x, y, width: 7, height: h, rx: 1, 'data-tone': tone || 'flow', class: 'research-flow-node' }));
        const right = i === columns.length - 1;
        flowLabel(svg, name, value, right ? x - 10 : x + 12, labels[index], right ? 'end' : 'start');
      });
    });
    return viewport;
  }

  function waterfall(series, label) {
    const { viewport, svg } = chart(label);
    let running = 0;
    const steps = series.filter(item => item.total || item.value !== 0).map(item => {
      const start = item.total ? 0 : running;
      running = item.total ? item.value : running + item.value;
      return { ...item, start, end: running };
    });
    const maximum = Math.max(0, ...steps.flatMap(({ start, end }) => [start, end]));
    const minimum = Math.min(0, ...steps.flatMap(({ start, end }) => [start, end]));
    const span = (maximum - minimum) || 1;
    const y = value => 22 + (maximum - value) * (HEIGHT - 92) / span;
    const stepWidth = (WIDTH - 48) / steps.length;
    const barWidth = Math.min(48, stepWidth * .42);
    svg.append(svgEl('line', { x1: 18, x2: WIDTH - 18, y1: y(0), y2: y(0), class: 'research-flow-connector' }));
    steps.forEach((step, index) => {
      const x = 24 + stepWidth * (index + .5);
      if (index < steps.length - 1) svg.append(svgEl('line', {
        x1: x + barWidth / 2, x2: x + stepWidth - barWidth / 2, y1: y(step.end), y2: y(step.end), class: 'research-flow-connector'
      }));
      const tone = step.total ? 'result' : step.value < 0 ? 'out' : 'flow';
      const bar = svgEl('rect', {
        x: x - barWidth / 2, y: Math.min(y(step.start), y(step.end)), width: barWidth,
        height: Math.max(1, Math.abs(y(step.start) - y(step.end))), rx: 2, 'data-tone': tone, class: 'research-flow-node'
      });
      title(bar, `${step.label} · ${compact(step.value, !step.total)}`);
      svg.append(bar);
      const caption = svgEl('text', { x, y: HEIGHT - 47, 'text-anchor': 'middle', class: 'research-flow-waterfall-caption' });
      const words = step.label.split(' ');
      const lines = [''];
      for (const word of words) {
        if (lines.at(-1).length + word.length > 17 && lines.at(-1)) lines.push(word);
        else lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + word;
      }
      lines.forEach((line, i) => caption.append(svgEl('tspan', { x, dy: i === 0 ? 0 : 13 }, line)));
      caption.append(svgEl('tspan', { x, y: HEIGHT - 4, class: 'research-flow-number' }, compact(step.value, !step.total)));
      svg.append(caption);
    });
    return viewport;
  }

  function control(label, options, selected, onChange) {
    const row = el('div', 'research-flow-field');
    const caption = el('span', 'research-flow-caption', label);
    const group = el('div', 'dashboard-toggle-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const option of options) {
      const button = el('button', '', option);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(option === selected));
      button.addEventListener('click', () => {
        for (const candidate of group.children) candidate.setAttribute('aria-pressed', String(candidate === button));
        onChange(option);
      });
      group.append(button);
    }
    row.append(caption, group);
    return row;
  }

  function valuesTable(series, currency) {
    const details = el('details', 'research-flow-values');
    details.append(el('summary', '', 'Werte anzeigen'));
    const list = el('dl');
    for (const { label, value, total } of series) {
      const row = el('div');
      if (total) row.dataset.total = 'true';
      row.append(el('dt', '', label), el('dd', '', exact.format(value) + ' ' + currency));
      list.append(row);
    }
    details.append(list);
    return details;
  }

  function render({ years = [], quarters = [], currency, initialPeriod, interimLabel = 'Quartal', subtractFinanceLeases = true }) {
    const root = el('div', 'research-flow');
    const toolBar = el('div', 'research-flow-controls');
    const figure = el('div', 'research-flow-content');
    const name = row => String(row.period ?? row.year);
    const models = { Gewinn: profit, Cashflow: row => cashFlow(row,subtractFinanceLeases) };
    const periodRows = {
      Jahr: [...years].sort((a, b) => a.year - b.year),
      [interimLabel]: [...quarters].sort((a, b) => String(a.periodEnd ?? '').localeCompare(String(b.periodEnd ?? '')))
    };
    const selected = {
      metric: 'Gewinn', form: 'Sankey',
      frequency: periodRows[interimLabel].some(row => name(row) === initialPeriod) ? interimLabel : 'Jahr',
      Jahr: initialPeriod, [interimLabel]: initialPeriod
    };
    const frequencyOptions = Object.keys(periodRows).filter(key => periodRows[key].length);
    const periodLabel = el('label', 'research-flow-field');
    const choosePeriod = el('select', 'research-flow-select');
    periodLabel.append(el('span', 'research-flow-caption', 'Berichtsperiode'), choosePeriod);
    const draw = () => {
      const row = periodRows[selected.frequency].find(item => name(item) === selected[selected.frequency]);
      const model = row && models[selected.metric](row);
      if (!model) {
        figure.replaceChildren(el('p', 'research-flow-caption', 'Für diese Periode fehlen Daten zum ausgewählten Fluss.'));
        return;
      }
      const label = `${selected.metric} · ${name(row)} · ${currency}`;
      const graphic = selected.form === 'Sankey' && model.columns ? sankey(model, label) : waterfall(model.series, label);
      figure.replaceChildren(graphic, valuesTable(model.series, currency));
    };
    const updatePeriods = () => {
      const options = [...periodRows[selected.frequency]].reverse();
      choosePeriod.replaceChildren(...options.map(row => {
        const option = el('option', '', name(row));
        option.value = name(row);
        return option;
      }));
      if (!options.some(row => name(row) === selected[selected.frequency])) selected[selected.frequency] = options[0] && name(options[0]);
      if (selected[selected.frequency]) choosePeriod.value = selected[selected.frequency];
      draw();
    };
    if (!periodRows[selected.frequency].length && frequencyOptions.length) selected.frequency = frequencyOptions[0];
    choosePeriod.addEventListener('change', () => { selected[selected.frequency] = choosePeriod.value; draw(); });
    toolBar.append(control('Rechnung', Object.keys(models), selected.metric, value => { selected.metric = value; draw(); }));
    toolBar.append(control('Darstellung', ['Sankey', 'Wasserfall'], selected.form, value => { selected.form = value; draw(); }));
    if (frequencyOptions.length > 1) toolBar.append(control('Zeitraum', frequencyOptions, selected.frequency, value => {
      selected.frequency = value;
      updatePeriods();
    }));
    toolBar.append(periodLabel);
    root.append(toolBar, figure);
    updatePeriods();
    return root;
  }

  window.TreehouseResearchSankey = { render };
})();
