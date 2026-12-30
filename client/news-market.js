'use strict';

(() => {
  const berlinDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
  const dateLabel = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', timeZone: 'Europe/Berlin' });
  const percent = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const shares = new Intl.NumberFormat('de-DE');
  const euros = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const tabs = [
    { id: 'gainers', label: 'Gewinner' },
    { id: 'losers', label: 'Verlierer' },
    { id: 'volume', label: 'Meistgehandelt' }
  ];
  const widgets = new WeakMap();
  const heatmapObservers = new WeakMap();
  let nextWidgetId = 0;

  const chartDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;

  function element(tag, className = '', value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function listingMove(stock, quote, market, now) {
    const start = market.listingHistory(stock, now).findLast(row => row.date < quote.date);
    if (!start) return null;
    return { start: start.date, end: quote.date, change: quote.value / start.close - 1 };
  }

  function nativeMove(stock, market, fxRate, now) {
    const history = stock.price_returns;
    const period = history?.periods?.['1d'];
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

  function holdingMove(stock, quote, fxRate, now, today) {
    const market = window.TreehouseEurMarket;
    if (!market) return null;
    const move = quote?.eurQuote ? listingMove(stock, quote, market, now) : nativeMove(stock, market, fxRate, now);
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

  function comparableVolume(holdings, now) {
    const today = berlinDay.format(now);
    const dateFloor = Date.parse(today) - 7 * 86400000;
    const latestSessions = new Map();
    const histories = [];

    for (const stock of holdings) {
      const volume = stock.trading_volume;
      const retrieved = Date.parse(volume?.retrieved_at);
      if (volume?.symbol !== stock.ticker || volume?.currency !== stock.currency
        || volume?.unit !== 'shares' || volume?.provider !== 'Yahoo Finance'
        || !Number.isFinite(retrieved) || retrieved > now || !Array.isArray(volume.rows)) continue;

      const rows = new Map();
      for (const row of volume.rows) {
        if (chartDay(row?.date) && row.date <= today && Date.parse(row.date) >= dateFloor
          && Number.isSafeInteger(row.volume) && row.volume > 0) rows.set(row.date, row.volume);
      }
      const latest = [...rows.keys()].sort().at(-1);
      if (!latest) continue;
      histories.push({ stock, rows });
      addToSession(latestSessions, latest, stock);
    }

    const session = mostComparableSession(latestSessions)?.[0];
    if (!session) return { rows: [] };
    const rows = histories.flatMap(({ stock, rows }) => rows.has(session)
      ? [{ stock, volume: rows.get(session) }]
      : []);
    rows.sort((a, b) => b.volume - a.volume || a.stock.ticker.localeCompare(b.stock.ticker));
    return { session, rows };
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

  function heatmapTile({ stock, value, move }, weighted, companyLogo) {
    const cell = element('li', 'news-heatmap-cell');
    cell.dataset.ticker = stock.ticker;
    cell.dataset.sign = changeSign(move?.change);
    cell.style.setProperty('--heat-strength', String(Math.min(Math.abs(move?.change ?? 0) / .06, 1)));
    const link = researchLink(stock);
    link.className = 'news-heatmap-stock';
    const logo = companyLogo?.(stock.ticker, 'news-heatmap-logo');
    const symbol = element('span', 'news-heatmap-name', stock.ticker);
    const change = element('strong', 'news-heatmap-change', move ? percent.format(move.change) : '—');
    link.replaceChildren(...[logo, symbol, change].filter(Boolean));
    const summary = move ? change.textContent + ' (1D in EUR, ' + moveDates(move) + ')' : 'Keine vergleichbare 1D-Kursänderung';
    link.title = [stock.name || stock.ticker, summary, weighted ? 'Depotwert ' + euros.format(value) : ''].filter(Boolean).join(' · ');
    link.setAttribute('aria-label', link.title + ' · Research');
    cell.append(link);
    return cell;
  }

  function placeHeatmap(entries, width, height) {
    // Recursively bisect along the long axis. Each cell's area is its exact portfolio weight.
    function place(first, last, x, y, w, h, total) {
      if (last - first === 1) {
        const { cell } = entries[first];
        cell.style.setProperty('--heat-x', (100 * x / width) + '%');
        cell.style.setProperty('--heat-y', (100 * y / height) + '%');
        cell.style.setProperty('--heat-w', (100 * w / width) + '%');
        cell.style.setProperty('--heat-h', (100 * h / height) + '%');
        cell.dataset.size = w < 62 || h < 32 ? 'tiny' : w < 98 || h < 56 ? 'small' : 'regular';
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

    if (width > 0 && height > 0) place(0, entries.length, 0, 0, width, height, entries.reduce((sum, item) => sum + item.weight, 0));
  }

  function renderHeatmap(container, { holdings = [], quoteEUR, fxRate, positionValue, companyLogo }) {
    heatmapObservers.get(container)?.disconnect();
    heatmapObservers.delete(container);
    const stocks = distinctHoldings(holdings);
    if (!stocks.length) {
      container.replaceChildren(element('p', 'news-heatmap-empty', 'Für dieses Depot sind keine Titel hinterlegt.'));
      return;
    }
    const comparable = comparableMoves(stocks, quoteEUR, fxRate, Date.now());
    const moves = new Map(comparable.map(move => [move.stock.ticker, move]));
    const positions = stocks.map(stock => ({ stock, value: positionValue?.(stock), move: moves.get(stock.ticker) }));
    const weighted = positions.every(({ value }) => Number.isFinite(value) && value > 0);
    const wrapper = element('div', 'news-heatmap');
    const sizes = weighted ? 'Fläche nach Depotwert' : 'Alle Titel gleich groß';
    const prices = comparable.length
      ? '1D in EUR · ' + moveDates(comparable[0]) + ' · ' + comparable.length + '/' + stocks.length + ' Titel'
      : 'Keine vergleichbaren 1D-Kurse in EUR';
    const caption = element('p', 'news-heatmap-caption', sizes + ' · ' + prices);
    const board = element('ul', 'news-heatmap-board');
    board.setAttribute('aria-label', 'Depot-Heatmap');
    const entries = positions.map(position => ({
      cell: heatmapTile(position, weighted, companyLogo),
      weight: weighted ? position.value : 1
    })).sort((a, b) => b.weight - a.weight);
    board.append(...entries.map(entry => entry.cell));
    wrapper.append(caption, board);
    container.replaceChildren(wrapper);
    const { width, height } = board.getBoundingClientRect();
    placeHeatmap(entries, width, height);
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(([entry]) => placeHeatmap(entries, entry.contentRect.width, entry.contentRect.height));
      observer.observe(board);
      heatmapObservers.set(container, observer);
    }
  }

  function marketRow({ stock, change, volume }) {
    const row = element('li', 'news-market-row');
    const label = element('span', 'news-mover-stock');
    label.append(researchLink(stock), element('small', 'news-mover-symbol', stock.ticker));
    const amount = element('strong', '', volume === undefined ? percent.format(change) : shares.format(volume));
    if (change) amount.dataset.sign = change > 0 ? 'positive' : 'negative';
    row.append(label, amount);
    return row;
  }

  function renderPanel(widget) {
    const { active, buttons, data, panel } = widget;
    for (const button of buttons) {
      const selected = button.dataset.mover === active;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected) panel.setAttribute('aria-labelledby', button.id);
    }

    const { total, moves, volume } = data;
    const priceDates = moves.length ? moveDates(moves[0]) : '';
    const caption = active === 'volume'
      ? volume.session && 'Stück · ' + dateLabel.format(Date.parse(volume.session)) + ' · ' + volume.rows.length + '/' + total + ' Titel'
      : priceDates && '1D in EUR · ' + priceDates + ' · ' + moves.length + '/' + total + ' Titel';
    const rows = active === 'volume' ? volume.rows
      : active === 'gainers' ? moves.filter(move => move.change > 0) : moves.filter(move => move.change < 0).reverse();
    const children = [];
    if (caption) {
      const note = element('small', 'news-mover-caption', caption);
      if (active === 'volume') note.title = 'Abgeschlossene Handelssitzung am jeweiligen primären Börsenticker. Quelle: Yahoo Finance.';
      children.push(note);
    }
    if (rows.length) {
      const list = element('ul', 'news-market-list');
      list.append(...rows.slice(0, 5).map(marketRow));
      children.push(list);
    } else {
      const message = !total ? 'In diesem Depot sind keine Wertpapiere.'
        : active === 'volume' ? 'Für dieses Depot liegen keine verifizierten Tagesvolumina vor.'
        : !moves.length ? 'Für dieses Depot liegen keine vergleichbaren EUR-Kurse vor.'
        : active === 'gainers' ? 'Keine Gewinner in dieser Sitzung.' : 'Keine Verlierer in dieser Sitzung.';
      children.push(element('p', 'news-mover-empty', message));
    }
    panel.replaceChildren(...children);
  }

  function createWidget() {
    const id = 'news-movers-' + ++nextWidgetId;
    const card = element('section', 'news-widget news-market-movers');
    card.setAttribute('aria-label', 'Ranglisten im Depot');
    const tabList = element('div', 'dashboard-toggle-group news-mover-tabs');
    tabList.setAttribute('role', 'tablist');
    tabList.setAttribute('aria-label', 'Depot-Ranglisten');
    const panel = element('div', 'news-widget-body news-mover-panel');
    panel.id = id + '-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.tabIndex = 0;

    const widget = { active: tabs[0].id, card, panel, buttons: [] };
    widget.buttons = tabs.map(({ id: tab, label }) => {
      const button = element('button', '', label);
      button.id = id + '-' + tab;
      button.type = 'button';
      button.dataset.mover = tab;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panel.id);
      button.addEventListener('click', () => {
        widget.active = tab;
        renderPanel(widget);
      });
      return button;
    });
    tabList.addEventListener('keydown', event => {
      const index = widget.buttons.indexOf(event.target);
      if (index < 0) return;
      const last = widget.buttons.length - 1;
      const destination = {
        ArrowLeft: index === 0 ? last : index - 1,
        ArrowRight: index === last ? 0 : index + 1,
        Home: 0,
        End: last
      }[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      const button = widget.buttons[destination];
      button.focus();
      button.click();
    });
    tabList.append(...widget.buttons);
    card.append(tabList, panel);
    return widget;
  }

  function render(container, { holdings = [], quoteEUR, fxRate }) {
    const now = Date.now();
    const unique = distinctHoldings(holdings);
    const widget = widgets.get(container) || createWidget();
    if (widget.card.parentNode !== container) container.replaceChildren(widget.card);
    widgets.set(container, widget);
    widget.data = {
      total: unique.length,
      moves: comparableMoves(unique, quoteEUR, fxRate, now),
      volume: comparableVolume(unique, now)
    };
    renderPanel(widget);
  }

  window.TreehouseNewsMarket = Object.freeze({ render, renderWatchlist, renderHeatmap });
})();
