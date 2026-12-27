'use strict';

(() => {
  const ticker = 'AMZN';
  const isin = 'US0231351067';
  const splitDate = '2022-06-06';
  const nativePriceSource = 'https://www.nasdaq.com/market-activity/stocks/amzn/historical';
  const nativeFxBasis = 'Schlusskurse in EUR zum historischen EZB-Referenzkurs';
  const dayMs = 864e5;
  const priceMethod = 'Splitbereinigter Nasdaq-Schlusskurs zum Periodenende oder am letzten Handelstag davor, in USD zum historischen EZB-Referenzkurs zurückgerechnet.';
  const reportedMethod = 'Verwendet die später veröffentlichten Ist-Zahlen der dargestellten Periode.';
  const definitions = Object.freeze({
    priceEarnings: Object.freeze({
      label:'KGV', unit:'multiple',
      description:`${priceMethod} Dividiert durch das verwässerte Ergebnis je Aktie der letzten vier Geschäftsquartale. ${reportedMethod}`
    }),
    priceSales: Object.freeze({
      label:'KUV', unit:'multiple',
      description:`${priceMethod} Multipliziert mit den am Periodenende ausstehenden Aktien und dividiert durch den Umsatz der letzten zwölf Monate. ${reportedMethod}`
    }),
    priceFreeCashFlow: Object.freeze({
      label:'Kurs/Free Cashflow', unit:'multiple',
      description:`${priceMethod} Multipliziert mit den am Periodenende ausstehenden Aktien und dividiert durch den freien Cashflow der letzten zwölf Monate nach Amazon-Definition. ${reportedMethod}`
    })
  });
  const positive = value => Number.isFinite(value) && value > 0;

  function timeForDay(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
    const time = Date.parse(day);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === day ? time : NaN;
  }

  function quarterIndex(day) {
    const time = timeForDay(day);
    if (!Number.isFinite(time)) return NaN;
    const date = new Date(time);
    const month = date.getUTCMonth() + 1;
    const nextDay = new Date(time + dayMs);
    return month % 3 === 0 && nextDay.getUTCDate() === 1 ? date.getUTCFullYear() * 4 + month / 3 - 1 : NaN;
  }

  function latestClose(quotes, time) {
    let left = 0;
    let right = quotes.length;
    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      if (quotes[middle].time <= time) left = middle + 1;
      else right = middle;
    }
    const close = quotes[left - 1];
    return close && time - close.time <= 7 * dayMs ? close : null;
  }

  function trailingTotal(quarters, key) {
    if (quarters.length !== 4 || !quarters.every(quarter => Number.isFinite(quarter?.[key]))) return null;
    return quarters.reduce((sum,quarter) => sum + quarter[key],0);
  }

  function periodMetrics({stock, filing, periods, quotes, fxRate}) {
    const result = new Map();
    if (stock?.ticker !== ticker || stock.currency !== 'USD' || (stock.isin && stock.isin !== isin) ||
        filing?.ticker !== ticker || filing.currency !== 'USD' || (filing.isin && filing.isin !== isin) ||
        quotes?.ticker !== ticker || quotes.currency !== 'EUR' ||
        (quotes.priceBasis !== 'native-fx' && quotes.basis !== nativeFxBasis) ||
        !quotes.sources?.some(([,url]) => url === nativePriceSource) ||
        typeof fxRate !== 'function') return result;

    const closes = (quotes.rows ?? []).map(({date,close}) => ({date,close,time:timeForDay(date)}))
      .filter(({time,close}) => Number.isFinite(time) && positive(close))
      .sort((a,b) => a.time - b.time);
    const quarterly = new Map((filing.quarters ?? []).map(row => [quarterIndex(row.periodEnd),row])
      .filter(([index]) => Number.isFinite(index)));
    const annual = new Map((filing.annual ?? []).map(row => [row.periodEnd,row]));

    for (const period of periods ?? []) {
      const date = period.date ?? period.periodEnd;
      const index = quarterIndex(date);
      if (!Number.isFinite(index) || period.estimate || period.estimated) continue;
      const trailing = [-3,-2,-1,0].map(offset => quarterly.get(index + offset));
      const fiscalYear = date.endsWith('-12-31') ? annual.get(date) : null;
      const fiscalQuarter = trailing.at(-1);
      if (!fiscalYear && !fiscalQuarter) continue;

      const close = latestClose(closes,timeForDay(date));
      if (!close) continue;
      const fx = fxRate('USD',close.date);
      if (!positive(fx?.rate) || (fx.as_of && (fx.as_of > close.date ||
          close.time - timeForDay(fx.as_of) > 4 * dayMs || !Number.isFinite(timeForDay(fx.as_of))))) continue;
      const price = close.close * fx.rate;
      if (!positive(price)) continue;
      const earnings = trailingTotal(trailing,'dilutedEps');
      const equity = fiscalYear?.sharesOutstanding ?? fiscalQuarter?.sharesOutstanding;
      const marketCap = date >= splitDate && positive(equity) ? price * equity : null;
      const sales = fiscalYear?.revenue ?? trailingTotal(trailing,'revenue');
      const cashFlow = fiscalYear?.freeCashFlow ?? trailingTotal(trailing,'freeCashFlow');
      const metrics = {};
      if (positive(earnings)) metrics.priceEarnings = price / earnings;
      if (positive(marketCap) && positive(sales)) metrics.priceSales = marketCap / sales;
      if (positive(marketCap) && positive(cashFlow)) metrics.priceFreeCashFlow = marketCap / cashFlow;
      if (Object.values(metrics).some(positive)) result.set(date,{
        ...Object.fromEntries(Object.entries(metrics).filter(([,value]) => positive(value))),
        quoteDate:close.date, quoteUsd:price
      });
    }
    return result;
  }

  const valuation = Object.freeze({periodMetrics,definitions});
  if (typeof module !== 'undefined') module.exports = valuation;
  else window.TreehouseResearchChartValuation = valuation;
})();
