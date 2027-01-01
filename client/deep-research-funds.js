(() => {
  'use strict';

  const ISSUER_SNAPSHOT = '/client/etf-qdve-research.json';
  const QDVE = 'IE00B3WJKG14';
  const number = Number.isFinite;
  const dayMs = 86400000;
  const periods = [['1 Monat', 1], ['3 Monate', 3], ['6 Monate', 6], ['1 Jahr', 12],
    ['3 Jahre', 36], ['5 Jahre', 60], ['10 Jahre', 120]];
  const indexes = {sp500: ['S&P 500', 'SXR8.DE'], nasdaq: ['Nasdaq-100', 'SXRV.DE'], world: ['MSCI World', 'EUNL.DE']};
  const nf = new Intl.NumberFormat('de-DE', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const percent = value => number(value) ? nf.format(value) + ' %' : '—';
  const multiple = value => number(value) && value > 0 ? nf.format(value) + '×' : '—';
  const usable = value => value?.version === 1 && value.isin === QDVE && value.holdings?.length && value.navReturn?.length;
  let issuerFallback, benchmarks;

  function snapshot(stock) {
    if (stock.ticker !== 'QDVE.DE') return Promise.resolve(null);
    if (usable(stock.etf_research)) return Promise.resolve(stock.etf_research);
    issuerFallback ??= fetch(ISSUER_SNAPSHOT)
      .then(response => response.ok ? response.json() : null)
      .then(data => usable(data) ? data : null).catch(() => null);
    return issuerFallback;
  }

  function shifted(day, months) {
    const date = new Date(day + 'T00:00:00Z');
    const original = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - months);
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(original, last));
    return date.toISOString().slice(0, 10);
  }

  function changes(rows, months) {
    const end = rows.at(-1);
    if (!end) return null;
    const target = shifted(end[0], months);
    const start = rows.findLast(([date]) => date <= target);
    if (!start || (Date.parse(target) - Date.parse(start[0])) / dayMs > 8) return null;
    const years = (Date.parse(end[0]) - Date.parse(start[0])) / (365.2425 * dayMs);
    const factor = end[1] / start[1];
    return {start: start[0], end: end[0], absolute: (factor - 1) * 100,
      annual: (factor ** (1 / years) - 1) * 100};
  }

  function sharedSeries(left, right) {
    const map = new Map(right);
    const joined = left.filter(([date]) => map.has(date));
    return [joined, joined.map(([date]) => [date, map.get(date)])];
  }

  function monthlyReturns(rows) {
    const closes = new Map();
    for (const [date, value] of rows) closes.set(date.slice(0, 7), value);
    const years = new Map();
    for (const [month, close] of closes) {
      const current = new Date(month + '-01T00:00:00Z');
      const prior = closes.get(shifted(month + '-01', 1).slice(0, 7));
      if (!number(prior) || prior <= 0) continue;
      const year = month.slice(0, 4);
      if (!years.has(year)) years.set(year, Array(12).fill(null));
      years.get(year)[current.getUTCMonth()] = (close / prior - 1) * 100;
    }
    return [...years].reverse();
  }

  function equityMetrics(holding, stock) {
    const item = stock?.fund_lookthrough;
    if (holding.assetClass !== 'Equity') return {};
    const verified = item?.isin === holding.isin && item.currency === holding.currency;
    const eps = verified && number(item.eps) ? item.eps : null;
    const pe = eps > 0 && holding.unitPrice > 0 ? holding.unitPrice / eps
      : verified && item.pe > 0 ? item.pe
      : ['live', 'previous'].includes(stock?.field_sources?.current_pe) && stock.current_pe > 0 ? stock.current_pe : null;
    const roe = verified && number(item.roe) ? item.roe * 100
      : ['live', 'previous'].includes(stock?.field_sources?.roe) ? stock.roe : null;
    return {pe, roe, eps, asOf: verified ? item.asOf : stock?.field_updated_at?.current_pe,
      marketCap: verified ? item.marketCap : null, growth: verified && number(item.earningsGrowth) ? item.earningsGrowth * 100 : null,
      imputedProfit: number(eps) && number(holding.units) ? holding.units * eps : null};
  }

  function holdingSummary(holdings) {
    const equity = holdings.filter(row => row.assetClass === 'Equity');
    const sum = (rows, key) => rows.reduce((total, row) => total + (number(row[key]) ? row[key] : 0), 0);
    const divisor = equity.filter(row => number(row.imputedProfit));
    const profits = sum(divisor, 'imputedProfit');
    const top = [...equity].sort((a, b) => b.weight - a.weight);
    const middle = Math.floor(top.length / 2);
    const median = top.length % 2 ? top[middle]?.weight : (top[middle - 1]?.weight + top[middle]?.weight) / 2;
    const squaredWeight = equity.reduce((total, row) => total + row.weight ** 2, 0);
    return {equity, top, profits, profitWeight: sum(divisor, 'weight'),
      topOne: top[0]?.weight ?? null, topTen: sum(top.slice(0, 10), 'weight'), median,
      effectivePositions: squaredWeight > 0 ? sum(equity, 'weight') ** 2 / squaredWeight : null};
  }

  const bands = [
    {label:'Unter 15×', test:r => r.pe > 0 && r.pe < 15},
    {label:'15× bis unter 20×', test:r => r.pe >= 15 && r.pe < 20},
    {label:'20× bis einschließlich 30×', test:r => r.pe >= 20 && r.pe <= 30},
    {label:'Über 30×', test:r => r.pe > 30},
    {label:'Kein positiver Gewinn', test:r => number(r.eps) && r.eps <= 0},
    {label:'Ohne bestätigtes KGV', test:() => true},
  ];

  function valuationBuckets(equities) {
    const totals = Array(bands.length).fill(0);
    for (const row of equities) {
      const index = number(row.eps) && row.eps <= 0 ? 4 : bands.findIndex(band => band.test(row));
      totals[index] += row.weight;
    }
    return bands.map((band, index) => [band.label, totals[index]]);
  }

  function bar(el, value, max = 100) {
    if (!number(value)) return '—';
    const wrap = el('span', 'fund-weight', percent(value));
    const track = el('span', 'fund-weight-track');
    track.setAttribute('aria-hidden', 'true');
    const fill = el('span');
    fill.style.width = Math.min(100, 100 * Math.abs(value) / max) + '%';
    fill.classList.toggle('is-negative', value < 0);
    track.append(fill); wrap.append(track);
    return wrap;
  }

  function aggregate(rows, key) {
    const totals = new Map();
    for (const row of rows) {
      const name = row[key] || 'Nicht zugeordnet';
      totals.set(name, (totals.get(name) ?? 0) + row.weight);
    }
    return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  function renderHoldings(fund, stock, tools) {
    const {el, panel, table, definition, amount, reportDate, sourceLink, resolveHolding, openHolding, holdingName, logoFor} = tools;
    const section = panel('fund-holdings', 'Positionen', fund ? reportDate(fund.holdingsAsOf) : '');
    if (!fund) {
      section.append(el('p', 'deep-research-muted', 'Für diesen Fonds liegt keine vollständige, geprüfte Positionsliste vor.'));
      return [section];
    }
    const holdings = fund.holdings.map(row => {
      const linkedStock = resolveHolding(row);
      return {...row, linkedStock, ...equityMetrics(row, linkedStock)};
    });
    const summary = holdingSummary(holdings);
    const metrics = el('dl', 'deep-research-metrics');
    definition(metrics, 'Aktien / alle Zeilen', summary.equity.length + ' / ' + holdings.length);
    definition(metrics, 'Größte Position', percent(summary.topOne));
    definition(metrics, 'Top 10', percent(summary.topTen));
    definition(metrics, 'Mittlere Position (Median)', percent(summary.median));
    definition(metrics, 'Effektiv gleich große Positionen', number(summary.effectivePositions) ? nf.format(summary.effectivePositions) : '—',
      'Aus der Konzentration der Aktiengewichte berechnet');
    definition(metrics, 'Fondsvermögen', amount(fund.netAssets, fund.currency, true), reportDate(fund.netAssetsAsOf));
    section.append(metrics);

    const filter = el('input', 'search fund-holding-query');
    filter.type = 'search';
    filter.placeholder = 'Name, Symbol oder ISIN';
    filter.setAttribute('aria-label', 'Positionen durchsuchen');
    const controls = el('div', 'fund-controls');
    const more = el('button', 'future-action', 'Alle Positionen anzeigen');
    more.type = 'button';
    more.setAttribute('aria-expanded', 'false');
    controls.append(filter, more);
    const list = el('div');
    list.id = 'fund-holding-list';
    more.setAttribute('aria-controls', list.id);
    const count = el('p', 'deep-research-muted');
    count.setAttribute('aria-live', 'polite');
    section.append(controls, count, list);
    const profitShare = row => number(row.imputedProfit) && summary.profits > 0
      ? row.imputedProfit / summary.profits * 100 : null;
    const maxWeight = Math.max(1, ...holdings.map(row => Math.abs(row.weight)));
    const maxProfit = Math.max(1, ...holdings.map(row => Math.abs(profitShare(row) ?? 0)));
    let all = false;
    function draw() {
      const query = filter.value.trim().toLocaleLowerCase('de');
      const matched = holdings.filter(row => !query ||
        [row.name, row.ticker, row.isin, row.sector, row.country].some(value => value?.toLocaleLowerCase('de').includes(query)));
      const visible = all ? matched : matched.slice(0, 10);
      const rows = visible.map(row => {
        const name = el('span', 'fund-holding-name');
        const text = el('span', 'fund-holding-identity');
        const caption = holdingName(row);
        if (row.linkedStock) {
          const link = el('button', 'fund-holding-link');
          link.type = 'button';
          link.addEventListener('click', () => openHolding(row.linkedStock));
          text.append(el('span', '', caption), el('small', 'deep-research-muted',
            [row.ticker, row.isin].filter(Boolean).join(' · ')));
          link.append(logoFor(row.linkedStock), text);
          name.append(link);
        } else {
          text.append(el('span', '', caption));
          if (row.ticker) text.append(el('small', 'deep-research-muted', row.ticker));
          name.append(text);
        }
        const growth = el('span', '', percent(row.growth));
        if (row.asOf) growth.title = 'Abgerufen am ' + reportDate(row.asOf.slice(0, 10));
        return [name, bar(el, row.weight, maxWeight), growth,
          amount(row.marketCap, 'USD', true), bar(el, profitShare(row), maxProfit)];
      });
      const tab = rows.length ? table(['Position','Gewicht','Gewinnwachstum','Börsenwert','Anteil am Gewinn'],
        rows, 'Fondspositionen') : el('p', 'deep-research-muted', 'Keine passenden Positionen.');
      tab.classList.add('fund-holding-table');
      list.replaceChildren(tab);
      more.hidden = matched.length <= 10;
      more.textContent = all ? 'Weniger Positionen anzeigen' : 'Alle ' + matched.length + ' Positionen anzeigen';
      more.setAttribute('aria-expanded', String(all));
      count.textContent = visible.length + ' von ' + matched.length + ' Zeilen';
    }
    filter.addEventListener('input', draw);
    more.addEventListener('click', () => { all = !all; draw(); });
    draw();
    section.append(el('p', 'deep-research-muted', 'Die Balken sind je Spalte am größten Wert skaliert. Gewinnanteile basieren auf Fondsstückzahl × TTM-Gewinn je Aktie. Abgedecktes Fondsgewicht: '
      + percent(summary.profitWeight) + '.'), sourceLink('Offizielle iShares-Positionen', fund.sourceUrl));

    const allocation = panel('fund-allocation', 'Sektoren und Länder', reportDate(fund.holdingsAsOf));
    const splits = el('div', 'fund-two-column');
    for (const [heading, key] of [['Sektoren', 'sector'], ['Länder', 'country']]) {
      const part = el('div');
      part.append(el('h4', '', heading), table([heading, 'Fondsgewicht'], aggregate(holdings, key)
        .map(([name, weight]) => [name, percent(weight)]), heading));
      splits.append(part);
    }
    allocation.append(splits, el('p', 'deep-research-muted', 'Länder nach Risikoland des Emittenten. Konzentration der zehn größten Aktien: ' + percent(summary.topTen) + '.'));

    const valuation = panel('fund-valuation', 'Bewertung der Fondspositionen');
    const weights = valuationBuckets(summary.equity);
    const bandsTable = table(['Gewicht nach KGV','Fondsgewicht'], weights.map(([name, weight]) => [name, bar(el, weight)]), 'Fondsgewicht nach KGV');
    valuation.append(el('p', '', percent(weights[3][1]) + ' des Fonds in Aktien über 30×. '
      + percent(weights[4][1]) + ' in Aktien ohne positiven Gewinn.'), bandsTable);
    const largest = summary.top.slice(0, 20).filter(row => row.pe > 0 && !(number(row.eps) && row.eps <= 0));
    const high = [...largest].sort((a, b) => b.pe - a.pe), low = [...largest].sort((a, b) => a.pe - b.pe);
    const rankings = el('div', 'fund-two-column');
    for (const [heading, sorted] of [['Teure große Positionen', high], ['Günstige große Positionen', low]]) {
      const part = el('div');
      part.append(el('h4', '', heading));
      const rows = sorted.slice(0, Math.min(5, Math.floor(sorted.length / 2)))
        .map(row => [row.name, percent(row.weight), multiple(row.pe), percent(row.growth)]);
      part.append(rows.length ? table(['Unternehmen','Gewicht','KGV','Gewinnwachstum YoY'], rows, heading)
        : el('p', 'deep-research-muted', 'Zu wenige große Positionen mit bestätigtem KGV.'));
      rankings.append(part);
    }
    valuation.append(rankings, el('p', 'deep-research-muted',
      'Rangfolge unter den 20 gewichtigsten Aktien mit verfügbarem KGV. Unbekannte KGVs haben eine eigene Kategorie.'));
    return [section, allocation, valuation];
  }

  function loadBenchmarks() {
    benchmarks ??= fetch('/performance-benchmarks.json')
      .then(response => response.ok ? response.json() : null)
      .then(data => data?.version === 1 ? data.series : null).catch(() => null);
    return benchmarks;
  }

  function validEurBenchmark(item, ticker) {
    return item?.currency === 'EUR' && item.ticker === ticker && Array.isArray(item.rows)
      && item.rows.every(([date, value], i, rows) => /^\d{4}-\d{2}-\d{2}$/.test(date) && value > 0
        && number(value) && (!i || date > rows[i - 1][0]));
  }

  function graph(el, lines, title, mode = 'line') {
    const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const svg = (tag, properties) => {
      const node = document.createElementNS(chart.namespaceURI, tag);
      for (const [key, value] of Object.entries(properties)) node.setAttribute(key, value);
      return node;
    };
    chart.setAttribute('viewBox', '0 0 640 200');
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label', title);
    const figure = el('figure', 'fund-chart');
    figure.append(el('figcaption', '', title), chart);
    const values = lines.flatMap(line => line.values.filter(number));
    if (!values.length) return el('p', 'deep-research-muted', 'Keine gemeinsame Kursbasis für diesen Zeitraum.');
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const scale = value => 170 - (value - low) * 145 / (high - low || 1);
    for (const value of [...new Set([low, 0, high])]) {
      const y = scale(value);
      chart.append(svg('line', {x1:58, x2:628, y1:y, y2:y, class:'fund-gridline'}));
      const text = svg('text', {x:52, y:y + 4, 'text-anchor':'end'});
      text.textContent = percent(value);
      chart.append(text);
    }
    const size = Math.max(...lines.map(line => line.values.length));
    if (mode === 'bar') {
      const band = 565 / size, barWidth = band * 0.32;
      lines.forEach((line, seriesIndex) => line.values.forEach((value, index) => {
        if (!number(value)) return;
        const y = scale(Math.max(value, 0));
        const rect = svg('rect', {x:63+index*band+seriesIndex*barWidth, y, width:barWidth-2,
          height:Math.max(1, Math.abs(scale(value)-scale(0))), fill:line.color, rx:2});
        const tip = svg('title', {});
        tip.textContent = line.name + ' · ' + line.labels[index] + ' · ' + percent(value);
        rect.append(tip); chart.append(rect);
      }));
      lines[0].labels.forEach((label, index) => {
        const text = svg('text', {x:63+index*band+barWidth, y:191, 'text-anchor':'middle'});
        text.textContent = label;
        chart.append(text);
      });
    } else {
      for (const line of lines) {
        const step = Math.max(1, Math.ceil(line.values.length / 320));
        const points = line.values.map((value, index) => [value, index])
          .filter(([value,index]) => number(value) && (index % step === 0 || index === size - 1))
          .map(([value,index]) => [58 + 570 * index / Math.max(1, size-1), scale(value)].join(',')).join(' ');
        chart.append(svg('polyline', {points, stroke:line.color, 'stroke-width':2, fill:'none', 'vector-effect':'non-scaling-stroke'}));
      }
    }
    const legend = el('div', 'fund-chart-legend');
    for (const line of lines) {
      const item = el('span', '', line.name);
      item.style.setProperty('--fund-series-color', line.color);
      legend.append(item);
    }
    figure.append(legend);
    return figure;
  }

  function renderPerformance(fund, stock, prices, tools) {
    const {el, panel, table, reportDate, sourceLink} = tools;
    const section = panel('fund-performance','Performance', fund?.navReturn?.length ? 'USD-NAV · ' + reportDate(fund.navReturn.at(-1)[0]) : '');
    if (fund) {
      const [nav, index] = Array.isArray(fund.indexReturn) ? sharedSeries(fund.navReturn, fund.indexReturn)
        : [fund.navReturn, []];
      const rows = periods.map(([label, months]) => {
        const value = changes(nav, months);
        const benchmark = changes(index, months);
        return [label, percent(value?.absolute), percent(benchmark?.absolute),
          months > 12 ? percent(value?.annual) : '—', value ? reportDate(value.start) : '—'];
      });
      section.append(el('h4', '', 'Wertentwicklung nach Zeitraum'),
        table(['Zeitraum', 'Gesamtrendite USD', 'Fondsindex USD', 'Pro Jahr ab 3 Jahren', 'Startkurs vom'], rows, 'USD-NAV-Performance'),
        el('p', 'deep-research-muted', fund.indexName || 'Fondsindex'),
        sourceLink('iShares · NAV-Gesamtrendite', fund.sourceUrl));
    }

    const comparator = el('div', 'fund-controls');
    const select = el('select', 'search fund-benchmark-select');
    select.setAttribute('aria-label', 'Vergleichsindex');
    for (const [key, [name, ticker]] of Object.entries(indexes)) {
      const option = el('option', '', name + ' · ' + ticker);
      option.value = key; select.append(option);
    }
    comparator.append(el('h4', '', 'Vergleich in EUR'), select);
    const output = el('div');
    section.append(comparator, output);
    output.append(el('p', 'deep-research-muted', 'EUR-Schlusskurse werden geladen …'));
    Promise.all([prices, loadBenchmarks()]).then(([report, quoted]) => {
      function draw() {
        const [name, ticker] = indexes[select.value];
        const other = quoted?.[select.value];
        const eur = report?.currency === 'EUR' ? report.rows.map(({date, close}) => [date, close]) : [];
        const fundLabel = stock.ticker;
        const matched = validEurBenchmark(other, ticker) ? sharedSeries(eur, other.rows) : [[], []];
        const [left, right] = matched;
        if (left.length < 2) {
          output.replaceChildren(el('p', 'deep-research-muted', 'Für den gewählten Vergleich fehlen belegte gemeinsame EUR-Schlusskurse.'));
          return;
        }
        const series = [fundLabel, name + ' (' + ticker + ')'];
        const colors = ['#6bdfb4', '#78a9f4'];
        const normalized = matched.map((rows,index) => ({name:series[index], color:colors[index],
          values: rows.map(([, value]) => (value / rows[0][1] - 1) * 100)}));
        const comparisonPeriods = [['1J',12],['3J',36],['5J',60],['10J',120]];
        const bars = matched.map((rows,index) => ({name:series[index], color:colors[index],
          labels:comparisonPeriods.map(([label]) => label), values:comparisonPeriods.map(([,months]) =>
            (months > 12 ? changes(rows, months)?.annual : changes(rows, months)?.absolute) ?? null)}));
        output.replaceChildren(el('p', 'deep-research-muted',
          'Gemeinsame EUR-Schlusskurse · ' + reportDate(left[0][0]) + ' bis ' + reportDate(left.at(-1)[0]) + ' · Vergleich über den angegebenen ETF.'),
          graph(el, normalized, 'Kursentwicklung seit gemeinsamem Start'),
          graph(el, bars, 'Rendite nach Zeitraum · ab 3 Jahren annualisiert', 'bar'));
      }
      select.addEventListener('change', draw);
      draw();
    }).catch(() => output.replaceChildren(el('p', 'deep-research-muted', 'EUR-Vergleichsdaten konnten nicht geladen werden.')));

    if (fund) {
      const seasonal = panel('fund-seasonality','Saisonalität', 'Monatsrenditen · USD-NAV');
      const months = ['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'];
      const heat = monthlyReturns(fund.navReturn).map(([year, values]) => [year, ...values.map(value => {
        const cell = el('span','fund-heat-cell',percent(value));
        if (number(value) && value !== 0) {
          cell.classList.toggle('is-up', value > 0);
          cell.classList.toggle('is-down', value < 0);
          cell.style.setProperty('--fund-heat-strength', Math.min(38, 6 + Math.abs(value) * 2.2) + '%');
        }
        return cell;
      })]);
      const wide = table(['Jahr',...months],heat,'NAV-Monatsrenditen');
      wide.classList.add('fund-calendar-wide');
      const halves = el('div','fund-calendar-halves');
      for (const [start,end] of [[0,6],[6,12]]) {
        const captions = months.slice(start,end);
        const values = heat.map(([year,...cells])=>[year,...cells.slice(start,end).map(cell=>cell.cloneNode(true))]);
        halves.append(table(['Jahr',...captions],values,'NAV-Monatsrenditen · '+captions[0]+'–'+captions.at(-1)));
      }
      seasonal.append(wide,halves,el('p','deep-research-muted',
        'Jeweils letzter verfügbarer NAV pro Monat. Der jüngste Monat reicht bis zum belegten Datenstand.'));
      return [section, seasonal];
    }
    return [section];
  }

  window.TreehouseResearchFunds = Object.freeze({snapshot, changes, sharedSeries, monthlyReturns,
    valuationBuckets, renderHoldings, renderPerformance});
})();
