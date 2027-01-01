'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../client/performance-model.js');
const purchases = require('../client/purchase-trades.js');

const market = model.normalizeMarket({
  from:'2024-01-02',splits:[{date:'2024-07-01',factor:2}],
  rows:[['2024-01-02',50],['2024-06-03',55],['2024-07-01',60],['2024-08-01',65],['2024-08-02',70]]
});
market.rows.find(row=>row.date==='2024-01-02').fair=55;
const tradeText='100;2;200;2024-01-02\n62;1;62;2024-08-01';
const [first,second]=purchases.reviewTrades(tradeText,market);
assert.equal(first.key,'perfect');
assert.equal(second.key,'missing');
const edited=purchases.reviewTrades(tradeText,market,{[first.storageId]:{key:'good',comment:'Manuelle Korrektur'}});
assert.equal(edited[0].key,'good');
const ledger=model.ledger(market,[first,second]);
assert.deepEqual(ledger.at(-1),{date:'2024-08-02',value:350,spent:262});
assert.equal(model.performanceWindow(ledger,'max').at(-1).gain,88);
assert.equal(model.performanceWindow(ledger,'max').at(-1).returnRate,88/262);
assert.equal(model.performanceWindow(ledger,'1d').at(-1).gain,25);
assert.equal(model.performanceWindow(ledger,'1m').at(-1).gain,48);
assert.equal(model.ledger(market,[{...first,date:'2023-12-01'}]),null);
const quoteRows=market.rows.map(row=>({date:row.date,value:row.close,spent:0}));
assert.equal(model.performanceWindow(quoteRows,'1d',true).at(-1).returnRate,5/65);
assert.deepEqual(model.performanceWindow(quoteRows,'1y',true),[]);
const heldHistory=model.currentHoldingsHistory([
  {shares:2,quotes:quoteRows},
  {shares:3,quotes:[
    {date:'2024-06-03',value:100},
    {date:'2024-07-01',value:0},
    {date:'2024-08-02',value:125}
  ]},
  {shares:0,quotes:[]}
]);
assert.deepEqual(heldHistory,[
  {date:'2024-06-03',value:410,spent:0},
  {date:'2024-08-02',value:515,spent:0}
],'the current holdings chart uses only prices available for every position on the same session');
const heldChange=model.performanceWindow(heldHistory,'max',true);
assert.equal(heldChange.at(-1).returnRate,105/410);
assert.ok(Math.abs(model.priceCagr({date:'2021-12-23',value:100},{date:'2026-12-23',value:150})-Math.expm1(Math.log(1.5)*365.2425/1826))<1e-12);
assert.equal(model.priceCagr(heldHistory[0],heldHistory[0]),null);
assert.equal(model.priceCagr(null,heldHistory[1]),null);
const basis=purchases.reviewTrades([
  '58,8496;100;5884,96;2016-02-25;historical',
  '66,52;150;9978,45;2021-08-27;historical',
  '58,473;150;8770,95;2021-12-03;historical'
].join('\n'),{rows:[]});
assert.equal(basis[1].chartPrice.toFixed(3),'66.523','the total controls the effective price on an imported lot');
const basisMarket=model.normalizeMarket({rows:[['2016-02-25',50],['2021-12-03',50]]});
const basisPoint=model.ledger(basisMarket,basis).at(-1);
assert.equal(basisPoint.value,20000,'the rounded source price cannot change broker-reported quantity');
const heldDay=model.performanceWindow(heldHistory,'1d',true);
assert.deepEqual(heldDay.map(row=>new Date(row.xTime).toISOString().slice(0,10)),['2024-06-03','2024-08-02']);
assert.deepEqual(model.currentHoldingsHistory([{shares:2,quotes:quoteRows},{shares:null,quotes:quoteRows}]),[]);
assert.deepEqual(model.currentHoldingsHistory([{shares:2,quotes:quoteRows},{shares:1,quotes:quoteRows.slice(-1)}]),[]);

