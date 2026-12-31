import { readdir, readFile } from 'node:fs/promises';
import { validResearchIsin } from '../../server/deep-research.mjs';

const root = new URL('../../', import.meta.url);
const dayMs = 86_400_000;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString().slice(0, 10) === value;
const day = value => typeof value === 'string' && isDay(value.slice(0, 10)) ? value.slice(0, 10) : null;
const daysBetween = (start, end) => (Date.parse(end) - Date.parse(start)) / dayMs;
const mean = numbers => numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null;
const yahooHistory = symbol => 'https://finance.yahoo.com/quote/' + encodeURIComponent(symbol) + '/history/';

async function json(path) {
  return JSON.parse(await readFile(new URL(path, root), 'utf8'));
}

function marketStocks(market) {
  const byTicker = new Map();
  for (const stock of [...market.portfolios.flatMap(group => group.stocks), ...(market.security_universe?.stocks ?? [])]) {
    if (typeof stock?.ticker !== 'string') continue;
    const first = byTicker.get(stock.ticker);
    if (!first) byTicker.set(stock.ticker, stock);
    else if (!first.isin || !stock.isin || first.isin === stock.isin) {
      byTicker.set(stock.ticker, {...stock, ...first, field_metadata: {...stock.field_metadata, ...first.field_metadata}});
    }
  }
  return byTicker;
}

function chartSeries(data, ticker, asOf) {
  const result = data?.chart?.result?.[0];
  if (result?.meta?.symbol !== ticker || !/^[A-Z]{3}$/.test(result.meta.currency ?? '')) return null;
  const timeZone = result.meta.exchangeTimezoneName;
  if (!timeZone) return null;
  const tradingDay = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const closes = result.indicators?.quote?.[0]?.close;
  if (!Array.isArray(closes) || closes.length !== result.timestamp?.length) return null;
  const rows = result.timestamp.flatMap((stamp, index) => {
    const date = tradingDay.format(stamp * 1000);
    return date <= asOf && positive(closes[index]) ? [[date, closes[index]]] : [];
  });
  const splits = Object.values(result.events?.splits ?? {}).flatMap(split => {
    const date = tradingDay.format(split.date * 1000);
    return date <= asOf && positive(split.numerator) && positive(split.denominator)
      ? [{date, factor: split.numerator / split.denominator}] : [];
  });
  return rows.length ? { ticker, currency: result.meta.currency, rows, splits, source: yahooHistory(ticker) } : null;
}

// Reads only public native-listing closing prices. No Eulerpool company endpoint is involved.
export async function downloadReplayQuotes({ asOf, tickers, fetcher = fetch }) {
  if (!isDay(asOf)) throw new TypeError('Expected an ISO valuation day');
  const symbols = [...new Set(tickers)].filter(ticker => /^[A-Z0-9][A-Z0-9.-]{0,23}$/.test(ticker));
  const through = (Date.parse(asOf) + dayMs) / 1000;
  const since = through - Math.floor(365.25 * 7 * dayMs / 1000);
  const quotesByTicker = {};
  const unavailable = {};
  for (let index = 0; index < symbols.length; index += 5) {
    await Promise.all(symbols.slice(index, index + 5).map(async ticker => {
      try {
        const url = new URL('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ticker));
        url.search = new URLSearchParams({ period1: since, period2: through, interval: '1d', events: 'split' });
        const response = await fetcher(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
          signal: AbortSignal.timeout(14_000), redirect: 'error' });
        if (!response.ok) {
          unavailable[ticker] = 'HTTP ' + response.status;
          return;
        }
        const series = chartSeries(await response.json(), ticker, asOf);
        if (series) quotesByTicker[ticker] = series;
        else unavailable[ticker] = 'no-comparable-native-history';
      } catch {
        unavailable[ticker] = 'price-source-unavailable';
      }
    }));
  }
  return { asOf, quotesByTicker, unavailable };
}

export async function replayTickerUniverse(market = null) {
  const stocks = marketStocks(market ?? await json('data.json'));
  return [...stocks].filter(([, stock]) => !isFund(stock)).map(([ticker]) => ticker).sort();
}

function isFund(stock) {
  return ['etf', 'fund', 'index', 'crypto'].includes(stock.asset_type);
}

const reportFiles = [
  'hp-filings', 'floyd-finance', 'floyd-germany', 'floyd-industrials', 'floyd-us', 'universe',
  'ts-us', 'ts-japan', 'ts-zurich', 'ts-swiss-re-life', 'tsm', 'micron', 'reddit', 'meta', 'amazon'
];

