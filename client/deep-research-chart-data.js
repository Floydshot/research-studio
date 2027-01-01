'use strict';

(() => {
  const filings = Object.freeze({META:'/client/deep-research-meta.json',AMZN:'/client/deep-research-amazon.json'});
  const industryMetrics = Object.freeze({
    bankTotalIncome: {label:'Erträge',unit:'money'},
    netInterestIncome: {label:'Zinsüberschuss',unit:'money'},
    netFeeIncome: {label:'Provisionsüberschuss',unit:'money'},
    insuranceRevenue: {label:'Versicherungsumsatz (IFRS 17)',unit:'money'},
    reinsuranceRevenue: {label:'Rückversicherungsumsatz (IFRS 17)',unit:'money'},
    grossWrittenPremiumsAndOtherRevenue: {label:'Gebuchte Bruttoprämien und sonstige Umsätze',unit:'money'},
    operatingCapitalGeneration: {label:'Operative Kapitalgenerierung',unit:'money'},
    insuranceServiceResult: {label:'Versicherungstechnisches Ergebnis',unit:'money'},
    operatingResult: {label:'Operatives Ergebnis',unit:'money'},
    combinedRatio: {label:'Schaden-Kosten-Quote',unit:'percent'},
    cet1Ratio: {label:'Harte Kernkapitalquote (CET1)',unit:'percent'},
    solvencyRatio: {label:'Solvenzquote',unit:'percent'},
    returnOnEquity: {label:'Eigenkapitalrendite',unit:'percent'},
    costIncomeRatio: {label:'Aufwands-Ertrags-Quote',unit:'percent'},
    netIncomeAttributable: {label:'Gewinn der Anteilseigner',unit:'money'},
    rentalRevenue: {label:'Mieterträge inkl. Erstattungen',unit:'money'},
    ffo: {label:'Funds from Operations (FFO)',unit:'money'},
    affo: {label:'Adjusted Funds from Operations (AFFO)',unit:'money'},
    affoPerShare: {label:'AFFO je Aktie',unit:'per-share'},
    occupancy: {label:'Vermietungsquote',unit:'percent'}
  });

  function reportMetrics(filing) {
    if (!filing) return {};
    const rows = [...(filing.annual ?? []),...(filing.quarters ?? [])];
    return Object.fromEntries(Object.entries({...industryMetrics,...filing.industryMetrics}).filter(([key,metric])=>
      typeof metric?.label==='string' && ['money','percent','per-share','shares','multiple','count'].includes(metric.unit) &&
      rows.some(row=>Number.isFinite(row[key]))));
  }

  function interimPeriods(filing) {
    return (filing?.quarters ?? []).some(row=>row.periodType && row.periodType!=='quarter' || /^H[12]\b|9M|6M|YTD/i.test(row.period ?? ''));
  }

  const filingRequests = new Map();
  const quarterlyRequests = new WeakMap();
  const quarterEnd = new Intl.DateTimeFormat('de-DE',{timeZone:'UTC',dateStyle:'medium'});
  let earningsRequest, amazonHistoryRequest, quarterlyIndexRequest;
  const dayMs = 86400000;
  const isoDay = time => new Date(time).toISOString().slice(0,10);
  const validDay = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && isoDay(Date.parse(date)) === date;
  const positive = amount => Number.isFinite(amount) && amount > 0;

  function hasFinancials(stock) {
    return /^[A-Z0-9][A-Z0-9.-]{0,20}$/.test(stock?.ticker ?? '');
  }

  function quarterlyIndex() {
    quarterlyIndexRequest ??= fetch('/research/quarterly/index.json',{signal:AbortSignal.timeout(6000)})
      .then(response => response.ok ? response.json() : null)
      .then(value => value?.version===1 && Array.isArray(value.stocks) ? value : null)
      .catch(() => null)
      .then(value => {
        if (!value) quarterlyIndexRequest = undefined;
        return value;
      });
    return quarterlyIndexRequest;
  }

  function readQuarterly(stock) {
    if (stock.asset_type==='etf') return Promise.resolve(null);
    if (!quarterlyRequests.has(stock)) {
      quarterlyRequests.set(stock,fetch('/research/quarterly/'+encodeURIComponent(stock.ticker)+'.json',{signal:AbortSignal.timeout(6500)})
        .then(response => response.ok ? response.json() : null)
        .then(data => data?.version===1 && data.ticker===stock.ticker &&
          (!stock.isin || stock.isin===data.isin) ? data : null)
        .catch(() => null)
        .then(data=>{
          if (!data) quarterlyRequests.delete(stock);
          return data;
        }));
    }
    return quarterlyRequests.get(stock);
  }

  function reportPeriods(released, incoming) {
    const rows = new Map((released ?? []).filter(row=>validDay(row.periodEnd)).map(row=>[row.periodEnd,row]));
    for (const row of incoming ?? []) {
      if (!validDay(row.periodEnd) || !positive(row.revenue)) continue;
      const comparable = [...rows.values()].filter(item=>
        item.periodEnd===row.periodEnd || (item.providerPeriodEnd || row.providerPeriodEnd) &&
        Math.abs(Date.parse(item.periodEnd)-Date.parse(row.periodEnd))<=8*dayMs);
      if (comparable.length===0) rows.set(row.periodEnd,row);
      if (comparable.length===1) {
        const [archived] = comparable;
        rows.set(archived.periodEnd,{
          ...row,...Object.fromEntries(Object.entries(archived).filter(([,value])=>value!=null)),
          reportedAt:archived.reportedAt ?? row.reportedAt,
          releaseSource:archived.releaseSource ?? row.releaseSource,
          releaseTiming:archived.releaseTiming ?? row.releaseTiming,
          period:archived.period || row.period,
        });
      }
    }
    return [...rows.values()].sort((a,b)=>a.periodEnd.localeCompare(b.periodEnd));
  }

  function mergeQuarterly(released, fresh) {
    if (!fresh || !/^[A-Z]{3}$/.test(fresh.currency ?? '')) return released;
    if (!released) return fresh.annual?.length ? {...fresh,freeCashFlowBasis:'cashCapex'} : null;
    if (released.fund || released.currency!==fresh.currency || released.isin && released.isin!==fresh.isin) return released;
    const quarters = interimPeriods(released) ? released.quarters : reportPeriods(released.quarters,fresh.quarters);
    return {...released,
      profile:{...fresh.profile,...released.profile},
      annual:reportPeriods(released.annual,fresh.annual),quarters,
      quarterlyDocuments:fresh.quarterlyDocuments,
      dividendHistory:fresh.dividendHistory,
      quarterlyStatus:fresh.status,
      financialsCheckedAt:fresh.financialsCheckedAt,
      sources:[...released.sources ?? [],...fresh.sources ?? []].filter((source,index,all)=>
        index===all.findIndex(item=>item.url===source.url)),
    };
  }

  function financials(stock) {
    if (!hasFinancials(stock)) return Promise.resolve(null);
    const {ticker} = stock;
    if (!filingRequests.has(ticker)) {
      const path = Object.hasOwn(filings,ticker) ? filings[ticker] : '/client/deep-research-filing/'+encodeURIComponent(ticker)+'.json';
      const released = fetch(path,{signal:AbortSignal.timeout(8000)})
        .then(response => {
          if (response.status===404) return null;
          if (!response.ok) throw new Error('Financial reports are unavailable');
          return response.json();
        })
        .then(report => {
          if (!report) return null;
          if (report.ticker !== ticker || !/^[A-Z]{3}$/.test(report.currency) || (!report.fund && !report.annual?.length) ||
              stock.isin && report.isin && stock.isin !== report.isin) throw new Error('Financial reports do not match this security');
          const interim = report.interim ?? [];
          if (!report.quarters?.length && interim.length) {
            return {...report,quarters:interim.map(row=>({...row,periodType:row.periodType ?? 'interim'}))};
          }
          return report;
        })
        .catch(() => {
          filingRequests.delete(ticker);
          return null;
        });
      const request = Promise.all([released,readQuarterly(stock)]).then(([archive,fresh])=>mergeQuarterly(archive,fresh));
      filingRequests.set(ticker,request);
    }
    return filingRequests.get(ticker);
  }

  function earningsArchive() {
    earningsRequest ??= fetch('/client/deep-research-earnings.json',{signal:AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Earnings history is unavailable');
        return response.json();
      })
      .catch(() => {
        earningsRequest = undefined;
        return null;
      });
    return earningsRequest;
  }

  function amazonChartHistory(stock) {
    if (stock.ticker !== 'AMZN') return null;
    amazonHistoryRequest ??= fetch('/client/deep-research-amazon-history.json',{signal:AbortSignal.timeout(8000)})
      .then(response => {
        if (!response.ok) throw new Error('Amazon chart history is unavailable');
        return response.json();
      })
      .then(history => {
        if (history.version !== 1 || history.ticker !== 'AMZN' || history.currency !== 'USD' ||
            history.isin !== 'US0231351067' || !Array.isArray(history.annual) ||
            !Array.isArray(history.quarters) || !Array.isArray(history.sources)) {
          throw new Error('Amazon chart history does not match this security');
        }
        return history;
      })
      .catch(() => {
        amazonHistoryRequest = undefined;
        return null;
      });
    return amazonHistoryRequest;
  }

  function mergePeriods(historical, current) {
    const periods = new Map(
      [...historical,...current ?? []].filter(row => validDay(row?.periodEnd)).map(row => [row.periodEnd,row])
    );
    return [...periods.values()].sort((a,b) => a.periodEnd.localeCompare(b.periodEnd));
  }

  async function chartFinancials(stock) {
    if (stock?.currency !== 'USD') return financials(stock);
    const [current,archive,amazon] = await Promise.all([financials(stock),earningsArchive(),amazonChartHistory(stock)]);
    const report = amazon && (!stock.isin || stock.isin === amazon.isin) ? {
      ...(current ?? {ticker:amazon.ticker,isin:amazon.isin,currency:amazon.currency}),
      annual:mergePeriods(amazon.annual,current?.annual),
      quarters:mergePeriods(amazon.quarters,current?.quarters),
      sources:[...current?.sources ?? [],...amazon.sources]
    } : current;
    if (report && report.currency !== 'USD') return report;
    const history = archive && Object.hasOwn(archive,stock.ticker) ? archive[stock.ticker] : null;
    const cik = /^https:\/\/data\.sec\.gov\/api\/xbrl\/companyfacts\/CIK(\d{10})\.json$/.exec(history?.source ?? '')?.[1];
    if (!cik || !Array.isArray(history.quarters)) return report;
    const today = isoDay(Date.now());
    const quarters = new Map((report?.quarters ?? []).map(row => [row.periodEnd,row]));
    for (const [periodEnd,reportedAt,dilutedEps,accession,basis] of history.quarters) {
      if (Number.isFinite(quarters.get(periodEnd)?.dilutedEps) || !validDay(periodEnd) || !validDay(reportedAt) ||
          reportedAt < periodEnd || reportedAt > today || !Number.isFinite(dilutedEps)) continue;
      const sourceUrl = /^\d{10}-\d{2}-\d{6}$/.test(accession) ?
        `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll('-','')}/${accession}-index.html` :
        history.releases?.includes(accession) && /^https:\/\//.test(accession) ? accession : history.source;
      const currentQuarter = quarters.get(periodEnd) ?? {
        period:quarterEnd.format(Date.parse(periodEnd)),periodEnd,reportedAt,sourceUrl
      };
      quarters.set(periodEnd,{
        ...currentQuarter,dilutedEps,epsSourceUrl:sourceUrl,
        dilutedEpsBasis:basis === 'fy-minus-9m' ? 'Geschäftsjahr abzüglich der ersten neun Monate, splitbereinigt' : 'Verwässertes Ergebnis je Aktie, splitbereinigt'
      });
    }
    if (!quarters.size) return report;
    return {
      ...(report ?? {ticker:stock.ticker,currency:'USD',annual:[],partial:true}),
      quarters:[...quarters.values()].sort((a,b) => a.periodEnd.localeCompare(b.periodEnd)),
      sources:[...report?.sources ?? [],{label:'SEC EDGAR · Historisches verwässertes Ergebnis je Aktie',url:history.source}]
    };
  }

  async function load(stock,{fxRate,signal} = {}) {
    signal?.throwIfAborted();
    const today = isoDay(Date.now());
    const fx = (currency,date) => currency === 'EUR' ? {rate:1} : fxRate?.(currency,date);
    const eur = window.TreehouseEurMarket;
    const market = await window.TreehousePerformance.marketFor(stock,window.TreehousePerformanceModel,item => eur.quote(item,fx));
    signal?.throwIfAborted();
    const usesListing = market?.priceCurrency === 'EUR';
    const direct = stock.currency === 'EUR' || usesListing;
    const byDate = new Map();
    const put = (date,close) => {
      if (validDay(date) && date <= today && positive(close)) byDate.set(date,{date,close});
    };
    for (const {date,close} of market?.rows ?? []) put(date,close);
    const lastArchive = [...byDate.keys()].at(-1);
    const sources = new Map((market?.sources ?? []).filter(([,url]) => /^https:\/\//.test(url) &&
      !/cnn\.com|sec\.gov|\bearnings\b/i.test(url)).map(([label,url]) => [url,label]));

    if (usesListing) {
      // Extend the archive only on its identified EUR listing and known daily observations.
      for (const row of eur.listingHistory(stock)) {
        if (row.quoteSymbol === market.quoteSymbol && row.date > lastArchive) put(row.date,row.close);
      }
    } else {
      const returns = stock.price_returns;
      if (returns?.basis === 'price_return' && returns.currency === stock.currency &&
          ['live','previous'].includes(returns.source_status) && validDay(returns.as_of)) {
        for (const [date,close] of returns.recent_closes ?? []) {
          if (date > returns.as_of || lastArchive && date <= lastArchive) continue;
          const rate = fx(stock.currency,date)?.rate;
          if (positive(rate)) put(date,close/rate);
        }
        if (/^https:\/\//.test(returns.source_url ?? '')) sources.set(returns.source_url,'Schlusskurse');
      }
      if (!direct && byDate.size && ![...sources.keys()].some(url => url.includes('ecb.europa.eu'))) {
        sources.set(eur.source,'EZB-Referenzkurse');
      }
    }

    const rows = [...byDate.values()].sort((a,b) => a.date.localeCompare(b.date));
    return {
      ticker:stock.ticker,currency:'EUR',rows,
      quoteSymbol:usesListing ? market.quoteSymbol : stock.ticker,
      quoteCurrency:usesListing ? 'EUR' : stock.currency,
      basis:usesListing ? `Schlusskurse ${market.quoteSymbol} in EUR` : direct ? 'Schlusskurse in EUR' : 'Schlusskurse in EUR zum historischen EZB-Referenzkurs',
      sources:[...sources].map(([url,label]) => [label,url]),
      coverageStart:rows[0]?.date,coverageEnd:rows.at(-1)?.date
    };
  }

  function periodStart(end,range) {
    if (range === 'ytd') return `${Number(end.slice(0,4))-1}-12-31`;
    if (range === '1w') return isoDay(Date.parse(end)-7*dayMs);
    const months = {'1m':1,'3m':3,'6m':6,'1y':12,'3y':36,'5y':60,'10y':120}[range];
    if (!months) return null;
    const date = new Date(Date.parse(end));
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth()-months+1);
    date.setUTCDate(0);
    date.setUTCDate(Math.min(day,date.getUTCDate()));
    return isoDay(date.getTime());
  }

  function view(series,{range = 'max',normalized = false,from,through} = {}) {
    const available = series.filter(item => item?.rows.length);
    const missing = series.filter(item => !item?.rows.length).map(item => item?.ticker);
    const lookups = available.map(item => new Map(item.rows.map(row => [row.date,row])));
    const dates = [...(lookups[0]?.keys() ?? [])].filter(date =>
      (!validDay(from) || date >= from) && (!validDay(through) || date <= through) &&
      lookups.every(lookup => lookup.has(date)));
    const end = dates.at(-1);
    const start = !validDay(from) && end ? periodStart(end,range) : null;
    const opening = start ? dates.findLastIndex(date => date <= start) : 0;
    const selected = range === '1d' && !validDay(from) ? dates.slice(-2) : dates.slice(Math.max(0,opening));
    if (!selected.length) return {series:[],from:null,through:null,missing};
    const first = selected[0];
    return {
      series:available.map((item,index) => {
        const lookup = lookups[index];
        const baseline = lookup.get(first).close;
        const rows = selected.map(date => {
          const row = lookup.get(date);
          return {...row,value:normalized ? (row.close/baseline-1)*100 : row.close};
        });
        return {...item,rows};
      }),
      from:first,through:end,missing
    };
  }

  window.TreehouseResearchChartData = Object.freeze({hasFinancials,financials,quarterlyIndex,readQuarterly,chartFinancials,load,view,reportMetrics,interimPeriods});
})();