// Use the browser's real position-to-chart mapping as well as the pure
// aggregation model so an unrecorded watchlist slot cannot mask actual holdings.
const performanceScript = readFileSync(path.join(__dirname,'../client/performance.js'),'utf8');
const performanceExport = '  window.TreehousePerformance=';
assert.ok(performanceScript.includes(performanceExport));
const browser = {window:{TreehousePerformanceModel:model,TreehousePurchases:purchases},matchMedia:()=>({matches:false})};
vm.runInNewContext(performanceScript.replace(performanceExport,`
  window.holdingChart = (fixtures, {loading = false, failed = false, overview = true} = {}) => {
    context = {readOnly:overview,currentShares:stock=>stock.testShares};
    pending = loading;
    purchaseSyncFailed = failed;
    return model.currentHoldingsHistory(fixtures.map(({
      shares = null, market = null, trades = [], damaged = false
    }, index) => {
      const stock = {ticker:'FIXTURE'+index,testShares:shares};
      const item = summarizePosition(stock,market,{trades,damaged},shares);
      return currentHoldingQuotes({...item,overviewStoredShares:shares});
    }));
  };
` + performanceExport),browser);
const holdingChart = browser.window.holdingChart;
const explicitHolding = {shares:2,market};
const recordedHolding = {market,trades:[first,second]};
const watchlist = {};
const mixedHoldings = [explicitHolding,recordedHolding,watchlist];
for(const overview of [true,false]) {
  const rows = holdingChart(mixedHoldings,{overview});
  assert.equal(rows.at(-1)?.value,490,'the priced chart includes five split-adjusted recorded shares plus two explicit shares');
  assert.equal(holdingChart([explicitHolding,{shares:0,...recordedHolding}],{overview}).at(-1)?.value,140,
    'an explicit zero takes precedence over recorded shares');
  assert.equal(holdingChart([explicitHolding,{shares:1}],{overview}).length,0,
    'a positive holding without quotes blocks incomplete portfolio totals');
  assert.equal(holdingChart([explicitHolding,{damaged:true}],{overview}).length,0,
    'damaged purchase history cannot be counted as an empty position');
  assert.equal(holdingChart(mixedHoldings,{overview,loading:true}).length,0,
    'pending purchase history cannot be counted as an empty position');
  assert.equal(holdingChart(mixedHoldings,{overview,failed:true}).length,0,
    'an unsuccessful purchase sync cannot be counted as an empty position');
}

const linkedRange=[
  {date:'2024-01-02',value:100,spent:80},
  {date:'2024-06-03',value:110,spent:80},
  {date:'2024-07-01',value:220,spent:180},
  {date:'2024-08-01',value:242,spent:180},
];
const comparison=model.comparePerformanceRange(linkedRange,3,0);
assert.equal(comparison.gain,42,'independently of drag direction, gain excludes the added capital');
assert.ok(Math.abs(comparison.returnRate-(1.1*(220/210)*1.1-1))<1e-12,'portfolio rates link across changed capital bases');
assert.deepEqual(model.comparePerformanceRange(linkedRange,0,3),comparison,'a portfolio interval with contributions has the same result in both directions');
assert.deepEqual(model.comparePerformanceRange(linkedRange,2,2),{gain:0,returnRate:0});
assert.deepEqual(model.comparePerformanceRange(linkedRange,2,3,true),{gain:22,returnRate:.1},'share-price comparisons ignore invested capital');
assert.deepEqual(model.comparePerformanceRange(linkedRange,3,2,true),{gain:22,returnRate:.1},'a share-price interval uses its earliest price in either direction');
const sameSession=[{date:'2026-12-19',value:100,spent:60},{date:'2026-12-19',value:90,spent:60}];
assert.deepEqual(model.comparePerformanceRange(sameSession,0,1),{gain:-10,returnRate:-.1},'separate chart points can have the same quote date');
assert.deepEqual(model.comparePerformanceRange([{value:100,spent:50},{value:0,spent:50}],0,1),{gain:-100,returnRate:-1});
assert.deepEqual(model.comparePerformanceRange(sameSession,1,0),{gain:-10,returnRate:-.1},'a loss remains negative when dragging backward within the same day');
assert.deepEqual(model.comparePerformanceRange([{value:0,spent:0},{value:80,spent:100}],0,1),{gain:-20,returnRate:.8-1});
assert.deepEqual(model.comparePerformanceRange([{value:0},{value:80}],0,1,true),{gain:80,returnRate:null});
assert.equal(model.comparePerformanceRange([{value:100},{value:90}],0,1),null,'unknown portfolio contributions are not treated as zero');
assert.equal(model.comparePerformanceRange(linkedRange,0,6),null);
assert.deepEqual(model.comparePerformanceRange([linkedRange[0],null,linkedRange[3]],0,2),{gain:42,returnRate:null},'unavailable marks leave the linked rate indeterminate');
const fearScores = {'2026-03-06':38,'2026-03-07':28,'2026-03-08':18,'2026-03-09':20,'2026-03-11':50,'2026-03-13':0};
const fearPoints = [
  {date:'2026-03-06'},
  {date:'2026-03-06',xTime:Date.parse('2026-03-07')},
  {date:'2026-03-07'},
  {date:'2026-03-06',displayDate:'2026-03-08',xTime:Date.parse('2026-03-08')},
  ...['2026-03-09','2026-03-10','2026-03-11','2026-03-13','2026-03-14','2026-03-15'].map(date=>({date}))
];
const fearChart = model.fearBars(fearPoints,date=>fearScores[date],40,Date.parse('2026-03-15'));
assert.deepEqual(fearChart.data,[
  {x:Date.parse('2026-03-06T12:00:00Z'),y:2},
  {x:Date.parse('2026-03-09T12:00:00Z'),y:20},
  {x:Date.parse('2026-03-13T12:00:00Z'),y:40}
],'Fear bars appear midway after their weekday date, including before a weekend');
assert.deepEqual([...fearChart.scores],[
  ['2026-03-06',38],['2026-03-09',20],['2026-03-11',50],['2026-03-13',0]
],'the Fear readout combines actual weekday readings only');
const lastDayFear = model.fearBars([{date:'2026-03-13'}],date=>fearScores[date],40,Date.parse('2026-03-13'));
assert.deepEqual(lastDayFear.data,[],'Fear does not move onto a purchase date or outside the chart at the right boundary');
assert.equal(lastDayFear.scores.get('2026-03-13'),0,'the exact Fear score is still available at the boundary on hover');