const extraAnnualEPS = {
  'CS.PA': [2023, 3.13, '2024-07-01',
    'https://www-axa-com.cdn.axa-contento-118412.eu/www-axa-com/5de91dea-0eb8-4881-b6ed-68655fa6f13a_axa_urd2023_accessibleb_va.pdf'],
  'NN.AS': [2023, 4.04, '2025-02-20',
    'https://www.nn-group.com/site/binaries/content/assets/nn-group/financial-results/2024/nn-group-financial-supplement-2h24.pdf#page=11'],
  'HNR1.DE': [2023, 15.13, '2024-07-01',
    'https://assets.hannover-re.com/asset/533267266226/document_3vbe9u7skd27l46hfnb7r5ic1g/2023_GBKonzern_e.pdf?content-disposition=inline#page=239'],
  // The issuer's March 2024 earnings predate the subsequent 15-to-1 stock split.
  '8766.T': [2024, 351.59 / 15, '2024-05-20',
    'https://www.tokiomarinehd.com/en/ir/event/presentation/2023/qsbph40000002ear-att/4Q_FY2023_Summary_Report_e.pdf'],
  // The issuer's diluted denominator already reflects the April 2024 three-for-one split.
  '8725.T': [2024, 369266000000 / 1593189000, '2024-05-20',
    'https://storage.googleapis.com/disclosed-file-bucket-d4575ee/20240520501610/1/general.pdf#page=23']
};

// Each line is a reported input verified against its filing, with a conservative availability cutoff.
// Where a report offers both continuing and total EPS, the consolidated P&L convention is kept consistent across years.
const additionalAnnual = {
  'BNP.PA': [[2023, '2023-12-31', 8.58, '2025-07-01',
    'https://derivate.bnpparibas.com/globalassets/universal-registration-document-annual-financial-report-20243.pdf#page=292']],
  'G.MI': [[2023, '2023-12-31', 2.42, '2025-07-01',
    'https://www.generali.com/doc/jcr%3A259c5d6e-46f7-4a43-9512-58e5dcbd2a56/Annual%20Integrated%20Report%20and%20Consolidated%20Financial%20Statements%202024_Generali%20Group_final.pdf/lang%3Aen/lang%3Aen/Annual_Integrated_Report_and_Consolidated_Financial_Statements_2024_Generali_Group_final.pdf#page=352']],
  'NDA-FI.HE': [[2023, '2023-12-31', 1.37, '2024-02-05',
    'https://www.nordea.com/en/press/2024-02-05/fourth-quarter-and-full-year-results-2023']],
  'ASRNL.AS': [[2023, '2023-12-31', 5.26, '2024-07-01',
    'https://carbonaccountingfinancials.com/files/institutions_downloads/Annual-Report-2023-ASR-NL.pdf#page=233']],
  // The issuer's price denominator is total GAAP net assets from operations, including portfolio gains/losses.
  'CSWC': [
    [2023, '2023-03-31', 1.10, '2025-05-30', 'https://www.sec.gov/Archives/edgar/data/17313/000001731325000042/cswc-20250331.htm'],
    [2024, '2024-03-31', 2.05, '2025-05-30', 'https://www.sec.gov/Archives/edgar/data/17313/000001731325000042/cswc-20250331.htm'],
    [2025, '2025-03-31', 1.47, '2025-05-30', 'https://www.sec.gov/Archives/edgar/data/17313/000001731325000042/cswc-20250331.htm']
  ]
};

