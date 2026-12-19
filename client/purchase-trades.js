'use strict';
(() => {
const UTC_DAY=86400000;
const toTime=day=>Date.parse(day+'T00:00:00Z');

const ratings = {
  perfect: {label:'Perfect',rank:0,color:'#168060',fill:'#b9e5d4'},
  good: {label:'Good',rank:1,color:'#9b740d',fill:'#fcf0c7'},
  'not-cool': {label:'Not cool',rank:2,color:'#a93445',fill:'#f2bfc7'},
  missing: {label:'Data unavailable',rank:3,color:'#657080',fill:'#e5e9ef'},
};
const ratedKeys = ['perfect','good','not-cool'];

function parseMoney(source) {
  const clean = source.trim().replace(/[\s€]/g,'');
  const normalized = clean.includes(',') ? clean.replaceAll('.','').replace(',','.')
    : /^\d{1,3}(?:\.\d{3})+$/.test(clean) ? clean.replaceAll('.','') : clean;
  return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
}

function parseDate(source) {
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(source);
  const day = german ? german[3]+'-'+german[2].padStart(2,'0')+'-'+german[1].padStart(2,'0') : source;
  const time = toTime(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === day ? day : null;
}

function parseTrades(source) {
  const tokens = source.trim().split(/[;\t\n\\]+/).map(token=>token.trim()).filter(Boolean);
  if (!tokens.length) return [];
  const headers = ['price','amount','value','date'];
  if (tokens.slice(0,4).every((token,index)=>token.toLowerCase()===headers[index])
      || /^preis$/i.test(tokens[0]) && /datum/i.test(tokens[3])) tokens.splice(0,4);
  if (tokens.length%4) throw new Error('Every purchase needs a price, share count, total amount, and date.');
  const trades = [];
  for (let i=0;i<tokens.length;i+=4) {
    const [price,shares,amount] = tokens.slice(i,i+3).map(parseMoney);
    const date = parseDate(tokens[i+3]);
    if (date === null || ![price,shares,amount].every(value=>Number.isFinite(value)&&value>0)) {
      throw new Error('Check the price, share count, total amount, and date in purchase '+(i/4+1)+'.');
    }
    trades.push({id:i/4+1,date,price,shares,amount});
  }
  return trades.sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);
}

const importDate=/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\b/g;
const importNumber='[0-9]+(?:[.,][0-9]+)*';
const importQuantity='(?:Stück(?:zahl)?|Stk|shares?|Aktien|Anteile|amount|quantity)\\b';
const importPrice='(?:Kaufpreis|Stückpreis|Preis|price)';

function parseImportRows(text) {
  const lines=text.split(/\r?\n/);
  const rows=[];
  let columns;
  const euroValue=cell=>{
    const clean=(cell ?? '').replace(/\bEUR\b|[\s€]/gi,'');
    // Keep a single comma without a decimal point compatible with older imports.
    return /^\d{1,3}(?:,\d{3})+(?:\.\d+)$|^\d{1,3}(?:,\d{3}){2,}$/.test(clean)
      ? Number(clean.replaceAll(',','')) : parseMoney(clean);
  };
  const headerName=cell=>cell.toLowerCase().replace(/[^a-zäöü]/g,'');
  const mapColumns=cells=>{
    const names=cells.map(headerName);
    const date=names.findIndex(name=>['datum','kaufdatum','date','tradedate'].includes(name));
    const shares=names.findIndex(name=>['stück','stückzahl','aktien','anteile','shares','amount','quantity','anzahl'].includes(name));
    const price=names.findIndex(name=>['preis','kurs','kaufpreis','kaufpreisjeaktie','stückpreis','price','pricepershare'].includes(name));
    const amount=names.findIndex(name=>['betrag','kaufbetrag','gesamt','summe','wert','value','total','totalvalue'].includes(name));
    return date>=0 && shares>=0 && price>=0 ? {date,shares,price,amount} : null;
  };
  for (const [index, raw] of lines.entries()) {
    const line=raw.trim();
    if(!line || /^[|:\s-]+$/.test(line)) continue;
    if(/[$£¥]|\b(?:USD|GBP|CHF|JPY|CAD|AUD)\b/i.test(line))
      throw new Error('Row '+(index+1)+': Enter the purchase price in euros.');
    const cells=line.replace(/^\||\|$/g,'').split(/[;\t|]/).map(cell=>cell.trim().replace(/^"|"$/g,''));
    const header=mapColumns(cells);
    if(header) {columns=header;continue;}
    const fail=()=>new Error('Row '+(index+1)+': Specify the date, share count, and price per share.');
    const dates=[...line.matchAll(importDate)];
    if(dates.length!==1) throw fail();
    const date=parseDate(dates[0][0]);
    let shares,price,amount;
    if(columns) {
      shares=euroValue(cells[columns.shares]);
      price=euroValue(cells[columns.price]);
      if(columns.amount>=0 && cells[columns.amount]) amount=euroValue(cells[columns.amount]);
    } else if(cells.length>=3) {
      const dateIndex=cells.findIndex(cell=>cell===dates[0][0]);
      const fields=dateIndex===0 ? [cells[1],cells[2],cells[3]] : dateIndex===3 ? [cells[1],cells[0],cells[2]] : [];
      shares=euroValue(fields[0]);
      price=euroValue(fields[1]);
      if(fields[2]) amount=euroValue(fields[2]);
    } else {
      const body=line.replace(dates[0][0],' ');
      const extract=(before,after)=>(
        body.match(new RegExp('('+importNumber+')\\s*'+after,'i')) ??
        body.match(new RegExp(before+'\\s*[:=]?\\s*(?:€\\s*)?('+importNumber+')','i'))
      )?.[1];
      shares=euroValue(extract(importQuantity,importQuantity));
      price=euroValue(extract('(?:'+importPrice+'|zu(?:\\s+je)?|je|à|@|\\bat\\b)', '(?:€|EUR)?\\s*(?:pro\\s+(?:Aktie|Stück)|je\\s+Aktie|per\\s+share)'));
      if(!Number.isFinite(shares) && !Number.isFinite(price) && line.startsWith(dates[0][0])) {
        const bare=body.trim().match(new RegExp('^('+importNumber+')\\s+('+importNumber+')(?:\\s*(?:€|EUR))?$','i'));
        if(bare) [shares,price]=bare.slice(1).map(euroValue);
      }
    }
    if(!date || ![shares,price,amount??price*shares].every(value=>Number.isFinite(value)&&value>0)) throw fail();
    rows.push({date,shares,price,amount:amount??price*shares});
  }
  if(!rows.length) throw new Error('Enter at least one purchase.');
  return rows;
}

function splitAdjustedPurchasePrice(trade, market) {
  if (!market.splits) return trade.price;
  if (trade.date < market.from) return null;
  return market.splits.reduce((price,split)=>split.date>trade.date ? price/split.factor : price,trade.price);
}

function assessTrade(trade, byDate, chartPrice=trade.price, day=byDate.get(trade.date)) {
  const purchasePE = day?.eps > 0 && day.fx > 0 ? chartPrice*day.fx/day.eps : NaN;
  const pe = Number.isFinite(purchasePE) && purchasePE > 0 ? purchasePE : null;
  const fair = day?.fair;
  if (!(chartPrice>0) || !Number.isFinite(fair) || fair<=0) return {...trade,chartPrice,day,pe,gap:null,key:'missing'};
  const gap = chartPrice/fair-1;
  const key = chartPrice<fair ? 'perfect' : chartPrice===fair ? 'good' : 'not-cool';
  return {...trade,chartPrice,day,pe,gap,key};
}

function purchasePerformance(trade, latest) {
  const days=(toTime(latest.date)-toTime(trade.date))/UTC_DAY;
  const price=trade.chartPrice===undefined ? trade.price : trade.chartPrice;
  if (!Number.isFinite(days) || days<0 || !(latest.close>0) || !(price>0)) return {growth:null,cagr:null};
  const multiple=latest.close/price;
  return {growth:multiple-1,cagr:days>0 ? multiple**(365.2425/days)-1 : null};
}

function purchaseRanking(trades) {
  const groups=Object.fromEntries(Object.keys(ratings).map(key=>[key,{count:0,volume:0}]));
  let total=0;
  for (const trade of trades) {
    groups[trade.key].count++;
    groups[trade.key].volume+=trade.amount;
    total+=trade.amount;
  }
  return {groups,total};
}

function reviewTrades(text, market, overrides={}) {
    const byDate=new Map(market.rows.map(row=>[row.date,row]));
    const occurrences=new Map();
    return parseTrades(text).map(trade=>{
      let observation=byDate.get(trade.date);
      if(!observation && trade.date<market.through) {
        const timestamp=toTime(trade.date);
        for(let offset=1; offset<=4 && !observation; offset++) {
          observation=byDate.get(new Date(timestamp-offset*UTC_DAY).toISOString().slice(0,10));
        }
      }
      const result=assessTrade(trade,byDate,splitAdjustedPurchasePrice(trade,market),observation);
      const identity=JSON.stringify([trade.date,trade.price,trade.shares,trade.amount]);
      const occurrence=(occurrences.get(identity)||0)+1;
      occurrences.set(identity,occurrence);
      const storageId=identity+'#'+occurrence;
      const override=overrides[storageId];
      const manual=ratedKeys.includes(override?.key) && typeof override.comment==='string' ? override : null;
      return {...result,storageId,automaticKey:result.key,manual,key:manual?.key??result.key};
    });
}
function purchaseStorageKey(project,ticker,key,depot='tech') {
  return ['purchase-history',project,...(depot==='tech'?[]:[depot]),ticker,key].join(':');
}

function addHoldingShares(settings,ticker,added,initial=0) {
  settings.shares ||= {};
  const shares=(settings.shares[ticker] ?? initial)+added;
  if(!Number.isFinite(shares) || shares<=0 || shares>1e9) throw new RangeError('Enter a valid share count.');
  settings.shares[ticker]=shares;
  delete settings.excluded?.[ticker];
  delete settings.removed?.[ticker];
  return shares;
}

const api={ratings,ratedKeys,parseMoney,parseDate,parseTrades,parseImportRows,assessTrade,purchasePerformance,
  purchaseRanking,splitAdjustedPurchasePrice,reviewTrades,purchaseStorageKey,addHoldingShares};
if(typeof module!=='undefined') module.exports=api;
else window.TreehousePurchases=Object.freeze(api);
})();