const aggregateBuys=(trades,start,end,period,scores={})=>model.purchaseVolumeByPeriod(
  trades.map(([date,amount])=>({date,amount})),Date.parse(start),Date.parse(end),period,day=>scores[day]);
const fearBands={'0-10':0,'10-20':0,'20-30':0,'30-40':0,'above-40':0};
const ytdBuys=aggregateBuys([
  ['2026-04-04',50],['2026-01-05',100],['2026-01-05',50],['2026-01-11',70],['2026-02-02',80],
  ['2025-12-31',999],['2026-10-25',100],['2026-12-20',55],['2026-12-21',999],['2026-02-30',999],
  ['2026-01-11',-100],['2026-01-11','100']
],'2025-12-31','2026-12-20','ytd',{
  '2026-01-05':24.9,'2026-01-11':25,'2026-02-02':40,'2026-10-25':40.1,'2026-12-20':101
});
assert.equal(ytdBuys.total,505,'year-to-date excludes the prior close, future days and invalid purchases');
assert.equal(ytdBuys.count,7,'multiple purchases on one day each contribute their full amount');
assert.equal(ytdBuys.classifiedTotal,400,'the Fear percentages use the covered volume, while purchase totals keep all lots');
assert.deepEqual(ytdBuys.breakdown,{...fearBands,'20-30':220,'30-40':80,'above-40':100});
assert.deepEqual(ytdBuys.groups[0],{start:'2026-01-01',end:'2026-01-31',total:220,count:3,classifiedTotal:220,
  breakdown:{...fearBands,'20-30':220}});
assert.deepEqual(ytdBuys.groups.map(({start,end,total})=>[start,end,total]),[
  ['2026-01-01','2026-01-31',220],['2026-02-01','2026-02-28',80],
  ['2026-04-01','2026-04-30',50],['2026-10-01','2026-10-31',100],['2026-12-01','2026-12-20',55]
],'months are chronological and use the exact visible end date');
assert.deepEqual(ytdBuys.days,[
  {date:'2026-01-05',total:150,start:'2026-01-01',end:'2026-01-31',band:'20-30'},
  {date:'2026-01-11',total:70,start:'2026-01-01',end:'2026-01-31',band:'20-30'},
  {date:'2026-02-02',total:80,start:'2026-02-01',end:'2026-02-28',band:'30-40'},
  {date:'2026-04-04',total:50,start:'2026-04-01',end:'2026-04-30',band:null},
  {date:'2026-10-25',total:100,start:'2026-10-01',end:'2026-10-31',band:'above-40'},
  {date:'2026-12-20',total:55,start:'2026-12-01',end:'2026-12-20',band:null}
],'daily markers sum same-day purchases and retain their period and Fear band, including days without a Fear reading');
let scoreLookups=0;
const sameDayLots=model.purchaseVolumeByPeriod(
  [{date:'2026-02-02',amount:60},{date:'2026-02-02',amount:40}],
  Date.parse('2026-02-01'),Date.parse('2026-02-28'),'1y',()=>{scoreLookups++;return 10;});
assert.equal(scoreLookups,1,'purchases on the same day share one score lookup');
assert.equal(sameDayLots.days[0].band,'10-20');
assert.equal(sameDayLots.breakdown['10-20'],100);
const weeklyBuys=aggregateBuys([['2026-11-19',99],['2026-11-22',42],['2026-11-23',18],['2026-12-20',40]],
  '2026-11-18','2026-12-20','1m',{'2026-11-22':0});
assert.deepEqual(weeklyBuys.groups.map(({start,end,total})=>[start,end,total]),[
  ['2026-11-20','2026-11-22',42],['2026-11-23','2026-11-29',18],['2026-12-14','2026-12-20',40]
],'the earlier opening quote is excluded and weeks start on Monday');
assert.equal(weeklyBuys.breakdown['0-10'],60,'a measured zero also covers a purchase on the following day');
const sentimentBoundaries=aggregateBuys(
  Array.from({length:6},(_,index)=>['2026-01-0'+(index+1),1]), '2026-01-01', '2026-01-06', 'ytd',
  {'2026-01-01':0,'2026-01-02':10,'2026-01-03':20,'2026-01-04':30,'2026-01-05':40,'2026-01-06':40.01});