const shareCountReferences = {
  'ADS.DE': [
    [2023, 178557615, '2025-07-01', 'https://report.adidas-group.com/2024/en/consolidated-financial-statements/notes/notes-to-the-consolidated-income-statement/earnings-per-share.html'],
    [2024, 178563385, '2025-07-01', 'https://report.adidas-group.com/2024/en/consolidated-financial-statements/notes/notes-to-the-consolidated-income-statement/earnings-per-share.html'],
    [2025, 178565330, '2026-07-01', 'https://report.adidas-group.com/2025/en/consolidated-financial-statements/notes/notes-to-the-consolidated-income-statement/earnings-per-share.html']
  ],
  'BAS.DE': [
    [2023, 895077000, '2025-03-21', 'https://report.basf.com/2024/en/financial-statements/notes/earnings-per-share.html'],
    [2024, 894971000, '2025-03-21', 'https://report.basf.com/2024/en/financial-statements/notes/earnings-per-share.html'],
    [2025, 894057000, '2026-07-01', 'https://report.basf.com/2025/en/financial-statements/notes/earnings-per-share.html', 1.81]
  ],
  'EOAN.DE': [
    [2023, 2611000000, '2025-07-01', 'https://annualreport.eon.com/content/dam/eon-annualreport/documents/en/GB24-gesamt-EN_final.pdf#page=159', 0.20],
    [2024, 2612000000, '2025-07-01', 'https://annualreport.eon.com/content/dam/eon-annualreport/documents/en/GB24-gesamt-EN_final.pdf#page=159'],
    [2025, 2613000000, '2026-07-01', 'https://annualreport.eon.com/content/dam/eon-annualreport/documents/de/GB25-gesamt-DE_final.pdf#page=192']
  ],
  'JUN3.DE': [2023, 2024, 2025].map(year => [year, 102000000, '2026-07-01',
    'https://www.jungheinrich.com/en/investor-relations/about-our-share']),
  'MTX.DE': [
    [2023, 53691433, '2024-07-01', 'https://www.mtu.de/fileadmin/EN/5_Investors/7_Financial_Reports/PDFs/MTU_GB2023_en_locked.pdf', -1.90],
    [2024, 53778080 + 1321265, '2026-07-01', 'https://www.mtu.de/fileadmin/DE/5_Investoren/Financial_Report/2025_Results/MTUAeroEnginesAG_AnnualReport_2025_en_locked.pdf#page=279'],
    [2025, 53785595 + 1321265, '2026-07-01', 'https://www.mtu.de/fileadmin/DE/5_Investoren/Financial_Report/2025_Results/MTUAeroEnginesAG_AnnualReport_2025_en_locked.pdf#page=279']
  ],
  'SAP.DE': [[2023, 1180000000], [2024, 1180000000], [2025, 1175000000]].map(([year, shares]) => [
    year, shares, '2026-07-01', 'https://www.sap.com/docs/download/investors/2025/sap-2025-annual-report-form-20f.pdf#page=179'
  ]),
  '8630.T': [
    [2024, 991331000, '2025-06-27', 'https://www.sompo-hd.com/-/media/hd/en/files/doc/pdf/e_news2025/e_20250627_1.pdf?la=en#page=18'],
    [2025, 969006000, '2025-06-27', 'https://www.sompo-hd.com/-/media/hd/en/files/doc/pdf/e_news2025/e_20250627_1.pdf?la=en#page=18'],
    [2026, 913057000, '2026-05-20', 'https://www.sompo-hd.com/-/media/hd/en/files/doc/pdf/e_news2026/e_20260520_1.pdf?la=ja-JP#page=18']
  ],
  'ASRNL.AS': [
    [2023, 200483751, '2025-07-01', 'https://carbonaccountingfinancials.com/files/institutions_downloads/ASR-Annual-Report-2024.pdf#page=315'],
    [2024, 232443759, '2026-07-01', 'https://www.asrnl.com/-/media/files/asrnederland-nl/investor-relations/jaarverslagen/2025/2025-annual-report-asr.pdf#page=314'],
    [2025, 228088544, '2026-07-01', 'https://www.asrnl.com/-/media/files/asrnederland-nl/investor-relations/jaarverslagen/2025/2025-annual-report-asr.pdf#page=314']
  ]
};

const comparableInsuranceYears = new Map([
  ['8630.T', new Set([2024, 2025, 2026])],
  ['ASRNL.AS', new Set([2023, 2024, 2025])]
]);
const asrInsuranceRevenue = new Map([
  [2023, [8095000000, '2025-07-01', 'https://carbonaccountingfinancials.com/files/institutions_downloads/ASR-Annual-Report-2024.pdf#page=264']],
  [2024, [9601000000, '2026-07-01', 'https://www.asrnl.com/-/media/files/asrnederland-nl/investor-relations/jaarverslagen/2025/2025-annual-report-asr.pdf#page=263']],
  [2025, [10324000000, '2026-07-01', 'https://www.asrnl.com/-/media/files/asrnederland-nl/investor-relations/jaarverslagen/2025/2025-annual-report-asr.pdf#page=263']]
]);

function reportedDate(row) {
  return day(row.reportedAt ?? row.filedAt ?? row.publishedAt);
}

function useRow(row, asOf, allowUndated) {
  const end = day(row.periodEnd);
  const reported = reportedDate(row);
  const known = reported ?? day(row.knownBy);
  return end && end <= asOf && (known ? known <= asOf : allowUndated && end < asOf);
}

