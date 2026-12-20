import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fairValueRows} from '../purchase-timing/fair-value.mjs';

const root = new URL('../purchase-timing/', import.meta.url);
const read = async file => JSON.parse(await readFile(new URL(file, root), 'utf8'));
const dateKey = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
const positive = value => Number.isFinite(value) && value>0;
const moods = new Set(['extreme fear','fear','neutral','greed','extreme greed']);
const cnn = ['CNN · Daily Fear & Greed','https://edition.cnn.com/markets/fear-and-greed'];
const ecb = ['ECB · USD per euro reference rates','https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'];

function filingFor(ticker, amd, existing, latest) {
  const baseline = ticker==='AMD' ? {
    quarters:amd.earnings.map(row=>[row.fiscalPeriodEnd,row.releaseDate,row.epsUSD]),
    releases:['https://ir.amd.com/financial-information/financial-results']
  } : existing[ticker];
  if (!baseline && !latest) return null;
  const quarters = new Map((baseline?.quarters ?? []).map(row=>[row[0],row]));
  for (const row of latest?.quarters ?? []) {
    if (!quarters.has(row[0]) && dateKey(row[0]) && dateKey(row[1]) && row[1]>row[0] && Number.isFinite(row[2])) {
      quarters.set(row[0],row);
    }
  }
  const sources=[
    ...(baseline?.source ? [['SEC EDGAR · Diluted GAAP EPS as reported',baseline.source]] : []),
    ...(baseline?.releases ?? []).map(url=>['Investor Relations · Quarterly results',url]),
    ...(latest?.source ? [['SEC EDGAR · Updates to diluted GAAP EPS',latest.source]] : [])
  ];
  return {quarters:[...quarters.values()].sort((a,b)=>a[0].localeCompare(b[0])),sources};
}

export function purchaseRatingUpdates(amd, markets, filings, current) {
  if (current.version!==1) throw new Error('Unsupported purchase rating source version');
  const fx = new Map(amd.rows.filter(row=>positive(row.fx)).map(row=>[row.date,row.fx]));
  const sentiment = new Map(amd.rows.filter(row=>Number.isFinite(row.fear) && moods.has(row.mood)).map(row=>[row.date,[row.fear,row.mood]]));
  for (const [date,rate] of Object.entries(current.fx ?? {})) {
    if (dateKey(date) && positive(rate) && !fx.has(date)) fx.set(date,rate);
  }
  for (const [date,[score,mood]] of Object.entries(current.sentiment ?? {})) {
    if (dateKey(date) && Number.isFinite(score) && score>=0 && score<=100 && moods.has(mood) && !sentiment.has(date)) {
      sentiment.set(date,[score,mood]);
    }
  }
  const series={};
  const normalizedAmd={...amd,currency:'USD',rows:amd.rows.map(row=>[row.date,row.close])};
  for (const snapshot of [normalizedAmd,...markets]) {
    const {ticker,currency,through} = snapshot;
    const updated=current.quotes?.[ticker];
    if (!updated || updated.currency!==currency) continue;
    const closes=new Map();
    for (const [date,nativeClose] of updated.rows ?? []) {
      const rate=currency==='EUR' ? 1 : fx.get(date);
      if (dateKey(date) && date>through && positive(nativeClose) && positive(rate)) {
        closes.set(date,Number((nativeClose/rate).toFixed(6)));
      }
    }
    if (!closes.size) continue;
    const latestRows=[...closes].sort((a,b)=>a[0].localeCompare(b[0]));
    const filing=filingFor(ticker,amd,filings,current.filings?.[ticker]);
    const valuation=filing ? fairValueRows({rows:[...snapshot.rows,...latestRows]},filing,fx,sentiment)
      .slice(-latestRows.length) : latestRows.map(([date,close])=>[
        date,close,...(sentiment.get(date) ?? [null,null]),currency==='EUR' ? 1 : fx.get(date)
      ]);
    const confirmedSources=(updated.closeSources ?? []).flatMap(([date,label,url])=>
      closes.has(date) && typeof label==='string' && typeof url==='string' && url.startsWith('https://')
        ? [[label+' ('+date+')',url]] : []);
    const sources=[
      ['Yahoo Finance · Listing closes',`https://finance.yahoo.com/quote/${encodeURIComponent(ticker)}/history/`],
      ...confirmedSources,cnn,...(currency==='USD' ? [ecb] : []),...(filing?.sources ?? [])
    ];
    series[ticker]={currency,through:valuation.at(-1)[0],rows:valuation,sources};
  }
  return {
    version:1,
    sentiment:Object.fromEntries([...sentiment].sort((a,b)=>a[0].localeCompare(b[0]))),
    sentimentThrough:[...sentiment.keys()].sort().at(-1) ?? null,
    series,
    sources:[cnn,ecb]
  };
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Output path required');
  const snapshots=await Promise.all(['amd-market.json','growth-market.json','growth-earnings.json','rating-sources.json'].map(read));
  const updates=purchaseRatingUpdates(...snapshots);
  await writeFile(process.argv[2],JSON.stringify(updates)+'\n');
  console.log(Object.keys(updates.series).length+' purchase rating series; CNN through '+updates.sentimentThrough);
}