assert.deepEqual(sentimentBoundaries.breakdown,{'0-10':1,'10-20':1,'20-30':1,'30-40':2,'above-40':1},
  'band boundaries are unambiguous and 40 stays in the fourth band');
assert.deepEqual(sentimentBoundaries.days.map(({band})=>band),['0-10','10-20','20-30','30-40','30-40','above-40']);
const weekendScores={'2026-10-30':26.319328,'2026-11-02':19.391718};
const weekendBuys=aggregateBuys([['2026-11-01',2535],['2026-11-01',2167]],
  '2026-11-01','2026-11-30','1y',weekendScores);
assert.equal(weekendBuys.classifiedTotal,4702);
assert.equal(weekendBuys.groups[0].breakdown['20-30'],4702,
  'the reading prior to the chart window covers a weekend purchase without looking ahead');
assert.equal(weekendBuys.days[0].band,'20-30','a weekend marker uses the same prior reading as its period breakdown');
assert.equal(model.purchaseFearScore('2026-11-02',day=>weekendScores[day]),19.391718,'prefer an exact observation');
assert.equal(model.purchaseFearScore('2026-11-05',day=>weekendScores[day]),19.391718,'cover a three-day holiday closure');
assert.equal(model.purchaseFearScore('2026-11-06',day=>weekendScores[day]),undefined,'never fill a long gap with stale data');
assert.equal(model.purchaseFearScore('2026-10-29',day=>weekendScores[day]),undefined,'never use a future observation');
assert.equal(model.purchaseFearScore('2026-02-30',()=>20),undefined,'reject invalid dates');
const periodBuys=[['2024-02-29',20],['2024-03-31',30],['2024-04-01',40],['2026-10-01',10]];
assert.deepEqual(aggregateBuys(periodBuys,'2023-12-20','2026-12-20','3y').groups.map(({start,end,total})=>[start,end,total]),[
  ['2024-01-01','2024-03-31',50],['2024-04-01','2024-06-30',40],['2026-10-01','2026-12-20',10]
]);
assert.deepEqual(aggregateBuys(periodBuys,'2010-01-01','2026-12-20','max').groups.map(({start,end,total})=>[start,end,total]),[
  ['2024-01-01','2024-12-31',90],['2026-01-01','2026-12-20',10]
]);
const onePurchaseWeek=aggregateBuys([['2026-12-14',20],['2026-12-20',30]],
  '2026-12-13T21:00:00Z','2026-12-20T14:00:00Z','1w');
assert.equal(onePurchaseWeek.groups.length,1);
assert.equal(onePurchaseWeek.total,50,'the entire visible date counts even when the last quote is intraday');
assert.deepEqual(aggregateBuys([], '2026-12-21','2026-12-20','max'),
  {total:0,count:0,classifiedTotal:0,groups:[],days:[],breakdown:fearBands});

const other=[{date:'2024-08-01',value:10,spent:7}];
assert.deepEqual(model.combinedLedger([ledger,other]).at(-1),{date:'2024-08-01',value:335,spent:269});
assert.equal(purchases.purchaseRanking([first,second]).groups.missing.volume,62);
const datedBuys=[{date:'2022-01-01',amount:100},{date:'2023-01-01',amount:200}];
const closing={date:'2024-01-01',value:100*1.25**2+200*1.25};
assert.ok(Math.abs(model.purchaseCagr(datedBuys,closing)-.25)<1e-12);
assert.ok(Math.abs(model.purchaseCagr(datedBuys,{...closing,value:100*.9**2+200*.9})+.1)<1e-12);
assert.ok(Math.abs(model.purchaseCagr(datedBuys,{...closing,value:300}))<1e-12);
assert.equal(model.purchaseCagr(datedBuys,{date:'2022-01-01',value:100}),null);
assert.equal(model.purchaseCagr(datedBuys,null),null);