function annualRows(report, stock, asOf, allowUndated) {
  const sourceRows = [...(report?.annual ?? [])];
  const additional = extraAnnualEPS[stock.ticker];
  if (additional && additional[2] <= asOf) {
    const [year, dilutedEps, knownBy, epsSourceUrl] = additional;
    const existing = sourceRows.findIndex(row => row.year === year);
    if (existing >= 0 && !finite(sourceRows[existing].dilutedEps)) {
      sourceRows[existing] = {...sourceRows[existing], dilutedEps, knownBy, epsSourceUrl};
    }
  }
  for (const [year, periodEnd, dilutedEps, knownBy, epsSourceUrl] of additionalAnnual[stock.ticker] ?? []) {
    if (knownBy > asOf) continue;
    const existing = sourceRows.findIndex(row => row.year === year);
    if (existing === -1) sourceRows.push({year, periodEnd, dilutedEps, knownBy, sourceUrl: epsSourceUrl, epsSourceUrl});
    else if (stock.ticker === 'CSWC' || !finite(sourceRows[existing].dilutedEps)) {
      sourceRows[existing] = {...sourceRows[existing], dilutedEps, epsSourceUrl};
    }
  }
  const sharesByYear = new Map((shareCountReferences[stock.ticker] ?? []).filter(([, , knownBy]) => knownBy <= asOf)
    .map(([year, dilutedShares, knownBy, sourceUrl, dilutedEps]) => [year, {dilutedShares, knownBy, sourceUrl, dilutedEps}]));
  const references = stock.field_metadata?.hist_pe;
  const epsAvailable = day(references?.verified_at) && references.verified_at <= asOf;
  const byYear = new Map((epsAvailable ? references.observations ?? [] : []).map(row => [row.fiscal_year, row]));
  return sourceRows.filter(row => Number.isInteger(row.year) && useRow(row, asOf, allowUndated))
    .map(row => {
      const observed = byYear.get(row.year);
      const eps = observed?.diluted_eps ?? observed?.reported_eps;
      const verifiedEps = !finite(row.dilutedEps) && finite(eps) && (observed.currency ?? stock.currency) === report.currency
        ? {dilutedEps: eps, epsSourceUrl: observed.eps_source_url} : {};
      const shares = sharesByYear.get(row.year);
      if (!shares) return {...row, ...verifiedEps};
      const shareEps = finite(shares.dilutedEps) ? {dilutedEps: shares.dilutedEps, epsSourceUrl: shares.sourceUrl} : {};
      const insurance = stock.ticker === 'ASRNL.AS' && asrInsuranceRevenue.get(row.year);
      const revenue = insurance && insurance[1] <= asOf ? { insuranceRevenue:insurance[0], revenueSourceUrl:insurance[2] } : {};
      return {...row, ...verifiedEps, ...shareEps, ...revenue, dilutedShares: shares.dilutedShares, sharesSourceUrl: shares.sourceUrl};
    })
    .sort((left, right) => left.periodEnd.localeCompare(right.periodEnd));
}

function financialSector(stock) {
  return /versicher|banken|banking|financials|finance|private credit|\bBDC\b|finanzen/i.test(stock.sector ?? stock.cluster ?? '');
}

function comparableSector(stock, financial) {
  if (financial) return 'Financials';
  const classification = stock.sector ?? stock.cluster ?? '';
  if (/semiconductor|semiconducter|cybersecurity|SaaS|technolog/i.test(classification)) return 'Information Technology';
  if (/auto|Automobil|konsum|consumer discretionary/i.test(classification)) return 'Consumer Discretionary';
  if (/kommunikation|communication/i.test(classification)) return 'Communication Services';
  if (/energie|energy/i.test(classification)) return 'Energy';
  if (/rohstoff|bergbau|chemie|materials/i.test(classification)) return 'Materials';
  if (/industrial|industrie|logistik/i.test(classification)) return 'Industrials';
  if (/pharma|gesundheit|health care/i.test(classification)) return 'Health Care';
  if (/versorger|utilities/i.test(classification)) return 'Utilities';
  if (/immobilien|real estate/i.test(classification)) return 'Real Estate';
  return classification || null;
}

function snapshotFx(source, market, asOf) {
  const indices = new Map(source.currencies.map((currency, index) => [currency, index + 1]));
  const currencyRate = (row, currency) => currency === 'EUR' ? 1 : row[indices.get(currency)];
  const dailyRates = new Map(source.rows.map(row => [row[0], row]));
  function rate(from, to, start, end) {
    if (from === to) return 1;
    if (!(from === 'EUR' || indices.has(from)) || !(to === 'EUR' || indices.has(to))) return null;
    if (!isDay(start) || !isDay(end) || start >= end) return null;
    return mean(source.rows.flatMap(row => {
      if (row[0] <= start || row[0] > end) return [];
      const numerator = currencyRate(row, to), denominator = currencyRate(row, from);
      return positive(numerator) && positive(denominator) ? [numerator / denominator] : [];
    }));
  }

  function spot(currency) {
    if (currency === 'EUR') return {rate: 1, date: asOf};
    const current = market.fx_rates;
    if (day(current?.as_of) && current.as_of <= asOf && daysBetween(current.as_of, asOf) <= 7 && positive(current.rates?.[currency])) {
      return {rate: current.rates[currency], date: current.as_of};
    }
    for (let offset = 0; offset < 7; offset++) {
      const date = new Date(Date.parse(asOf) - offset * dayMs).toISOString().slice(0, 10);
      const row = dailyRates.get(date);
      if (row && positive(currencyRate(row, currency))) return {rate: currencyRate(row, currency), date};
    }
    return null;
  }
  return { rate, spot, source: source.source };
}

function priorYear(end) {
  const prior = Number(end.slice(0, 4)) - 1 + end.slice(4);
  return isDay(prior) ? prior : prior.slice(0, -2) + '28';
}

