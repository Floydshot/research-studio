import { createHash } from 'node:crypto';
import { createEarningsDocuments } from '../server/earnings-documents.mjs';
import {fairValueRows} from '../purchase-timing/fair-value.mjs';
import {purchaseRatingUpdates} from './build-purchase-rating-updates.mjs';
import DepotTrees from '../client/depot-trees.js';
import { validResearchIsin } from '../server/deep-research.mjs';
import {readFile,writeFile,mkdir,stat,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const assets={};
for (const [path, type, file=path] of [
  ['/forest', 'text/html; charset=utf-8', '/forest.html'],
  ['/client/landing-auth.css', 'text/css; charset=utf-8'],
  ['/client/landing-auth.js', 'text/javascript; charset=utf-8'],
  ['/client/landing-auth-pixels.js', 'text/javascript; charset=utf-8'],
  ['/client/member-arrival.js', 'text/javascript; charset=utf-8'],
  ['/our-firm', 'text/html; charset=utf-8', '/forest.html'],
  ['/our-firm/quotes', 'text/html; charset=utf-8', '/forest.html'],
  ['/our-firm/film', 'text/html; charset=utf-8', '/our-firm.html'],
  ['/client/our-firm-quotes.css', 'text/css; charset=utf-8'],
  ['/client/our-firm-quotes.js', 'text/javascript; charset=utf-8'],
  ['/client/firm-scroll-input.js', 'text/javascript; charset=utf-8'],
  ['/client/brand.css', 'text/css; charset=utf-8'],
  ['/client/forest.css', 'text/css; charset=utf-8'],
  ['/client/forest-renderer.js', 'text/javascript; charset=utf-8'],
  ['/client/forest-sampling-worker.js', 'text/javascript; charset=utf-8'],
  ['/client/forest-canvas.js', 'text/javascript; charset=utf-8'],
  ['/client/forest-cloud.js', 'text/javascript; charset=utf-8'],
  ['/client/forest-points.js', 'text/javascript; charset=utf-8'],
  ['/client/forest-contours.js', 'text/javascript; charset=utf-8'],
  ['/client/forest-canopy.js', 'text/javascript; charset=utf-8'],
  ['/client/firm-matte.js', 'text/javascript; charset=utf-8'],
  ['/client/tree.svg', 'image/svg+xml'],
  ['/client/depot-trees.js', 'text/javascript; charset=utf-8'],
  ['/client/depot-trees.css', 'text/css; charset=utf-8'],
  ...DepotTrees.options.map(({src})=>[src,'image/svg+xml']),
  ['/client/company-logos/micron.svg', 'image/svg+xml'],
  ['/client/appearance.js', 'text/javascript; charset=utf-8'],
  ['/client/project-account.js', 'text/javascript; charset=utf-8'],
  ['/client/appearance.css', 'text/css; charset=utf-8'],
  ['/client/dividend-calendar.js', 'text/javascript; charset=utf-8'],
  ['/client/purchase-trades.js', 'text/javascript; charset=utf-8'],
  ['/client/inline-date-picker.js', 'text/javascript; charset=utf-8'],
  ['/client/research-copy.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-funds.js', 'text/javascript; charset=utf-8'],
  ['/client/etf-qdve-research.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-price.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-dividends.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-dividends.css', 'text/css; charset=utf-8'],
  ['/client/deep-research-msft-dividends.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-earnings.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-earnings.css', 'text/css; charset=utf-8'],
  ['/client/deep-research-pdf.js', 'text/javascript; charset=utf-8'],
  ['/vendor/pdfjs/pdf.min.mjs', 'text/javascript; charset=utf-8'],
  ['/vendor/pdfjs/pdf.worker.min.mjs', 'text/javascript; charset=utf-8'],
  ['/vendor/pdfjs/LICENSE', 'text/plain; charset=utf-8'],
  ['/client/deep-research-msft-calls.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-presentation-index.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-chart-data.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-formula.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-chart-valuation.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-chart-export.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-chart.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-chart.css', 'text/css; charset=utf-8'],
  ['/client/deep-research-breakdown.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-sankey.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-sankey.css', 'text/css; charset=utf-8'],
  ['/client/deep-research.css', 'text/css; charset=utf-8'],
  ['/client/news.css', 'text/css; charset=utf-8'],
  ['/client/news.js', 'text/javascript; charset=utf-8'],
  ['/client/news-market.js', 'text/javascript; charset=utf-8'],
  ['/client/news-context.js', 'text/javascript; charset=utf-8'],
  ['/client/deep-research-meta.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-amazon.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-amazon-history.json', 'application/json; charset=utf-8'],
  ['/client/deep-research-earnings.json', 'application/json; charset=utf-8', '/purchase-timing/growth-earnings.json'],
  ['/client/eur-market.js', 'text/javascript; charset=utf-8'],
  ['/client/open-project-demo.js', 'text/javascript; charset=utf-8'],
  ['/client/research-buy-rating.js', 'text/javascript; charset=utf-8'],
  ['/client/shopping-recommendations.js', 'text/javascript; charset=utf-8'],
  ['/research/valuation-model.json', 'application/json; charset=utf-8', '/client/valuation-model.json'],
  ['/client/fx-history.json', 'application/json; charset=utf-8'],
  ['/client/performance-model.js', 'text/javascript; charset=utf-8'],
  ['/client/performance.js', 'text/javascript; charset=utf-8'],
  ['/client/performance.css', 'text/css; charset=utf-8']
]) {
  assets[path] = {type, body: await readFile(root + file, 'utf8')};
}
const totalEnergiesLogo = '/client/company-logos/totalenergies.png';
assets[totalEnergiesLogo] = {
  type: 'image/png',
  body: (await readFile(root + totalEnergiesLogo)).toString('base64'),
  binary: true
};
const hpFilings=JSON.parse(await readFile(root+'/client/deep-research-hp-filings.json','utf8'));
const hpSectionFiles=['aapl-msft-googl','amd-nvda-anet-panw','crwd-net-now'];
const hpProfiles=new Map();
for (const group of hpSectionFiles) {
  const profiles=JSON.parse(await readFile(root+'/client/deep-research-hp-'+group+'.json','utf8'));
  for (const [ticker,profile] of Object.entries(profiles)) {
    if (!Object.hasOwn(hpFilings,ticker) || hpProfiles.has(ticker) || profile.ticker!==ticker) throw new Error('Invalid HP Bazooka profile: '+ticker);
    hpProfiles.set(ticker,profile);
  }
}
for (const [ticker,filing] of Object.entries(hpFilings)) {
  const overlay=hpProfiles.get(ticker);
  if (!overlay || !overlay.profile?.name || !filing.annual?.length || !filing.quarters?.length) throw new Error('Missing HP Bazooka filing: '+ticker);
  const report={...filing,...overlay,methods:{...filing.methods,...overlay.methods},sources:[...(overlay.sources ?? []),...filing.sources]};
  assets['/client/deep-research-filing/'+ticker+'.json']={type:'application/json; charset=utf-8',body:JSON.stringify(report)};
}
const researchReportFiles = [
  ...['finance','germany','industrials','us'].map(group=>['floyd-'+group]),
  ['universe'],
  ['ts-us'], ['ts-japan'], ['ts-zurich'], ['ts-swiss-re-life'], ['tsm','TSM'], ['micron','MU'], ['reddit','RDDT']
];
for (const [file,tickerKey] of researchReportFiles) {
  const contents=JSON.parse(await readFile(root+'/client/deep-research-'+file+'.json','utf8'));
  const reports=tickerKey ? {[tickerKey]:contents} : contents;
  for (const [ticker,report] of Object.entries(reports)) {
    const path='/client/deep-research-filing/'+ticker+'.json';
    if (!/^[A-Z0-9][A-Z0-9.-]{0,20}$/.test(ticker) || Object.hasOwn(assets,path) || report.ticker!==ticker ||
        !report.profile?.name || !report.sources?.length || (!report.fund && !report.annual?.length)) {
      throw new Error('Invalid Research report: '+ticker);
    }
    assets[path]={type:'application/json; charset=utf-8',body:JSON.stringify(report)};
  }
}
const earningsSourceCatalogue = JSON.parse(await readFile(root+'/client/deep-research-earnings-documents.json','utf8'));
const earningsFilings = Object.entries(assets).flatMap(([path, asset]) =>
  /^\/client\/deep-research-(?:filing\/[^/]+|meta|amazon)\.json$/.test(path) ? [JSON.parse(asset.body)] : []);
const {portfolios,security_universe} = JSON.parse(await readFile(root+'/data.json','utf8'));
const admittedEquities = new Map([...portfolios,security_universe].flatMap(group=>group.stocks)
  .filter(stock=>stock.asset_type!=='etf' && validResearchIsin(stock.isin)).map(stock=>[stock.ticker,stock.isin]));
const documentedListings = Object.keys(earningsSourceCatalogue)
  .filter(ticker=>!earningsFilings.some(filing=>filing.ticker===ticker))
  .map(ticker=>{
    const isin = admittedEquities.get(ticker);
    if (!isin) throw new Error('Missing listed equity for earnings document: '+ticker);
    return {ticker,isin};
  });
earningsFilings.push(...documentedListings);
const earningsDocuments = createEarningsDocuments(earningsFilings, earningsSourceCatalogue,
  url => createHash('sha256').update(url).digest('hex').slice(0, 24));
assets['/client/deep-research-earnings-documents.json'] = {
  type: 'application/json; charset=utf-8', body: JSON.stringify(earningsDocuments.listings)
};
const archivedEarningsPdfPaths = (await readdir(root+'/public/research/earnings-pdf'))
  .map(name => '/research/earnings-pdf/'+name);
for (const path of archivedEarningsPdfPaths) {
  if (!Object.hasOwn(earningsDocuments.sources,path) ||
      !(await readFile(root+'/public'+path)).subarray(0,5).equals(Buffer.from('%PDF-'))) {
    throw new Error('Unmatched earnings PDF archive: '+path);
  }
}
const researchListings = earningsFilings.flatMap(({fund,isin,ticker})=>{
  return !fund && validResearchIsin(isin) && /^[A-Z0-9][A-Z0-9.-]{0,20}$/.test(ticker ?? '') ? [{ticker,isin}] : [];
});
const researchIsinByTicker = Object.fromEntries(researchListings.map(({ticker, isin}) => [ticker, isin]));
const quarterlyIndex = JSON.parse(await readFile(root+'/public/research/quarterly/index.json','utf8'));
const calendarArchive = Object.fromEntries(earningsFilings.flatMap(report => {
  if (report.fund || !validResearchIsin(report.isin)) return [];
  const rows = [...report.quarters ?? [],...report.interim ?? [],...report.annual ?? []]
    .filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.periodEnd ?? ''))
    .sort((a,b) => b.periodEnd.localeCompare(a.periodEnd));
  const latest = rows[0];
  if (!latest) return [];
  return [[report.ticker,{isin:report.isin,latestPeriodEnd:latest.periodEnd}]];
}));
assets['/client/deep-research.js'].body = 'window.TreehouseResearchListingIsins = Object.freeze('
  + JSON.stringify(researchIsinByTicker) + ');\n'
  + 'window.TreehouseResearchCalendarArchive = Object.freeze('
  + JSON.stringify(calendarArchive) + ');\nwindow.TreehouseResearchCalendarDocuments = Object.freeze('
  + JSON.stringify(Object.fromEntries(quarterlyIndex.stocks.filter(entry=>entry.documents?.length)
    .map(({ticker,isin,documents})=>[ticker,{isin,documents}])))
  + ');\n' + assets['/client/deep-research.js'].body;
