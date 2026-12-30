'use strict';

(() => {
  const berlinDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
  const dateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Berlin' });
  const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const score = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
  const exchangeRate = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const cnnUrl = 'https://edition.cnn.com/markets/fear-and-greed';
  const chartDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;

  function element(tag, className = '', value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function externalLink(text, href) {
    const link = element('a', '', text);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function widget(title, note) {
    const card = element('section', 'news-widget');
    card.setAttribute('aria-label', title);
    const header = element('header', 'news-widget-header');
    header.append(element('h3', '', title));
    if (note) header.append(element('small', '', note));
    const body = element('div', 'news-widget-body');
    card.append(header, body);
    return { card, body };
  }

  function marketStat(label, value, note, source, url) {
    const stat = element('div', 'news-market-stat');
    const detail = element('small', '', note + ' · ');
    detail.append(externalLink(source, url));
    const description = element('dd');
    description.append(element('strong', '', value), detail);
    stat.append(element('dt', '', label), description);
    return stat;
  }

  function marketPulse(snapshot, now) {
    const { card, body } = widget('market pulse');
    const stats = element('dl', 'news-market-stats');
    const fear = snapshot?.fear_and_greed;
    const fearTime = Date.parse(fear?.as_of);
    if (fear?.provider === 'CNN' && ['live', 'previous'].includes(fear.source_status)
      && Number.isFinite(fear.score) && fear.score >= 0 && fear.score <= 100 && fearTime <= now) {
      const tone = typeof fear.rating === 'string' ? fear.rating.replaceAll('_', ' ') : '';
      stats.append(marketStat('Fear & Greed', score.format(fear.score) + ' / 100',
        [tone, dateLabel.format(fearTime)].filter(Boolean).join(' · '), 'CNN', cnnUrl));
    }
    const fx = snapshot?.fx_rates;
    if (fx?.base === 'EUR' && chartDay(fx.as_of) && fx.as_of <= berlinDay.format(now)
      && Number.isFinite(fx.rates?.USD) && fx.rates.USD > 0) {
      stats.append(marketStat('EUR/USD', exchangeRate.format(fx.rates.USD),
        dateLabel.format(Date.parse(fx.as_of)), 'ECB reference rate', window.TreehouseEurMarket.source));
    }
    if (!stats.childElementCount) return null;
    body.append(stats);
    return card;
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

  function comparableMoves(holdings, quoteEUR, fxRate, now) {
    const market = window.TreehouseEurMarket;
    const sessions = new Map();
    const today = berlinDay.format(now);
    for (const stock of holdings) {
      const quote = quoteEUR?.(stock);
      const move = quote?.eurQuote ? listingMove(stock, quote, market, now) : nativeMove(stock, market, fxRate, now);
      if (!move || !Number.isFinite(move.change) || move.start >= move.end || move.end > today) continue;
      const key = move.end + '/' + move.start;
      if (!sessions.has(key)) sessions.set(key, []);
      sessions.get(key).push({ stock, ...move });
    }
    // Use one date pair for the entire comparison. An exchange that traded
    // over a holiday elsewhere contributes only if the dates still match.
    const session = [...sessions].sort(([a, first], [b, second]) => second.length - first.length || b.localeCompare(a))[0];
    return session ? session[1].sort((a, b) => b.change - a.change) : [];
  }

  function researchLink(stock) {
    const url = new URL(location.href);
    url.searchParams.set('view', 'deep-research');
    url.searchParams.set('stock', stock.ticker);
    url.hash = '';
    const link = element('a', '', stock.name);
    link.href = url.href;
    link.title = stock.ticker + ' · Research';
    return link;
  }

  function moveRow(name, change) {
    const row = element('li', 'news-market-row');
    if (typeof name === 'string') row.append(element('span', '', name));
    else row.append(name);
    const amount = element('strong', '', percent.format(change));
    if (change) amount.dataset.sign = change > 0 ? 'positive' : 'negative';
    row.append(amount);
    return row;
  }

  function marketMoves(moves, caption) {
    const { card, body } = widget('portfolio moves', caption);
    const gainers = moves.filter(move => move.change > 0);
    const losers = moves.filter(move => move.change < 0);
    const breadth = element('div', 'news-market-breadth');
    for (const [label, count, sign] of [['Up', gainers.length, 'positive'],
      ['Flat', moves.length - gainers.length - losers.length, ''], ['Down', losers.length, 'negative']]) {
      const group = element('span', '', label + ' ');
      const value = element('strong', '', String(count));
      if (sign) value.dataset.sign = sign;
      group.append(value);
      breadth.append(group);
    }
    body.append(breadth);
    for (const [label, rows] of [['Gainers', gainers], ['Losers', [...losers].reverse()]]) {
      if (!rows.length) continue;
      body.append(element('h4', 'news-market-label', label));
      const list = element('ul', 'news-market-list');
      list.append(...rows.slice(0, 3).map(({ stock, change }) => moveRow(researchLink(stock), change)));
      body.append(list);
    }
    return card;
  }

  function sectorMoves(moves, caption) {
    const sectors = new Map();
    for (const { stock, change } of moves) {
      if (!stock.cluster) continue;
      const label = window.ResearchCopy.sector(stock.cluster);
      if (!sectors.has(label)) sectors.set(label, []);
      sectors.get(label).push(change);
    }
    if (!sectors.size) return null;
    const { card, body } = widget('portfolio sectors', caption);
    const list = element('ul', 'news-market-list');
    const ranked = [...sectors].map(([label, changes]) => ({
      label, count: changes.length, change: changes.reduce((sum, value) => sum + value, 0) / changes.length
    })).sort((a, b) => b.change - a.change);
    for (const sector of ranked) {
      const row = moveRow(sector.label, sector.change);
      row.title = sector.count + (sector.count === 1 ? ' holding' : ' holdings') + ' · equal-weight EUR price change';
      list.append(row);
    }
    body.append(list);
    return card;
  }

  function render(container, { snapshot, holdings = [], quoteEUR, fxRate }) {
    const now = Date.now();
    const unique = [...new Map(holdings.map(stock => [stock.ticker, stock])).values()];
    const cards = [marketPulse(snapshot, now)];
    const moves = comparableMoves(unique, quoteEUR, fxRate, now);
    if (moves.length) {
      const caption = dateLabel.format(Date.parse(moves[0].start)) + '–' + dateLabel.format(Date.parse(moves[0].end))
        + ' · ' + moves.length + '/' + unique.length + ' holdings';
      cards.push(marketMoves(moves, '1D in EUR · ' + caption), sectorMoves(moves, 'Equal-weight 1D · ' + caption));
    }
    container.replaceChildren(...cards.filter(Boolean));
  }

  window.TreehouseNewsMarket = Object.freeze({ render });
})();