function shareMetrics(row, report, stock, targetCurrency, start, fx) {
  const issued = [row.dilutedShares, row.basicShares, row.sharesOutstanding].find(positive);
  const eps = [row.dilutedEps, row.basicEps].find(finite);
  const netIncome = row.netIncomeAttributable;
  const impliedDilutedShares = finite(eps) && eps !== 0 && finite(netIncome) && positive(netIncome / eps)
    ? netIncome / eps : null;
  const shares = issued ?? impliedDilutedShares;
  const end = row.periodEnd;
  const documentedRatio = report?.shareBasis?.ordinarySharesPerAds;
  const ratio = positive(documentedRatio) ? documentedRatio : 1;
  const special = stock.ticker === 'TSM' && targetCurrency === 'USD' && report.currency === 'TWD'
    ? stock.field_metadata?.hist_pe?.observations?.find(item => item.fiscal_year === row.year && item.eps_unit === 'USD je ADS')
    : null;
  const rate = special && positive(special.annual_average_usd_twd)
    ? 1 / special.annual_average_usd_twd : fx.rate(report.currency, targetCurrency, start, end);
  const normalize = value => positive(rate) && finite(value) ? value * ratio * rate : null;
  const insuranceRevenue = comparableInsuranceYears.get(stock.ticker)?.has(row.year) && positive(row.insuranceRevenue);
  return {
    year: row.year, periodEnd: end, reportedAt: reportedDate(row), knownBy: row.knownBy ?? null,
    sourceUrl: row.sourceUrl ?? report.sources?.[0]?.url ?? report.sources?.[0]?.[1] ?? null,
    eps: special && finite(special.diluted_eps) ? special.diluted_eps : normalize(eps),
    salesPerShare: positive(shares) ? normalize((insuranceRevenue ? row.insuranceRevenue : row.revenue) / shares) : null,
    salesBasis: insuranceRevenue ? 'IFRS 17 insurance revenue' : null,
    revenueSourceUrl: row.revenueSourceUrl ?? null,
    operatingProfitPerShare: positive(shares) ? normalize(row.operatingIncome / shares) : null,
    sharesMillions: positive(shares) ? shares / ratio / 1e6 : null,
    sharesBasis: issued ? 'filed-shares' : impliedDilutedShares ? 'implied-from-attributable-profit-and-eps' : null,
    sharesSourceUrl: row.sharesSourceUrl ?? row.sourceUrl ?? report.sources?.[0]?.url ?? null,
    epsBasis: finite(row.dilutedEps) ? 'diluted-eps' : finite(row.basicEps) ? 'basic-eps' : null,
    epsSourceUrl: special?.eps_source_url ?? row.epsSourceUrl ?? row.sourceUrl ?? null,
    supplementReportedAt: row.supplementReportedAt, splitSourceUrl: row.splitSourceUrl,
    fxRate: rate, fxSource: special?.eps_source_url ?? (report.currency !== targetCurrency ? fx.source : null)
  };
}

function fiscalPrice(series, start, end) {
  const closes = series?.rows?.filter(([date, close]) => date > start && date <= end && positive(close)) ?? [];
  const enough = closes.length >= 190 && daysBetween(start, closes[0][0]) <= 20 && daysBetween(closes.at(-1)[0], end) <= 14;
  return { meanPrice: enough ? mean(closes.map(([, close]) => close)) : null, priceDays: closes.length,
    priceSource: series?.source ?? null };
}

const recentListings = {
  RDDT: {
    isin: 'US75734B1008', listedOn: '2024-03-21', currency: 'USD',
    source: 'https://www.sec.gov/Archives/edgar/data/1713445/000171344524000102/rddt-20240930.htm'
  }
};

function limitedSalesHistory(listing, isin, report, series, annual, history) {
  if (!listing || isin !== listing.isin || report?.currency !== listing.currency
    || series?.currency !== listing.currency || series.rows?.[0]?.[0] !== listing.listedOn
    || series.splits?.some(split => split.date >= listing.listedOn)) return null;
  const firstYear = Number(listing.listedOn.slice(0, 4));
  const periods = history.filter(row => row.year >= firstYear);
  if (periods.length < 2 || periods[0].year !== firstYear || periods[0].fiscalStart >= listing.listedOn) return null;
  const listingStart = new Date(Date.parse(listing.listedOn) - dayMs).toISOString().slice(0, 10);
  const rows = periods.map(row => {
    const filing = annual.find(({periodEnd}) => periodEnd === row.periodEnd);
    const start = row.year === firstYear ? listingStart : row.fiscalStart;
    const prices = fiscalPrice(series, start, row.periodEnd);
    // The IPO converted preferred shares midyear. Year-end common shares avoid mixing pre- and post-IPO share counts.
    const shares = filing?.sharesOutstanding;
    return {
      year: row.year, periodEnd: row.periodEnd, currency: listing.currency, ...prices,
      salesPerShare: positive(shares) && positive(filing?.revenue) ? filing.revenue / shares : null,
      sharesMillions: positive(shares) ? shares / 1e6 : null,
      start: row.year === firstYear ? listing.listedOn : new Date(Date.parse(start) + dayMs).toISOString().slice(0, 10)
    };
  });
  return { ...listing, rows, salesBasis: 'reported revenue per common share outstanding at fiscal year-end' };
}