for (const family of ['google-sans','cousine','source-serif-4','unifraktur-maguntia']) {
  const license = '/vendor/fonts/' + family + '.OFL.txt';
  assets[license] = {type:'text/plain; charset=utf-8',body:await readFile(root + license,'utf8')};
  for (const weight of family === 'cousine' ? ['', '-bold'] : ['']) {
    const path = '/vendor/fonts/' + family + weight + '.woff2';
    assets[path] = {type:'font/woff2',body:(await readFile(root + path)).toString('base64'),binary:true};
  }
}
for(const [path,type]of [['/index.html','text/html; charset=utf-8'],['/client/project-workspaces.js','text/javascript; charset=utf-8'],['/client/overview-model.js','text/javascript; charset=utf-8'],['/client/portfolio-composition.js','text/javascript; charset=utf-8'],['/client/security-countries.js','text/javascript; charset=utf-8'],['/client/scenario-card-display.js','text/javascript; charset=utf-8'],['/client/depot-actions.js','text/javascript; charset=utf-8'],['/client/custom-depots.js','text/javascript; charset=utf-8'],['/client/project-removal.js','text/javascript; charset=utf-8'],['/client/stock-requests.js','text/javascript; charset=utf-8'],['/vendor/chart.umd.min.js','text/javascript; charset=utf-8']])assets[path]={type,body:await readFile(root+path,'utf8')};
const [chartTemplate, amdSnapshot, growthSnapshots, growthEarnings, chartClient, ratingSources] = await Promise.all([
  readFile(root + '/purchase-timing/index.html','utf8'),
  readFile(root + '/purchase-timing/amd-market.json','utf8'),
  readFile(root + '/purchase-timing/growth-market.json','utf8'),
  readFile(root + '/purchase-timing/growth-earnings.json','utf8'),
  readFile(root + '/purchase-timing/history.js','utf8'),
  readFile(root + '/purchase-timing/rating-sources.json','utf8')
]);
const amdMarket = JSON.parse(amdSnapshot);
const growthMarkets = JSON.parse(growthSnapshots);
const filedEarnings = JSON.parse(growthEarnings);
const fxByDate = new Map(amdMarket.rows.map(row => [row.date,row.fx]));
const sentiment = new Map(amdMarket.rows.filter(row => row.fear != null).map(row => [row.date,[row.fear,row.mood]]));
const safeJSON = value => JSON.stringify(value).replaceAll('<','\\u003c');
const earningsEvents = JSON.parse(await readFile(root+'/client/deep-research-earnings-events.json','utf8'));
earningsEvents.securities.AMD = Object.fromEntries(amdMarket.earnings.flatMap(row => {
  const time = row.releaseTimeET?.slice(11);
  const timing = time>='16:00:00' ? 'after-close' : time<'09:30:00' ? 'before-open' : null;
  return timing ? [[row.fiscalPeriodEnd,[row.releaseDate,timing,row.sourceUrl]]] : [];
}));
assets['/client/deep-research-earnings-events.json'] = {
  type:'application/json; charset=utf-8',body:safeJSON(earningsEvents)
};
const chartShell = chartTemplate
  .replace('<!-- APPEARANCE -->', '<link rel="stylesheet" href="/client/appearance.css">\n<script src="/client/appearance.js"></script>')
  .replace('<!-- BUY_DATA -->', '<script id="buy-data" type="application/json">""</script>')
  .replace('<!-- CHART_JS -->', '<script src="/vendor/chart.umd.min.js"></script>')
  .replace('<!-- TIMING_JS -->', '<script src="/client/purchase-trades.js"></script><script src="/purchase-history/history.js"></script>')
  .replace('<!-- DATE_JS -->', '<script src="/client/inline-date-picker.js" defer></script>');
