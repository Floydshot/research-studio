'use strict';

(() => {
  const berlinDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
  const dateLabel = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', timeZone: 'Europe/Berlin' });
  const percent = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const shares = new Intl.NumberFormat('de-DE');
  const tabs = [
    { id: 'gainers', label: 'Gewinner' },
    { id: 'losers', label: 'Verlierer' },
    { id: 'volume', label: 'Meistgehandelt' }
  ];
  const widgets = new WeakMap();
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

  function comparableMoves(holdings, quoteEUR, fxRate, now) {
    const market = window.TreehouseEurMarket;
    const sessions = new Map();
    const today = berlinDay.format(now);
    for (const stock of holdings) {
      const quote = quoteEUR?.(stock);
      const move = quote?.eurQuote ? listingMove(stock, quote, market, now) : nativeMove(stock, market, fxRate, now);
      if (!move || !Number.isFinite(move.change) || move.start >= move.end || move.end > today) continue;
      // Exchanges can have different holidays. Compare the same two dates.
      addToSession(sessions, move.end + '/' + move.start, { stock, ...move });
    }
    const session = mostComparableSession(sessions);
    return session ? session[1].sort((a, b) => b.change - a.change) : [];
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
    const priceDates = moves.length
      ? dateLabel.format(Date.parse(moves[0].start)) + '–' + dateLabel.format(Date.parse(moves[0].end))
      : '';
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
    const unique = [...new Map(holdings.map(stock => [stock.ticker, stock])).values()];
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

  window.TreehouseNewsMarket = Object.freeze({ render });
})();