const valuationMetrics = ['eps', 'salesPerShare', 'operatingProfitPerShare'];

function withReportedQuarters(report, supplemental, asOf) {
  if (!report || !supplemental) return report;
  const rows = new Map((report.quarters ?? []).map(row => [row.periodEnd, row]));
  for (const filing of supplemental) {
    if (!reportedDate(filing) || !useRow(filing, asOf, false)) continue;
    const base = rows.get(filing.periodEnd);
    if (base?.period !== undefined && base.period !== filing.period) continue;
    rows.set(filing.periodEnd, {
      ...filing, ...base, reportedAt: reportedDate(base ?? {}) ?? reportedDate(filing),
      dilutedEps: filing.dilutedEps ?? base?.dilutedEps,
      dilutedShares: filing.dilutedShares ?? base?.dilutedShares,
      epsSourceUrl: finite(filing.dilutedEps) ? filing.sourceUrl : base?.epsSourceUrl,
      sharesSourceUrl: positive(filing.dilutedShares) ? filing.sourceUrl : base?.sharesSourceUrl,
      supplementReportedAt: reportedDate(filing), splitSourceUrl: filing.splitSourceUrl ?? base?.splitSourceUrl
    });
  }
  return {...report, quarters: [...rows.values()]};
}

// Replace the previous year's year-to-date observations with the matched current ones.
// Per-share figures use share counts disclosed for each observation, even across buybacks.
function interimBridge(annual, filing, asOf) {
  if (!annual || !filing || !reportedDate(filing) || !useRow(filing, asOf, false)
    || filing.comparativePeriodEnd !== priorYear(filing.periodEnd)
    || filing.comparativePeriodEnd >= annual.periodEnd || filing.periodEnd <= annual.periodEnd) return null;
  const daysToInterim = daysBetween(annual.periodEnd, filing.periodEnd);
  if (daysToInterim < 70 || daysToInterim > 300) return null;
  function perShare(row, field) {
    const total = row[field];
    return positive(row.sharesMillions) && finite(total) ? total / row.sharesMillions : null;
  }
  const joins = {
    eps: [filing.current.eps, filing.prior.eps],
    salesPerShare: [perShare(filing.current, 'revenueMillions'), perShare(filing.prior, 'revenueMillions')],
    operatingProfitPerShare: [perShare(filing.current, 'operatingProfitMillions'), perShare(filing.prior, 'operatingProfitMillions')]
  };
  const omit = filing.excludeHistoricalMeasures ?? [];
  const basisByMeasure = {};
  const metrics = {};
  for (const key of valuationMetrics) {
    const [current, prior] = joins[key];
    const complete = !omit.includes(key) && [annual[key], current, prior].every(finite);
    metrics[key] = complete ? annual[key] + current - prior : (omit.includes(key) ? null : annual[key]);
    basisByMeasure[key] = complete ? 'fiscal-year-plus-matched-interim-change' : finite(metrics[key]) ? 'last-annual' : 'missing';
  }
  if (!Object.values(basisByMeasure).includes('fiscal-year-plus-matched-interim-change')) return null;
  return {...metrics, year: annual.year, periodEnd: filing.periodEnd,
    reportedAt: filing.reportedAt, sourceUrl: filing.sourceUrl,
    basis: 'fiscal-year-plus-matched-interim-change', basisByMeasure,
    sharesMillions: filing.current.sharesMillions ?? annual.sharesMillions,
    sharesBasis: filing.sharesBasis ?? annual.sharesBasis,
    interimSources: [
      {periodEnd: annual.periodEnd, reportedAt: annual.reportedAt, sourceUrl: annual.sourceUrl,
        epsSourceUrl: annual.epsSourceUrl, sharesSourceUrl: annual.sharesSourceUrl},
      {periodEnd: filing.comparativePeriodEnd, sourceUrl: filing.comparativeSourceUrl ?? filing.sourceUrl},
      {periodEnd: filing.periodEnd, reportedAt: filing.reportedAt, sourceUrl: filing.sourceUrl}
    ], notes: filing.note ? [filing.note] : []};
}

