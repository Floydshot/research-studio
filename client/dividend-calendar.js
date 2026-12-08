function buildDividendCalendar(holdings, quoteEUR, taxRate) {
  const months = Array.from({length: 12}, () => ({total: 0, payments: []}));
  const unavailable = [];
  const isoDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

  for (const {ticker, name, stock, value} of holdings) {
    const history = stock?.dividend_growth;
    if (history?.status === 'no_dividend' && stock.dividend_annual === 0) continue;
    const end = history?.end;
    if (!isoDay(end) || history.currency !== stock.currency || history.date_basis !== 'ex_dividend_date'
        || !Array.isArray(history.cash_events)) {
      unavailable.push(name);
      continue;
    }

    // Match the trailing annual dividend window, then present the observed
    // payments in January–December order on today's holdings.
    const anniversary = (Number(end.slice(0, 4)) - 1) + end.slice(4);
    const start = isoDay(anniversary) ? anniversary : anniversary.slice(0, 8) + '28';
    const events = history.cash_events.filter(event => isoDay(event?.date) && event.date > start && event.date <= end)
      .sort((a, b) => a.date.slice(5).localeCompare(b.date.slice(5)));
    const annualCash = events.reduce((sum, event) => sum + event.amount, 0);
    if (!events.length && stock.dividend_annual === 0) continue;
    const quote = quoteEUR(stock);
    const netPerUnit = value / quote?.value / quote?.fx?.rate * (1 - taxRate);
    if (!events.length || events.some(event => !Number.isFinite(event.amount) || event.amount <= 0)
        || !Number.isFinite(netPerUnit) || netPerUnit <= 0
        || Number.isFinite(stock.dividend_annual) && Math.abs(annualCash - stock.dividend_annual) > .00001) {
      unavailable.push(name);
      continue;
    }

    events.forEach((event, index) => {
      const month = months[Number(event.date.slice(5, 7)) - 1];
      const net = event.amount * netPerUnit;
      month.payments.push({ticker, name, number: index + 1, count: events.length, net});
      month.total += net;
    });
  }

  for (const month of months) {
    month.payments.sort((a, b) => a.name.localeCompare(b.name, 'de') || a.ticker.localeCompare(b.ticker) || a.number - b.number);
  }
  const quarters = Array.from({length: 4}, (_, index) => {
    const quarterMonths = months.slice(index * 3, index * 3 + 3);
    return {months: quarterMonths, total: quarterMonths.reduce((sum, month) => sum + month.total, 0)};
  });
  return {quarters, total: quarters.reduce((sum, quarter) => sum + quarter.total, 0), unavailable};
}

if (typeof window !== 'undefined') window.buildDividendCalendar = buildDividendCalendar;
if (typeof module !== 'undefined') module.exports = {buildDividendCalendar};