assets['/purchase-history/history.js'] = {type:'text/javascript; charset=utf-8',body:chartClient};
const chartCurrencies = {AMD:'USD'};
const benchmarksPath='/performance-benchmarks.json';
assets[benchmarksPath]={
  type:'application/json; charset=utf-8',
  body:await readFile(root+'/purchase-timing/benchmarks.json','utf8')
};
assets['/budenheim-price-history.json'] = {
  type:'application/json; charset=utf-8',
  body:await readFile(root+'/purchase-timing/budenheim-price-history.json','utf8')
};
assets['/purchase-history-updates.json'] = {
  type:'application/json; charset=utf-8',
  body:safeJSON(purchaseRatingUpdates(amdMarket,growthMarkets,filedEarnings,JSON.parse(ratingSources)))
};
function addPurchaseChart(market) {
  assets['/purchase-history/'+market.ticker.toLowerCase()+'.html'] = {
    type:'text/html; charset=utf-8',
    body:chartShell.replace('<!-- MARKET_DATA -->', () => '<script id="market-data" type="application/json">' + safeJSON(market) + '</script>'),
    embeddable:true
  };
}
addPurchaseChart({...amdMarket,currency:'USD'});
for (const snapshot of growthMarkets) {
  if (!/^[A-Z][A-Z0-9.]{0,14}$/.test(snapshot.ticker) || Object.hasOwn(chartCurrencies,snapshot.ticker)
    || !/^[A-Z]{3}$/.test(snapshot.currency) || !snapshot.rows.length
    || snapshot.rows[0][0] !== snapshot.from || snapshot.rows.at(-1)[0] !== snapshot.through
    || snapshot.rows.some(([date,close],i) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || close<=0
      || (i>0 && date<=snapshot.rows[i-1][0]))) {
    throw new Error('Invalid public purchase chart snapshot: '+snapshot.ticker);
  }
  chartCurrencies[snapshot.ticker] = snapshot.currency;
  const filing=filedEarnings[snapshot.ticker];
  const rows=filing ? fairValueRows(snapshot,filing,fxByDate,sentiment)
    : snapshot.rows.map(([date,close]) => [date,close,...(sentiment.get(date)||[])]);
  const sources=[...snapshot.sources];
  if(filing) sources.push(['SEC EDGAR · Diluted GAAP EPS as reported (Q4 may use full year less nine months)',filing.source]);
  for(const url of filing?.releases ?? []) sources.push(['Investor Relations · Quarterly results',url]);
  addPurchaseChart({...snapshot,rows,sources});
}
const priceArchiveCurrencies = {};
const priceArchiveDirectory = root+'public/performance-prices';
for (const file of await readdir(priceArchiveDirectory)) {
  if (!file.endsWith('.json')) continue;
  const {ticker,currency,priceCurrency,rows,splits,from,through,quoteSymbol,isin} = JSON.parse(await readFile(priceArchiveDirectory+'/'+file,'utf8'));
  if (file!==ticker+'.json' || !/^[A-Z][A-Z0-9.]{0,14}$/.test(ticker) || !/^[A-Z]{3}$/.test(currency) || priceCurrency!=='EUR' ||
      (currency!=='EUR' && (!/^[A-Z0-9.]+$/.test(quoteSymbol ?? '') || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin ?? ''))) ||
      !Array.isArray(rows) || !rows.length || rows[0][0]!==from || rows.at(-1)[0]!==through ||
      rows.some(([date,close],i)=>!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || close<=0 || (i>0 && date<=rows[i-1][0])) ||
      !Array.isArray(splits) || splits.some(({date,factor})=>!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(Number.isFinite(factor) && factor>0))) {
    throw new Error('Invalid public price archive: '+file);
  }
  priceArchiveCurrencies[ticker]=currency;
}
assets['/purchase-history/markets.js'] = {
  type:'text/javascript; charset=utf-8',
  body:'window.PurchaseHistoryMarkets = Object.freeze('+safeJSON(chartCurrencies)+');'+
    'window.PerformancePriceArchives = Object.freeze('+safeJSON(priceArchiveCurrencies)+');'
};
const api="import {FAIR_VALUE_CRON,handleProjectApi,scheduleProjectFairValue} from '../server/project-api.mjs';\nimport {withStockRequestMailer} from '../server/stock-request-mail.mjs';\nimport {INTRADAY_CRON,NEWS_CRON,runIntradayScheduler,runNewsScheduler,runRefreshScheduler} from '../server/refresh-scheduler.mjs';\nimport {refreshNewsWire} from '../server/news-wire.mjs';\nimport {retryStockResearch} from '../server/stock-research.mjs';\nexport {ProjectPasswordVerifier} from '../server/password-verifier.mjs';\n";
const firmVideoPaths=['/media/our-firm.mp4','/media/our-firm-portrait.mp4','/media/our-firm-mobile-wide.mp4'];
const firmVideoSizes=Object.fromEntries(await Promise.all(firmVideoPaths.map(async path=>[
  path,(await stat(root+'public'+path)).size
])));
const code=api+"\nimport {serveFirmVideo} from '../server/firm-video.mjs';\nimport {serveEarningsPdf} from '../server/earnings-documents.mjs';\nimport {serveQuarterlyResearch} from '../server/quarterly-research.mjs';\n"
  +'const EARNINGS_PDF_SOURCES='+JSON.stringify(earningsDocuments.sources)+';\n'
  +'const EARNINGS_PDF_ARCHIVE=new Set('+JSON.stringify(archivedEarningsPdfPaths)+');\n'
  +'const FIRM_VIDEO_SIZES='+JSON.stringify(firmVideoSizes)+';\n'
  +'const RESEARCH_LISTINGS='+JSON.stringify(researchListings)+';\n'
  +'const RESEARCH_ISINS=new Set(RESEARCH_LISTINGS.map(stock=>stock.isin));\n'
  +'const PUBLIC_ASSETS='+JSON.stringify(assets)+';\n'+String.raw`
async function stockMailConfigured(env){const get=async name=>{try{const regional=env['SECRET_'+name],value=regional!==undefined?regional&&typeof regional.get==='function'?await regional.get():null:env[name];return typeof value==='string'&&value.trim()?value:null;}catch(_){return null;}};const[from,to]=await Promise.all([get('STOCK_REQUEST_FROM'),get('STOCK_REQUEST_TO')]);if(!from||from.length>320||/[\r\n]/.test(from)||!to||!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to))return false;if(typeof env.STOCK_REQUEST_EMAIL?.send==='function')return true;const key=await get('RESEND_API_KEY');return !!key&&key.trim().length>=20&&!/[\r\n]/.test(key);}
function publicHeaders(type,cache='no-cache',embeddable=false,researchFrames=false) {return {'Content-Type':type,'Cache-Control':cache,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'"+(researchFrames?" https://s2.q4cdn.com https://s21.q4cdn.com":"")+"; font-src 'self'; frame-ancestors "+(embeddable?"'self'":"'none'")+"; base-uri 'none'; form-action 'self'"+(researchFrames?"; frame-src 'self' https://medius.microsoft.com https://www.microsoft.com":"")};}
export default {
 async scheduled(controller,env,context) {
  if(controller.cron===FAIR_VALUE_CRON){
   const outcome=await scheduleProjectFairValue(env);
   console.log('fair-value-scheduler',JSON.stringify(outcome));
   return;
  }
  if(controller.cron===NEWS_CRON){
   context.waitUntil(refreshNewsWire(env.DB)
    .then(({fetchedAt,items})=>console.log('news-wire-refresh',fetchedAt,items.length))
    .catch(error=>console.error('news-wire-refresh',error.name,error.status??'')));
   const outcome=await runNewsScheduler(controller,env);
   console.log('news-refresh-scheduler',JSON.stringify(outcome));
   if(outcome.outcome==='dispatch_rejected')throw new Error('GitHub rejected the scheduled News refresh');
   return;
  }
  context.waitUntil(retryStockResearch(controller,env).catch(error=>console.error('stock-research-cron',error.name)));
  if(controller.cron===INTRADAY_CRON){
   const outcome=await runIntradayScheduler(controller,env);
   console.log('intraday-refresh-scheduler',JSON.stringify(outcome));
   if(outcome.outcome==='dispatch_rejected')throw new Error('GitHub rejected the scheduled quote refresh');
   return;
  }
  const outcome=await runRefreshScheduler(controller,env);
  console.log('market-refresh-scheduler',JSON.stringify(outcome));
  if(outcome.outcome==='attempts_exhausted')throw new Error('Daily market refresh was not published after three attempts');
 },
 async fetch(request,env,context) {
  const url=new URL(request.url);
  try {
   if(url.pathname.startsWith('/api/'))return await handleProjectApi(request,withStockRequestMailer(env),context,RESEARCH_ISINS,RESEARCH_LISTINGS)||new Response('Not found',{status:404});
   if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Methode nicht erlaubt',{status:405,headers:{Allow:'GET, HEAD'}});
   if(url.pathname.startsWith('/research/quarterly')){
    const quarterly=await serveQuarterlyResearch(request,env.ASSETS);
    if(quarterly)return quarterly;
   }
   if(Object.hasOwn(EARNINGS_PDF_SOURCES,url.pathname)){
    // Preview routes through the Worker before static assets, unlike production.
    if(EARNINGS_PDF_ARCHIVE.has(url.pathname)){
     const archived=await env.ASSETS.fetch(request);
     if(archived.status!==404)return archived;
    }
    return await serveEarningsPdf(request,EARNINGS_PDF_SOURCES[url.pathname]);
   }
   if(Object.hasOwn(FIRM_VIDEO_SIZES,url.pathname))return await serveFirmVideo(request,env.ASSETS,FIRM_VIDEO_SIZES[url.pathname]);
   if(url.pathname==='/client/fx-history-ecb.xml') {
    const file=url.searchParams.has('full')?'eurofxref-hist.xml':'eurofxref-hist-90d.xml';
    const upstream=await fetch('https://www.ecb.europa.eu/stats/eurofxref/'+file,{cf:{cacheTtl:3600}});
    if(!upstream.ok)return new Response('ECB exchange-rate data is temporarily unavailable.',{status:503});
    return new Response(request.method==='HEAD'?null:upstream.body,{headers:publicHeaders('application/xml; charset=utf-8','public, max-age=3600')});
   }
   if(url.pathname==='/data.json'||url.pathname==='/refresh-status.json') {
    const source='https://floydshot.github.io/research-studio'+url.pathname;
    const upstream=await fetch(source,{headers:{Accept:'application/json'},cf:{cacheTtl:url.searchParams.has('_refresh')?0:60}});
    if(!upstream.ok)return new Response('Market data is temporarily unavailable.',{status:503,headers:publicHeaders('text/plain; charset=utf-8','no-store')});
    return new Response(request.method==='HEAD'?null:upstream.body,{headers:publicHeaders('application/json; charset=utf-8',url.searchParams.has('_refresh')?'no-store':'public, max-age=60')});
   }
   if(url.pathname==='/performance-benchmarks.json'||url.pathname==='/purchase-history-updates.json') {
    try {
     const benchmark=url.pathname==='/performance-benchmarks.json';
     const refresh=benchmark&&url.searchParams.has('_refresh');
     const ttl=benchmark?(refresh?0:60):300;
     const source='https://floydshot.github.io/research-studio'+url.pathname+(refresh?'?_refresh='+Date.now():'');
     const upstream=await fetch(source,{headers:{Accept:'application/json'},cf:{cacheTtl:ttl}});
     if(upstream.ok)return new Response(request.method==='HEAD'?null:upstream.body,{headers:publicHeaders('application/json; charset=utf-8',ttl?'public, max-age='+ttl:'no-store')});
    } catch (_) {
     // Keep the dated release snapshot available during a Pages outage.
    }
   }
   if(url.pathname==='/research/valuation-model.json') {
    const snapshot=PUBLIC_ASSETS[url.pathname];
    try {
     const upstream=await fetch('https://floydshot.github.io/research-studio/valuation-model.json',{
      headers:{Accept:'application/json'},cf:{cacheTtl:300},signal:AbortSignal.timeout(2500)
     });
     if(upstream.ok) {
      const model=await upstream.json(), embedded=JSON.parse(snapshot.body), dated=Date.parse(model?.asOf), baseline=Date.parse(embedded.asOf);
      if(model?.methodologyVersion===embedded.methodologyVersion&&model.calculationBasis===embedded.calculationBasis&&Array.isArray(model.items)&&model.items.length>0&&model.items.length<=1000&&
       Number.isFinite(dated)&&dated>=baseline&&dated<=Date.now()) {
       return new Response(request.method==='HEAD'?null:JSON.stringify(model),{headers:publicHeaders(snapshot.type,'public, max-age=300')});
      }
     }
    } catch (_) {
     // Keep the deployed catalogue snapshot available while the refresh source is unreachable.
    }
   }
   const key=url.pathname==='/'||url.pathname==='/landing.html'?'/forest':url.pathname,asset=PUBLIC_ASSETS[key];
   if(!asset)return new Response('Not found',{status:404,headers:publicHeaders('text/plain; charset=utf-8')});
   const body=key==='/index.html'&&!await stockMailConfigured(env)?asset.body.replace('<meta name="stock-requests-enabled" content="true">','<meta name="stock-requests-enabled" content="false">'):asset.body;
   const payload=request.method==='HEAD'?null:asset.binary?Uint8Array.from(atob(body),character=>character.charCodeAt(0)):body;
   return new Response(payload,{headers:publicHeaders(asset.type,asset.binary?'public, max-age=86400':'no-cache',asset.embeddable,key==='/index.html')});
  } catch (_) { return new Response('Temporarily unavailable.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}); }
 }
};
`;
await mkdir(root+'/dist',{recursive:true});await writeFile(root+'/dist/worker.mjs',code);console.log('Worker built:',Buffer.byteLength(code),'bytes; public shell + isolated project API');