function ttmMetrics(annual, report, stock, currency, asOf, allowUndated, fx) {
  const quarters = (report.quarters ?? []).filter(row => /^Q[1-4]\s+\d{4}$/.test(row.period ?? '')
    && useRow(row, asOf, allowUndated)).sort((left, right) => left.periodEnd.localeCompare(right.periodEnd)).slice(-4);
  if (quarters.length !== 4 || quarters.at(-1).periodEnd <= annual.periodEnd) return null;
  const ordered = quarters.slice(1).every((row, index) => {
    const gap = daysBetween(quarters[index].periodEnd, row.periodEnd);
    return gap >= 70 && gap <= 112;
  });
  if (!ordered) return null;
  const converted = quarters.map((row, index) => {
    const prior = quarters[index - 1]?.periodEnd ?? new Date(Date.parse(row.periodEnd) - 91 * dayMs).toISOString().slice(0, 10);
    return shareMetrics(row, report, stock, currency, prior, fx);
  });
  const basisByMeasure = {};
  const metrics = {};
  for (const key of valuationMetrics) {
    const values = converted.map(row => row[key]);
    const complete = values.every(finite);
    metrics[key] = complete ? values.reduce((total, value) => total + value, 0) : annual[key];
    basisByMeasure[key] = complete ? 'trailing-four-quarters' : finite(annual[key]) ? 'last-annual' : 'missing';
  }
  if (!Object.values(basisByMeasure).includes('trailing-four-quarters')) return null;
  const trailingShares = converted.map(row => row.sharesMillions);
  const sharesMillions = trailingShares.every(positive) ? mean(trailingShares) : annual.sharesMillions;
  return { ...metrics, year: annual.year, periodEnd: quarters.at(-1).periodEnd,
    basis: 'trailing-four-quarters-where-complete', basisByMeasure, sharesMillions,
    sharesBasis: trailingShares.every(positive) ? 'average-of-four-quarter-share-counts' : annual.sharesBasis,
    quarterSources: converted.map(row => ({periodEnd: row.periodEnd, reportedAt: row.reportedAt, sourceUrl: row.sourceUrl,
      epsSourceUrl: row.epsSourceUrl, sharesSourceUrl: row.sharesSourceUrl, sharesBasis: row.sharesBasis,
      supplementReportedAt: row.supplementReportedAt, splitSourceUrl: row.splitSourceUrl})) };
}

async function localHistories() {
  const [growth, amd, archives] = await Promise.all([
    json('purchase-timing/growth-market.json'), json('purchase-timing/amd-market.json'),
    readdir(new URL('public/performance-prices/', root))
  ]);
  const histories = new Map(growth.map(stock => [stock.ticker, { ...stock, source: stock.sources[0]?.[1] }]));
  histories.set('AMD', { currency: 'USD', rows: amd.rows.map(row => [row.date, row.usd]),
    source: yahooHistory('AMD') });
  for (const file of archives.filter(name => name.endsWith('.json'))) {
    const stock = await json('public/performance-prices/' + file);
    if (stock.priceCurrency !== stock.currency || histories.has(stock.ticker)) continue;
    histories.set(stock.ticker, { currency: stock.currency, rows: stock.rows,
      source: stock.sources?.[0]?.[1] ?? yahooHistory(stock.quoteSymbol ?? stock.ticker) });
  }
  return histories;
}