const benchmarkBuys=[
  {date:'2023-01-02',amount:100},
  {date:'2023-12-30',amount:50},
  {date:'2024-12-31',amount:40}
];
const benchmarkQuotes=[
  ['2023-01-02',10],['2023-12-29',11],['2024-01-02',12],['2024-12-30',15]
];
const benchmarkStock=[
  {date:'2023-01-02',value:100,spent:100},
  {date:'2023-12-29',value:120,spent:100},
  {date:'2024-01-02',value:170,spent:150},
  {date:'2024-12-30',value:250,spent:150},
  {date:'2024-12-31',value:290,spent:190}
];
const benchmark=model.benchmarkComparison(benchmarkStock,benchmarkBuys,benchmarkQuotes);
assert.equal(benchmark.end.date,'2024-12-30');
assert.equal(benchmark.end.stock,250);
assert.equal(benchmark.end.spent,150);
assert.ok(Math.abs(benchmark.end.etf-212.5)<1e-12);
assert.equal(benchmark.covered,2);
assert.equal(benchmark.years.length,2);
assert.ok(Math.abs(benchmark.years[0].stock-.2)<1e-12);
assert.ok(Math.abs(benchmark.years[0].etf-.1)<1e-12);
assert.ok(benchmark.stockCagr>benchmark.etfCagr);
assert.equal(model.benchmarkComparison(benchmarkStock,benchmarkBuys,benchmarkQuotes.slice(1)),null);
assert.equal(model.benchmarkComparison(benchmarkStock,benchmarkBuys,benchmarkQuotes.slice(0,3)),null);
assert.deepEqual(model.benchmarkLine(benchmarkStock,benchmarkQuotes).map(point=>Math.round(point.y)),[100,110,120,150]);

const portfolioBenchmark=(rows,period,metric)=>model.benchmarkPortfolioLine(
  rows,benchmarkBuys,benchmarkQuotes,period,metric).map(point=>Math.round(point.y*100)/100);
assert.deepEqual(portfolioBenchmark(benchmarkStock,'max','value'),[100,110,170,212.5]);
assert.deepEqual(portfolioBenchmark(benchmarkStock,'max','gain'),[0,10,20,62.5]);
assert.deepEqual(portfolioBenchmark(benchmarkStock.slice(1),'3y','gain'),[0,10,52.5]);
assert.deepEqual(portfolioBenchmark(benchmarkStock.slice(3),'1d','value'),[]);

const holidayOverview=[
  {date:'2026-12-28',value:0},
  {date:'2026-12-29',value:250,spent:0},
  {date:'2026-12-30',value:260,spent:0,displayDate:'2026-12-31',xTime:Date.parse('2026-12-31')}
];
const holidayBenchmark=[['2026-12-28',95],['2026-12-29',100],['2026-12-30',104],['2026-12-31',200]];
const normalizedOverview=model.benchmarkOpeningValueLine(holidayOverview,holidayBenchmark,'value');
assert.deepEqual(normalizedOverview.map(({quoteDate,y})=>[quoteDate,y]),[['2026-12-29',250],['2026-12-30',260]]);
assert.equal(normalizedOverview.at(-1).x,Date.parse('2026-12-31'),'retain the chart position without using an ETF price from that display date');
const normalizedGain=model.benchmarkOpeningValueLine(holidayOverview,holidayBenchmark,'gain');
assert.equal(normalizedGain[0].y,0);
assert.ok(Math.abs(normalizedGain[1].y-10)<1e-12);
assert.deepEqual(model.benchmarkOpeningValueLine([holidayOverview.at(-1),holidayOverview.at(-1)],holidayBenchmark,'value'),[],
  'repeating an observed date cannot establish a second verified price');
assert.deepEqual(model.benchmarkOpeningValueLine(holidayOverview,holidayBenchmark.slice(2),'value'),[],
  'a displayed date and a zero capital point do not replace the missing overlapping price');
assert.equal(model.benchmarkOpeningValueLine(holidayOverview,holidayBenchmark.slice(0,2),'value',
  {date:'2026-12-30',price:104,observedAt:Date.parse('2026-12-30T13:06:01Z')}).at(-1).y,260);

const benchmarkNow=Date.parse('2024-12-31T12:00:00Z');
const benchmarkLiveQuote={date:'2024-12-31',price:16,currency:'EUR',as_of:'2024-12-31T10:00:00Z',retrieved_at:'2024-12-31T10:10:00Z'};
const benchmarkItem={rows:benchmarkQuotes,intraday_quote:benchmarkLiveQuote};
const liveBenchmark=model.benchmarkIntradayQuote(benchmarkItem,benchmarkNow);
assert.equal(liveBenchmark.observedAt,Date.parse(benchmarkLiveQuote.as_of));
for (const bad of [{currency:'USD'},{date:'2024-12-30'},{price:0},{as_of:'2024-12-31T13:00:00Z'},
    {retrieved_at:'2024-12-31T13:00:00Z'}]) {
  assert.equal(model.benchmarkIntradayQuote({...benchmarkItem,intraday_quote:{...benchmarkLiveQuote,...bad}},benchmarkNow),null);
}
assert.equal(model.benchmarkIntradayQuote({...benchmarkItem,rows:[...benchmarkQuotes,['2024-12-31',17]]},benchmarkNow),null);

