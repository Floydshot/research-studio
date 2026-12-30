'use strict';

(() => {
  const berlinDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
  const dateLabel = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', timeZone: 'Europe/Berlin' });
  const percent = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const euros = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const rankingLimit = 5;
  const depotRankings = new WeakMap();
  const heatmapObservers = new WeakMap();

  const chartDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;

  function element(tag, className = '', value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function listingMove(stock, quote, market, now, range) {
    const weekly = range === '1w';
    const target = Date.parse(quote.date) - (weekly ? 7 : 1) * 86_400_000;
    const start = market.listingHistory(stock, now).findLast(row => Date.parse(row.date) <= target);
    if (!start || (weekly && target - Date.parse(start.date) > 4 * 86_400_000)) return null;
    return { start: start.date, end: quote.date, change: quote.value / start.close - 1 };
  }

  function nativeMove(stock, market, fxRate, now, range) {
    const history = stock.price_returns;
    const period = history?.periods?.[range];
    const sourceTime = Date.parse(history?.retrieved_at);
    if (history?.source_status !== 'live' || history.basis !== 'price_return'
      || history.currency !== stock.currency || period?.annualized !== false
      || !Number.isFinite(period.value) || period.value <= -100 || period.end !== history.as_of
      || !Number.isFinite(sourceTime) || sourceTime > now || !chartDay(period.start) || !chartDay(period.end)) return null;
    if (stock.currency === 'EUR') return { start: period.start, end: period.end, change: period.value / 100 };
    if (!fxRate) return null;
    const converted = market.period(period, stock.currency, fxRate);
    return Number.isFinite(converted.value)
      ? { start: period.start, end: period.end, change: converted.value / 100 } : null;
  }

  function addToSession(sessions, date, record) {
    if (!sessions.has(date)) sessions.set(date, []);
    sessions.get(date).push(record);
  }

  function mostComparableSession(sessions) {
    // Compare one session across the depot, favoring coverage and then recency.
    return [...sessions].sort(([a, first], [b, second]) => second.length - first.length || b.localeCompare(a))[0];
  }

  function holdingMove(stock, quote, fxRate, now, today, range = '1d') {
    const market = window.TreehouseEurMarket;
    if (!market) return null;
    const listing = quote?.eurQuote ? listingMove(stock, quote, market, now, range) : null;
    const move = listing ?? (range === '1w' || !quote?.eurQuote ? nativeMove(stock, market, fxRate, now, range) : null);
    if (!move || !Number.isFinite(move.change) || !chartDay(move.start) || !chartDay(move.end)
      || move.start >= move.end || move.end > today) return null;
    return move;
  }

  function comparableMoves(holdings, quoteEUR, fxRate, now) {
    const sessions = new Map();
    const today = berlinDay.format(now);
    for (const stock of holdings) {
      const move = holdingMove(stock, quoteEUR?.(stock), fxRate, now, today);
      // Exchanges can have different holidays. Compare the same two dates.
      if (move) addToSession(sessions, move.end + '/' + move.start, { stock, ...move });
    }
    const session = mostComparableSession(sessions);
    return session ? session[1].sort((a, b) => b.change - a.change) : [];
  }

  function distinctHoldings(holdings) {
    return [...new Map(holdings.map(stock => [stock.ticker, stock])).values()];
  }

  function researchLink(stock) {
    const url = new URL(location.href);
    url.searchParams.set('view', 'deep-research');
    url.searchParams.set('stock', stock.ticker);
    url.hash = '';
    const link = element('a', '', stock.name || stock.ticker);
    link.href = url.href;
    link.title = stock.ticker + ' · Research';
    return link;
  }

  function changeSign(value) {
    if (!Number.isFinite(value)) return 'unknown';
    if (value > 0) return 'positive';
    if (value < 0) return 'negative';
    return 'flat';
  }

  function moveDates({ start, end }) {
    return dateLabel.format(Date.parse(start)) + '–' + dateLabel.format(Date.parse(end));
  }

  function quotePrice(stock, quote, today, now) {
    if (!Number.isFinite(quote?.value) || quote.value <= 0 || !chartDay(quote.date)
      || quote.date > today || Date.parse(quote.date) < Date.parse(today) - 7 * 86400000) return '';
    const validated = quote.eurQuote || quote.intraday || ['live', 'previous'].includes(stock.field_sources?.price);
    const observed = Date.parse((quote.eurQuote || quote.intraday || stock).as_of);
    return validated && Number.isFinite(observed) && observed <= now ? euros.format(quote.value) : '';
  }

  function watchlistStock(button, stock, price, move, companyLogo) {
    const previousLogo = button.querySelector('.news-watchlist-logo');
    const logo = companyLogo?.(stock.ticker, 'news-watchlist-logo', previousLogo);
    const identity = element('span', 'news-watchlist-identity');
    identity.append(element('span', 'news-watchlist-name', stock.name || stock.ticker),
      element('small', 'news-watchlist-ticker', stock.ticker));
    const metrics = element('span', 'news-watchlist-metrics');
    const change = element('strong', 'news-watchlist-change', move ? percent.format(move.change) : '—');
    change.dataset.sign = changeSign(move?.change);
    change.title = move ? '1D in EUR · ' + moveDates(move) : 'Keine vergleichbare 1D-Kursänderung';
    metrics.append(change);
    if (price) metrics.append(element('small', 'news-watchlist-quote', price));
    button.replaceChildren(...[logo, identity, metrics].filter(Boolean));
    button.setAttribute('aria-label', [stock.name || stock.ticker, stock.ticker,
      move ? change.textContent + ' · ' + change.title : change.title, price].filter(Boolean).join(' · '));
  }

  function renderWatchlist(container, { holdings = [], quoteEUR, fxRate, activeTicker = '', onSelect, companyLogo }) {
    const stocks = distinctHoldings(holdings);
    if (!stocks.length) {
      container.replaceChildren(element('p', 'news-watchlist-empty', 'Für dieses Depot sind keine Titel hinterlegt.'));
      return;
    }
    const list = container.querySelector(':scope > .news-watchlist-items') || element('div', 'news-watchlist-items');
    if (!list.parentNode) container.replaceChildren(list);
    const existing = new Map([...list.children].map(button => [button.dataset.ticker, button]));
    const all = existing.get('') || element('button', 'news-watchlist-stock news-watchlist-all', 'Alle Titel');
    all.dataset.ticker = '';
    existing.delete('');
    const now = Date.now(), today = berlinDay.format(now);
    const buttons = [all];
    for (const stock of stocks) {
      const button = existing.get(stock.ticker) || element('button', 'news-watchlist-stock');
      button.dataset.ticker = stock.ticker;
      existing.delete(stock.ticker);
      const quote = quoteEUR?.(stock);
      watchlistStock(button, stock, quotePrice(stock, quote, today, now),
        holdingMove(stock, quote, fxRate, now, today), companyLogo);
      buttons.push(button);
    }
    for (const [index, button] of buttons.entries()) {
      button.type = 'button';
      button.setAttribute('aria-pressed', String(button.dataset.ticker === activeTicker));
      button.onclick = () => onSelect?.(button.dataset.ticker);
      if (list.children[index] !== button) list.insertBefore(button, list.children[index] || null);
    }
    for (const old of existing.values()) old.remove();
  }

  function heatmapTile({ stock, value, move }, { weighted, companyLogo, periodLabel, index }) {
    const cell = element('li', 'news-heatmap-cell');
    cell.dataset.ticker = stock.ticker;
    cell.dataset.sign = changeSign(move?.change);
    cell.style.setProperty('--heat-strength', String(Math.min(Math.abs(move?.change ?? 0) / .06, 1)));
    const link = index ? element('div') : researchLink(stock);
    link.className = 'news-heatmap-stock';
    const logo = companyLogo?.(stock.ticker, 'news-heatmap-logo');
    const symbol = element('span', 'news-heatmap-name', stock.ticker);
    const change = element('strong', 'news-heatmap-change', move ? percent.format(move.change) : '—');
    link.replaceChildren(...[logo, symbol, change].filter(Boolean));
    const summary = move ? change.textContent + ' (' + periodLabel + ', ' + moveDates(move) + ')' : 'Keine verifizierte Kursänderung';
    link.title = [stock.name || stock.ticker, summary, weighted
      ? index ? 'ETF-Gewicht ' + percent.format(value).replace(/^\+/, '') : 'Depotwert ' + euros.format(value) : ''].filter(Boolean).join(' · ');
    link.setAttribute('aria-label', link.title + (index ? '' : ' · Research'));
    cell.append(link);
    return cell;
  }

  function placeHeatmap(entries, width, height) {
    let readable = true;
    // Recursively bisect along the long axis to preserve exact weights when labels fit.
    function place(first, last, x, y, w, h, total) {
      if (last - first === 1) {
        const { cell } = entries[first];
        cell.style.setProperty('--heat-x', (100 * x / width) + '%');
        cell.style.setProperty('--heat-y', (100 * y / height) + '%');
        cell.style.setProperty('--heat-w', (100 * w / width) + '%');
        cell.style.setProperty('--heat-h', (100 * h / height) + '%');
        cell.dataset.size = w < 98 || h < 56 ? 'small' : 'regular';
        if (w < 62 || h < 32) readable = false;
        return;
      }

      let split = first + 1, left = entries[first].weight;
      for (; split + 1 < last; split++) {
        const added = entries[split].weight;
        if (Math.abs(total / 2 - left) <= Math.abs(total / 2 - (left + added))) break;
        left += added;
      }
      const ratio = left / total;
      if (w >= h) {
        const span = w * ratio;
        place(first, split, x, y, span, h, left);
        place(split, last, x + span, y, w - span, h, total - left);
      } else {
        const span = h * ratio;
        place(first, split, x, y, w, span, left);
        place(split, last, x, y + span, w, h - span, total - left);
      }
    }

    place(0, entries.length, 0, 0, width, height, entries.reduce((sum, item) => sum + item.weight, 0));
    return readable;
  }

  function clearHeatmap(container, message) {
    heatmapObservers.get(container)?.disconnect();
    heatmapObservers.delete(container);
    container.replaceChildren(...(message ? [element('p', 'news-heatmap-empty', message)] : []));
  }

  function renderHeatmap(container, { holdings = [], quoteEUR, fxRate, positionValue, companyLogo, range = '1d' }) {
    const stocks = distinctHoldings(holdings);
    if (!stocks.length) {
      clearHeatmap(container, 'Für dieses Depot sind keine Titel hinterlegt.');
      return;
    }
    const now = Date.now(), today = berlinDay.format(now);
    const positions = stocks.map(stock => ({
      stock, value: positionValue?.(stock), move: holdingMove(stock, quoteEUR?.(stock), fxRate, now, today, range)
    }));
    drawHeatmap(container, positions, { range, companyLogo });
  }

  function renderIndexHeatmap(container, { asOf, sourceUrl, fund, currency, holdings }, range) {
    const positions = holdings.map(({ ticker, name, weight, returns }) => ({
      stock: { ticker, name }, value: weight,
      move: returns[range] ? { ...returns[range], end: asOf } : null
    }));
    drawHeatmap(container, positions, { range, index: { sourceUrl, fund, asOf, currency } });
  }

  function drawHeatmap(container, positions, { range, companyLogo, index }) {
    clearHeatmap(container);
    const periodLabel = range.toUpperCase() + ' in ' + (index ? index.currency || 'Fondswährung' : 'EUR');
    const weighted = positions.every(({ value }) => Number.isFinite(value) && value > 0);
    const wrapper = element('div', 'news-heatmap');
    const moves = positions.flatMap(({ move }) => move ? [move] : []);
    const sameSession = moves.every(({ start, end }) => start === moves[0]?.start && end === moves[0]?.end);
    const prices = moves.length
      ? periodLabel + ' · ' + (sameSession ? moveDates(moves[0]) : 'Jeweils letzter verfügbarer Handelstag') + ' · ' + moves.length + '/' + positions.length + ' Titel'
      : 'Keine verifizierten ' + periodLabel + '-Kurse';
    const caption = element('p', 'news-heatmap-caption');
    const board = element('ul', 'news-heatmap-board');
    board.setAttribute('aria-label', index ? 'Index-Heatmap' : 'Depot-Heatmap');
    if (index) {
      board.dataset.index = '';
      board.tabIndex = 0;
    }
    const entries = positions.map(position => ({
      cell: heatmapTile(position, { weighted, companyLogo, periodLabel, index }),
      weight: weighted ? position.value : 1
    })).sort((a, b) => b.weight - a.weight);
    board.append(...entries.map(entry => entry.cell));
    wrapper.append(caption, board);
    container.replaceChildren(wrapper);
    function layout(width) {
      if (!width) return;
      const treemapHeight = parseFloat(getComputedStyle(board).minHeight) || board.clientHeight;
      const fits = entries.length * 62 * 32 <= width * treemapHeight && placeHeatmap(entries, width, treemapHeight);
      board.dataset.layout = fits ? 'treemap' : 'grid';
      caption.textContent = (fits && weighted ? index ? 'Fläche nach ETF-Gewicht' : 'Fläche nach Depotwert'
        : 'Alle Titel gleich groß') + ' · ' + prices;
      if (index) {
        const source = element('a', 'news-heatmap-source', 'iShares ' + index.fund);
        source.href = index.sourceUrl;
        source.target = '_blank';
        source.rel = 'noopener noreferrer';
        caption.append(' · ETF-Bestand vom ' + dateLabel.format(Date.parse(index.asOf)) + ' · ', source);
      }
    }
    layout(board.clientWidth);
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(([entry]) => layout(entry.contentRect.width));
      observer.observe(board);
      heatmapObservers.set(container, observer);
    }
  }

  function marketRow({ stock, change }) {
    const row = element('li', 'news-market-row');
    const label = element('span', 'news-mover-stock');
    const link = researchLink(stock);
    link.title = [stock.name, link.title].filter(Boolean).join(' · ');
    label.append(link, element('small', 'news-mover-symbol', stock.ticker));
    const amount = element('strong', '', percent.format(change));
    amount.dataset.sign = changeSign(change);
    row.append(label, amount);
    return row;
  }

  function rankingColumn(label, direction, rows, hasComparableMoves) {
    const column = element('section', 'news-ranking-column');
    column.dataset.direction = direction;
    column.append(element('h4', '', label));
    if (rows.length) {
      const list = element('ul', 'news-market-list');
      list.append(...rows.map(marketRow));
      column.append(list);
    } else if (hasComparableMoves) {
      column.append(element('p', 'news-mover-empty', 'Keine ' + label + ' in dieser Sitzung.'));
    }
    return column;
  }

  function renderRanking({ card, panel, stocks, quoteEUR, fxRate }) {
    if (!card.open) return;
    const moves = comparableMoves(stocks, quoteEUR, fxRate, Date.now());
    const columns = element('div', 'news-ranking-columns');
    const gainers = moves.filter(move => move.change > 0).slice(0, rankingLimit);
    const losers = moves.filter(move => move.change < 0).slice(-rankingLimit).reverse();
    columns.append(rankingColumn('Gewinner', 'gainers', gainers, moves.length > 0),
      rankingColumn('Verlierer', 'losers', losers, moves.length > 0));
    const caption = moves.length ? '1D in EUR · ' + moveDates(moves[0]) + ' · ' + moves.length + '/' + stocks.length + ' Titel'
      : stocks.length ? 'Keine vergleichbaren 1D-Kurse in EUR.' : 'In diesem Depot sind keine Wertpapiere.';
    const note = element('p', 'news-mover-caption', caption);
    if (!panel.firstElementChild?.isEqualNode(note) || !panel.lastElementChild?.isEqualNode(columns)) panel.replaceChildren(note, columns);
  }

  function createRanking(depotId) {
    const card = element('details', 'news-widget news-depot-ranking');
    card.dataset.depotId = depotId;
    card.open = true;
    const summary = element('summary', 'news-ranking-heading');
    const panel = element('div', 'news-ranking-content');
    const ranking = { card, summary, panel };
    card.addEventListener('toggle', () => renderRanking(ranking));
    card.append(summary, panel);
    return ranking;
  }

  function render(container, { depots = [], quoteEUR, fxRate }) {
    const previous = depotRankings.get(container) ?? new Map();
    const current = new Map();
    container.hidden = !depots.length;
    for (const [index, depot] of depots.entries()) {
      const ranking = previous.get(depot.id) ?? createRanking(depot.id);
      Object.assign(ranking, { stocks: distinctHoldings(depot.stocks), quoteEUR, fxRate });
      if (ranking.summary.textContent !== depot.name) ranking.summary.textContent = depot.name;
      if (container.children[index] !== ranking.card) container.insertBefore(ranking.card, container.children[index] ?? null);
      current.set(depot.id, ranking);
      renderRanking(ranking);
    }
    for (const [id, ranking] of previous) if (!current.has(id)) ranking.card.remove();
    depotRankings.set(container, current);
  }

  window.TreehouseNewsMarket = Object.freeze({ render, renderWatchlist, renderHeatmap, renderIndexHeatmap, clearHeatmap });
})();