function chooseSecurity(stock, report, prices, fallbacks, asOf, fx, allowUndated, interimFiling) {
  const ticker = stock.ticker;
  const candidates = [...new Set([stock.isin, stock.eur_quote?.isin, report?.isin].filter(validResearchIsin))];
  const isin = candidates.length === 1 ? candidates[0] : null;
  const market = isin?.startsWith('US') && ticker !== 'TSM' && ticker !== 'RIO' ? 'us' : 'international';
  const financial = financialSector(stock);
  const fund = isFund(stock) || Boolean(report?.fund);
  const currency = /^[A-Z]{3}$/.test(stock.currency ?? '') ? stock.currency : null;
  const series = prices?.currency === currency ? prices : fallbacks?.currency === currency ? fallbacks : null;
  const quoteDate = day(stock.as_of);
  const nativeQuote = quoteDate && quoteDate <= asOf && daysBetween(quoteDate, asOf) <= 10 && positive(stock.price) && currency;
  const close = series?.rows?.findLast(([date, price]) => date <= asOf && daysBetween(date, asOf) <= 10 && positive(price));
  const quote = nativeQuote ? stock.price : close?.[1] ?? null;
  const annual = annualRows(report, stock, asOf, allowUndated);
  const qualityEntry = { ticker, isin, annual, currency: report?.currency, sector: comparableSector(stock, financial),
    market, financial, fund };
  const history = annual.slice(-4).map((row, index, rows) => {
    const previous = rows[index - 1];
    const start = previous?.year === row.year - 1 ? previous.periodEnd : priorYear(row.periodEnd);
    return { ...shareMetrics(row, report, stock, currency, start, fx), ...fiscalPrice(series, start, row.periodEnd), fiscalStart: start };
  }).slice(-3);
  const latestAnnual = history.at(-1) ?? null;
  const listingHistory = limitedSalesHistory(recentListings[ticker], isin, report, series, annual, history);
  const quarterlyTtm = latestAnnual && ttmMetrics(latestAnnual, report, stock, currency, asOf, allowUndated, fx);
  const interimCurrency = interimFiling?.currency ?? 'EUR';
  const comparableInterim = currency === interimCurrency && report?.currency === interimCurrency
    && (interimFiling?.isin ? interimFiling.isin === isin : interimCurrency === 'EUR');
  const interimTtm = comparableInterim ? interimBridge(latestAnnual, interimFiling, asOf) : null;
  const latestTtm = interimTtm && (!quarterlyTtm || interimTtm.periodEnd >= quarterlyTtm.periodEnd) ? interimTtm : quarterlyTtm;
  const latest = latestTtm ?? latestAnnual;
  const excludedMeasures = interimTtm ? (interimFiling.excludeHistoricalMeasures ?? []) : [];
  const comparableHistory = excludedMeasures.length ? history.map(row => {
    const comparable = {...row};
    for (const measure of excludedMeasures) comparable[measure] = null;
    return comparable;
  }) : history;
  const input = {
    ticker, name: report?.profile?.name ?? stock.name, isin, currency, latestAnnual, latestTtm, listingHistory,
    fairInput: { history: comparableHistory, latest, quote, currency, financial,
      insuranceSales: history.length === 3 && history.every(row => row.salesBasis === 'IFRS 17 insurance revenue') },
    provenance: {
      quoteDate: nativeQuote ? quoteDate : close?.[0] ?? null,
      quoteSource: nativeQuote ? yahooHistory(ticker) : series?.source ?? null,
      priceSource: series?.source ?? null, quoteCurrency: currency,
      reportingCurrency: report?.currency ?? null, fxForEUR: fx.spot(currency),
      shareBasis: report?.shareBasis ?? stock.share_basis ?? stock.share_class ?? null,
      publicationDatesMissing: annual.filter(row => !reportedDate(row)).length,
      flags: [
        !isin && 'unresolved-security-identity', !report && 'no-issuer-filings',
        !series && 'no-like-for-like-native-history', !positive(quote) && 'no-recent-quote',
        history.length < 3 && 'fewer-than-three-reported-fiscal-years',
        history.some(row => !positive(row.meanPrice)) && 'incomplete-daily-fiscal-price-history',
        excludedMeasures.length > 0 && 'historical-reporting-scope-change',
        latestAnnual && !latestAnnual.epsBasis && 'no-reported-eps',
        stock.ticker === '8766.T' && 'historical-jgaap-to-ifrs-transition',
        stock.ticker === '8725.T' && 'historical-jgaap-to-ifrs-transition'
      ].filter(Boolean)
    }
  };
  return { input, qualityEntry };
}

export async function loadReplayInputs({ asOf, quotesByTicker = {}, market = null }) {
  if (!isDay(asOf)) throw new TypeError('Expected an ISO valuation day');
  const snapshot = market ?? await json('data.json');
  const [data, hp, referenceFX, fallbacks, supplementalQuarters, interimFilings] = await Promise.all([
    Promise.all(reportFiles.map(file => json('client/deep-research-' + file + '.json'))),
    Promise.all(['aapl-msft-googl', 'amd-nvda-anet-panw', 'crwd-net-now'].map(file => json('client/deep-research-hp-' + file + '.json'))),
    json('client/fx-history.json'), localHistories(), json('client/valuation-reported-quarters.json'),
    json('scripts/data/eulerpool-filing-interim-jm-v1.json')
  ]);
  const overlay = Object.assign({}, ...hp);
  const reports = new Map(data.flatMap(group => group.ticker ? [[group.ticker, group]] : Object.entries(group)));
  const stocks = marketStocks(snapshot);
  const fx = snapshotFx(referenceFX, snapshot, asOf);
  const snapshotDate = day(snapshot.updated_at) ?? asOf;
  const allowUndated = asOf >= snapshotDate;
  const inputByTicker = new Map();
  const qualityEntries = [];
  for (const [ticker, stock] of stocks) {
    const base = reports.get(ticker);
    const merged = overlay[ticker] && base ? {...base, ...overlay[ticker]} : base;
    const report = withReportedQuarters(merged, supplementalQuarters[ticker], asOf);
    const {input, qualityEntry} = chooseSecurity(stock, report, quotesByTicker[ticker], fallbacks.get(ticker),
      asOf, fx, allowUndated, interimFilings[ticker]);
    if (!qualityEntry.fund) inputByTicker.set(ticker, input);
    qualityEntries.push(qualityEntry);
  }
  return { securities: [...inputByTicker.values()].map(({ticker, name, isin, currency}) => ({ticker, name, isin, currency})),
    inputByTicker, qualityEntries, fxSource: referenceFX.source, marketSnapshotAt: snapshot.updated_at };
}