const liveBenchmarkDay=benchmarkStock.slice(-2);
const stockDayLine=model.benchmarkLine(liveBenchmarkDay,benchmarkQuotes,liveBenchmark);
assert.equal(stockDayLine.length,2);
assert.ok(Math.abs(stockDayLine.at(-1).rate-(16/15-1))<1e-12);
assert.equal(stockDayLine.at(-1).quoteDate,'2024-12-31');
const depotDayLine=model.benchmarkPortfolioLine(liveBenchmarkDay,benchmarkBuys,benchmarkQuotes,'1d','value',liveBenchmark);
assert.equal(depotDayLine.length,2);
assert.ok(Math.abs(depotDayLine.at(-1).y-(212.5*16/15+40))<1e-12,
  'New orders show as cash until their next verified ETF close');
const depotWeekLine=model.benchmarkPortfolioLine(liveBenchmarkDay,benchmarkBuys,benchmarkQuotes,'1w','gain',liveBenchmark);
assert.ok(Math.abs(depotWeekLine.at(-1).y-(212.5*16/15-212.5))<1e-12);

const carriedStockWeek=model.extendChartToToday(benchmarkStock.slice(0,-1),'1w',benchmarkNow);
assert.equal(carriedStockWeek.at(-1).displayDate,'2024-12-31');
assert.equal(model.benchmarkLine(carriedStockWeek,benchmarkQuotes).at(-1).quoteDate,'2024-12-30');
assert.equal(model.benchmarkLine(carriedStockWeek,benchmarkQuotes,liveBenchmark).at(-1).quoteDate,'2024-12-31');
assert.equal(model.benchmarkLine(carriedStockWeek,benchmarkQuotes,liveBenchmark).at(-1).x,Date.parse('2024-12-31'));


const prose='Am 28.05.2024 8 Stück zu 64,38 €';
const markdown='| price | amount | value | date | profit | growth |\n| --- | --- | --- | --- | --- | --- |\n| 64,38 € | 8 | 515,04 € | 28.05.2024 | 20 € | 10% |';
const expected=[{date:'2024-05-28',shares:8,price:64.38,amount:515.04}];
assert.deepEqual(purchases.parseImportRows(prose).map(r=>({...r,amount:Number(r.amount.toFixed(2))})),expected);
assert.deepEqual(purchases.parseImportRows(markdown),expected);
assert.deepEqual(purchases.parseImportRows('28.05.2024;8;64,38;515,04'),expected);
assert.deepEqual(purchases.parseImportRows('2026-01-12: 10 shares at €123.45'),[{date:'2026-01-12',shares:10,price:123.45,amount:1234.5}]);
assert.deepEqual(purchases.parseImportRows('2026-01-12;1,234;€1,234.50;€1,523.37'),[{date:'2026-01-12',shares:1.234,price:1234.5,amount:1523.37}]);
assert.throws(()=>purchases.parseImportRows('Kauf am 30.02.2024; 5; 23,10'),/Row 1/);
assert.throws(()=>purchases.parseImportRows('28.05.2024 8 64,38 515,04'),/Row 1/);
const fiveYears=['2019-12-05','2021-12-03','2023-12-05','2024-12-05'].map((date,index)=>({date,value:100+index,spent:0}));
assert.equal(model.performanceWindow(fiveYears,'3y',true)[0].date,'2021-12-03');
assert.equal(model.performanceWindow(fiveYears,'5y',true)[0].date,'2019-12-05');

const eurMarket = require('../client/eur-market.js');
const confirmedFx={base:'EUR',as_of:'2026-12-04',rates:{USD:1.08}};
const bundled={through:'2026-12-03',rows:[{date:'2026-12-03',close:250}]};
const freshQuote={currency:'USD',as_of:'2026-12-04T21:00:00+00:00',price:259.2,field_sources:{price:'live'}};
const fx = eurMarket.rates(null,confirmedFx);
const mark = eurMarket.quote(freshQuote,fx);
const updated=model.withLatestQuote(bundled,freshQuote,mark);
assert.equal(bundled.rows.length,1);
assert.deepEqual(updated.rows.at(-1),{date:'2026-12-04',close:mark.value,fx:1.08,observedAt:Date.parse(freshQuote.as_of)});
assert.ok(Math.abs(mark.value-240)<1e-10);
const oneDay=model.performanceWindow(updated.rows.map(({date,close})=>({date,value:close,spent:0})),'1d',true);
assert.ok(Math.abs(oneDay.at(-1).gain+10)<1e-10);
assert.equal(model.withLatestQuote(bundled,{...freshQuote,field_sources:{price:'previous'}},mark),bundled);
assert.equal(eurMarket.quote(freshQuote,eurMarket.rates(null,{...confirmedFx,as_of:'2026-12-07'})),null);
assert.equal(eurMarket.quote(freshQuote,eurMarket.rates(null,{...confirmedFx,as_of:'2026-11-27'})),null);
assert.equal(eurMarket.quote({...freshQuote,as_of:'2026-12-07T16:00:00+01:00'},fx).date,'2026-12-07');
assert.equal(eurMarket.quote({...freshQuote,currency:'EUR'},fx).value,259.2);
assert.equal(model.withLatestQuote(updated,freshQuote,{...mark,value:241}).rows.at(-1).close,241);

const monday={date:'2026-12-07',value:232,fx:{rate:1.08}};
const intradayStock={...freshQuote,price_returns:{source_status:'live',currency:'USD',as_of:'2026-12-04',
  periods:{'1d':{start:'2026-12-03',end:'2026-12-04',annualized:false,value:-4}}}};
const bridged=model.withLatestQuote(bundled,intradayStock,monday,()=>({rate:1.08}));
assert.equal(bridged.rows[1].date,'2026-12-04');
assert.ok(Math.abs(bridged.rows[1].close-240)<1e-10);
assert.equal(bridged.rows.at(-1).date,'2026-12-07');
assert.equal(model.withLatestQuote(bundled,intradayStock,monday,()=>null).rows.length,2);

const recentClose = (date, value) => [date,value,date+'T21:00:00Z'];
const currentStock = {...freshQuote,ticker:'TEST',currency:'EUR',as_of:'2026-12-11T15:00:00Z',
  price_returns:{source_status:'live',currency:'EUR',as_of:'2026-12-10',recent_closes:[
    recentClose('2026-12-03',100), recentClose('2026-12-04',110), recentClose('2026-12-07',105),
    recentClose('2026-12-08',108), recentClose('2026-12-09',112), recentClose('2026-12-10',120)
  ]}};
const recentMarket=model.withLatestQuote(bundled,currentStock,{date:'2026-12-11',value:125,fx:{rate:1}},()=>({rate:1}));
const recentLedger=recentMarket.rows.map(row=>({date:row.date,value:row.close,observedAt:row.observedAt,spent:0}));
const now=Date.parse('2026-12-11T15:15:00Z');
const week=model.performanceWindow(recentLedger,'1w',true,now);
assert.deepEqual(week.map(row=>row.date),['2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11']);
assert.equal(week.at(-1).gain,15);
assert.deepEqual(model.performanceBounds('1w',now),{min:Date.parse('2026-12-04'),max:Date.parse('2026-12-11')});
const day=model.performanceWindow(recentLedger,'1d',true,now);
assert.deepEqual(day.map(row=>row.date),['2026-12-10','2026-12-11']);
assert.equal(day.at(-1).gain,5);
assert.equal(day.at(-1).xTime,Date.parse('2026-12-11'));
assert.deepEqual(model.performanceBounds('1d',now,day),{
  min:Date.parse('2026-12-10'),max:Date.parse('2026-12-11')
});
const multipleMarks=[...recentLedger,{
  ...recentLedger.at(-1),value:128,observedAt:Date.parse('2026-12-11T21:00:00Z')
}];
const afterClose=Date.parse('2026-12-11T22:00:00Z');
const afterCloseDay=model.performanceWindow(multipleMarks,'1d',true,afterClose);
assert.equal(afterCloseDay.length,2);
assert.equal(afterCloseDay.at(-1).gain,8);
for (const date of ['2026-12-12T08:00:00Z','2026-12-13T15:15:00Z','2026-12-14T07:50:00Z']) {
  const at=Date.parse(date);
  const latest=model.performanceWindow(multipleMarks,'1d',true,at);
  assert.deepEqual(latest.map(row=>row.displayDate ?? row.date),['2026-12-11',date.slice(0,10)]);
  assert.equal(latest.at(-1).gain,0);
  assert.equal(latest.at(-1).value,128);
  assert.deepEqual(model.performanceBounds('1d',at,latest),{
    min:Date.parse('2026-12-11'),max:Date.parse(date.slice(0,10))
  });
}
const mondayMorning=Date.parse('2026-12-14T07:50:00Z');
const todayQuote={date:'2026-12-14',value:55,spent:0,observedAt:mondayMorning-1000,retrievedAt:mondayMorning};
const mixed=model.combinedDailyWindow([multipleMarks,[{date:'2026-12-11',value:50,spent:0},todayQuote]],mondayMorning);
assert.deepEqual(mixed.map(row=>row.date),['2026-12-11','2026-12-14']);
assert.deepEqual(mixed.map(row=>row.value),[178,183]);
assert.equal(mixed.at(-1).gain,5);
assert.equal(mixed.at(-1).retrievedAt,mondayMorning);
assert.deepEqual(model.performanceWindow([todayQuote],'1d',true,mondayMorning),[]);
const run=(date,price,observed)=>({date,retrieved_at:date+'T07:45:00Z',quotes:{TEST:[price,'EUR',observed]}});
const runs=[
  run('2026-12-15',95,'2026-12-14T21:00:00Z'),
  run('2026-12-16',100,'2026-12-16T05:30:00Z'),
  run('2026-12-17',105,'2026-12-16T21:00:00Z')
];
const session=Date.parse('2026-12-17T09:00:00Z');
const position={stock:{ticker:'TEST',currency:'EUR'}};
const latestRun=model.refreshWindow(runs,[position],()=>null,session,true);
assert.deepEqual(latestRun.map(row=>[row.date,row.value,row.gain]),[['2026-12-16',100,0],['2026-12-17',105,5]]);
assert.equal(latestRun[1].observedAt,Date.parse('2026-12-16T21:00:00Z'));
const repeated=[...runs,run('2026-12-18',105,'2026-12-16T21:00:00Z')];
assert.deepEqual(model.refreshWindow(repeated,[position],()=>null,Date.parse('2026-12-18T09:00:00Z'),true)
  .map(row=>row.date),['2026-12-16','2026-12-18']);
const held={...position,ledger:[{date:'2026-12-16',value:210,spent:80}],market:{rows:[{date:'2026-12-16',close:105}]}};
assert.deepEqual(model.refreshWindow(runs,[held],()=>null,session).map(row=>row.value),[200,210]);
const nextMorning=Date.parse('2026-12-12T08:00:00Z');
for (const period of ['1w','ytd','max']) {
  const tradingRows=model.performanceWindow(recentLedger,period,false,nextMorning);
  const throughToday=model.extendChartToToday(tradingRows,period,nextMorning);
  const latest=throughToday.at(-1), previous=tradingRows.at(-1);
  assert.equal(throughToday.length,tradingRows.length+1,period);
  assert.equal(latest.displayDate,'2026-12-12',period);
  assert.equal(latest.date,'2026-12-11',period);
  assert.equal(latest.xTime,Date.parse('2026-12-12'),period);
  assert.equal(latest.observedAt,previous.observedAt,period);
  assert.equal(latest.value,previous.value,period);
  assert.equal(latest.gain,previous.gain,period);
  assert.equal(latest.returnRate,previous.returnRate,period);
  assert.equal(previous.displayDate,undefined,period);
}
assert.equal(model.extendChartToToday(week,'1w',now),week);
assert.equal(model.extendChartToToday(recentLedger,'max',Date.parse('2026-12-11T23:15:00Z')).at(-1).displayDate,'2026-12-12');
assert.deepEqual(model.extendChartToToday([],'max',nextMorning),[]);
assert.equal(model.withLatestQuote(null,currentStock,{date:'2026-12-11',value:125,fx:{rate:1}},()=>({rate:1})).rows.length,7);

const ecbHistory={currencies:['USD'],rows:[['2024-12-31',1.25],['2025-12-31',1.10],['2026-12-31',1]]};
const historyFx=eurMarket.rates(ecbHistory);
const total={start:'2025-12-31',end:'2026-12-31',annualized:false,value:50};
assert.ok(Math.abs(eurMarket.period(total,'USD',historyFx).value-65)<1e-10);
const annual={...total,start:'2024-12-31',annualized:true,value:10};
assert.ok(Math.abs(eurMarket.period(annual,'USD',historyFx).value-(110*1.25**(365.2425/730)-100))<1e-10);
assert.equal(eurMarket.period(total,'EUR',historyFx),total);
assert.equal(eurMarket.period(total,'SGD',historyFx).value,null);
assert.equal(eurMarket.historyInEuro({currency:'USD',periods:{ytd:total}},historyFx).currency,'EUR');

assert.deepEqual(model.periods.slice(-4),[['1y','1Y'],['3y','3Y'],['5y','5Y'],['max','MAX']]);
const cards=[
  {id:'a',positionValue:100,growth:-.1,cagr:.05},
  {id:'b',positionValue:250,growth:null,cagr:-.1},
  {id:'c',positionValue:200,growth:.2,cagr:null},
];
for(const [field,order] of [['positionValue','bca'],['growth','cab'],['cagr','abc']])
  assert.equal(model.sortPositions(cards,field).map(card=>card.id).join(''),order);
for(const [field,order] of [['positionValue','acb'],['growth','acb'],['cagr','bac']])
  assert.equal(model.sortPositions(cards,field,'ascending').map(card=>card.id).join(''),order);
const companies=[{name:'Microsoft'},{name:'Apple'},{name:'NVIDIA'},{name:null}];
assert.deepEqual(model.sortPositions(companies,'name').map(card=>card.name),['NVIDIA','Microsoft','Apple',null]);
assert.deepEqual(model.sortPositions(companies,'name','ascending').map(card=>card.name),['Apple','Microsoft','NVIDIA',null]);
assert.equal(cards.map(card=>card.id).join(''),'abc');

console.log('PASS performance periods, split-adjusted holdings, buy cash flows and shared ratings');
