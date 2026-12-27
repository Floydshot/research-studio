'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const eur=require('../client/eur-market.js');
const model=require('../client/performance-model.js');
const {scenarioCardDisplay}=require('../client/scenario-card-display.js');
const {buildDividendCalendar}=require('../client/dividend-calendar.js');
const now=Date.parse('2026-12-21T10:00:00Z');
const fx=()=>({rate:2,as_of:'2026-12-18'});
const listing={price:110,currency:'EUR',as_of:'2026-12-21T09:00:00Z',retrieved_at:'2026-12-21T09:01:00Z',symbol:'SYN.DE',venue:'Xetra',isin:'US0000000001'};
const stock={ticker:'SYN',currency:'USD',isin:listing.isin,price:200,as_of:'2026-12-18T21:00:00Z',field_sources:{price:'live'},
  dividend_annual:4,dividend_growth:{currency:'USD'},eur_quote:listing,
  eur_price_history:{symbol:'SYN.DE',currency:'EUR',rows:[{date:'2026-12-17',close:95},{date:'2026-12-18',close:100}]}};
const copy=value=>JSON.parse(JSON.stringify(value));
const near=(actual,expected)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-8,`${actual} != ${expected}`);

// Listing preference never changes the native record or the native dividend FX.
const original=copy(stock), quote=eur.quote(stock,fx);
assert.equal(quote.value,110);
assert.equal(quote.fx.rate,2);
assert.equal(quote.eurQuote,listing);
assert.deepEqual(stock,original);
assert.equal(eur.quote(stock,()=>null).value,110,'A genuine EUR quote needs no FX conversion for display');
for (const patch of [{currency:'USD'},{price:0},{price:Infinity},{symbol:''},{isin:'DIFFERENT'},
  {as_of:'invalid'},{retrieved_at:'invalid'},{as_of:'2099-01-01T00:00:00Z'},{retrieved_at:'2099-01-01T00:00:00Z'}]) {
  assert.equal(eur.quote({...stock,eur_quote:{...listing,...patch}},fx).value,100,'An invalid listing falls back to native price / FX');
}
assert.equal(eur.listingQuote({...stock,eur_quote:null},now),null);
assert.deepEqual(eur.listingHistory({...stock,eur_price_history:{...stock.eur_price_history,symbol:'OLD.DE'}},now),[]);
assert.deepEqual(eur.listingHistory({...stock,eur_price_history:{...stock.eur_price_history,currency:'USD'}},now),[]);

// Weight-mode shares use the displayed EUR price, not raw USD / a fabricated FX.
const row={included:true,weight:100,stock,fx:quote.fx,unitPriceEUR:quote.value};
near(scenarioCardDisplay(row,{allocationMode:'weights',initial:1100},100).shares,10);
near(scenarioCardDisplay({...row,fx:null},{allocationMode:'weights',initial:1100},100).shares,10);

// Exercise the actual Outlook assumption function: 10 unchanged shares still
// distribute 10 * USD 4 / 2 EUR, while their current EUR value is now 1,100.
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const start=html.indexOf('    function futureDividendBasis('), end=html.indexOf('    function initFutureStudio()',start);
const numeric=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const settings={allocationMode:'shares',shares:{SYN:10},weights:{},excluded:{},source:'manual',manual:5};
const context={stock,settings,state:{portfolio:'tech'},quoteEUR:value=>eur.quote(value,fx),futureModelsDividends:()=>true,
  futureNumber:numeric,number:numeric,positive:value=>numeric(value)!==null&&value>0?value:null,
  futureValidInput:(value,min,max)=>numeric(value)!==null&&value>=min&&value<=max,futureScenarioStocks:()=>[stock]};
vm.runInNewContext(html.slice(start,end)+';result=futureStockAssumptions(stock,settings);',context);
near(context.result.valueEUR,1100);
near(context.result.dividendYieldPct*context.result.valueEUR/100,20);
assert.equal(context.result.unitPriceEUR,110);
assert.equal(context.result.fx.rate,2);

// Research uses the same EUR yield basis without relying on complete Overview totals.
const syntheticShare=(ticker,div_yield,source='live')=>({ticker,currency:'USD',div_yield,field_sources:{div_yield:source}});
const lowYield={...syntheticShare('LOW',3),price:30,dividend_annual:.9,dividend_growth:{currency:'USD'}};
const atThreshold=syntheticShare('EDGE',1.5);
const unknown=syntheticShare('UNKNOWN',.5,'initial');
const duplicate=syntheticShare('DUP',4);
const etf={...syntheticShare('FUND',4),asset_type:'etf'};
const holdings=[lowYield,atThreshold,unknown,duplicate,etf];
const depots=[{id:'mixed',stocks:holdings},{id:'growth',stocks:[duplicate,etf]}];
const directoryStart=html.indexOf('    function researchDirectoryGroups(');
const directoryEnd=html.indexOf('    function renderDeepResearch()',directoryStart);
const directoryContext={...context, depots,holdings,isETF:stock=>stock.asset_type==='etf',
  quoteEUR:stock=>stock===lowYield?{value:50,eurQuote:{},fx:{rate:2}}:null,
  futureModelsDividends:id=>id==='mixed',GROWTH_YIELD_BELOW:1.5, window:require('../client/portfolio-composition.js')};
const grouped=vm.runInNewContext(html.slice(start,end)+html.slice(directoryStart,directoryEnd)+
  '\nJSON.stringify(researchDirectoryGroups(depots,holdings),(key,value)=>value?.ticker??value);',directoryContext);
assert.deepEqual(JSON.parse(grouped),{growth:['LOW','DUP'],dividends:['EDGE','UNKNOWN'],etfs:['FUND']});

const payer={...stock,dividend_growth:{currency:'USD',end:'2026-12-18',date_basis:'ex_dividend_date',cash_events:[{date:'2026-05-01',amount:4}]}};
near(buildDividendCalendar([{stock:payer,name:'Synthetic',ticker:'SYN',value:1100}],value=>eur.quote(value,fx),0).total,20);

// The first EUR session can use an independently verified prior daily close.
const nativeRuns=[{date:'2026-12-18',retrieved_at:'2026-12-18T22:00:00Z',quotes:{SYN:[200,'USD','2026-12-18T21:00:00Z']},fx_rates:{USD:2},fx_as_of:'2026-12-18'},
  {date:'2026-12-21',retrieved_at:'2026-12-21T09:01:00Z',quotes:{SYN:[200,'USD','2026-12-18T21:00:00Z']},fx_rates:{USD:2},fx_as_of:'2026-12-18'}];
const perShare=model.refreshWindow(nativeRuns,[{stock}],fx,now,true);
assert.deepEqual(perShare.map(point=>[point.date,point.value]),[['2026-12-18',100],['2026-12-21',110]]);
near(perShare.at(-1).gain,10);
assert.equal(perShare[0].observedAt,undefined,'A daily close never acquires an invented exact timestamp');
assert.equal(perShare.at(-1).observedAt,Date.parse(listing.as_of));
const noHistory={...stock,eur_price_history:null};
assert.deepEqual(model.refreshWindow(nativeRuns,[{stock:noHistory}],fx,now,true),[],'No native/USD baseline may be compared with the new EUR quote');
const wrongSymbol=copy(nativeRuns);
wrongSymbol[0].eur_quotes={SYN:[90,'EUR','2026-12-18T16:30:00Z','WRONG.DE']};
assert.deepEqual(model.refreshWindow(wrongSymbol,[{stock:noHistory}],fx,now,true),[]);
wrongSymbol[0].eur_quotes.SYN[3]='SYN.DE';
near(model.refreshWindow(wrongSymbol,[{stock:noHistory}],fx,now,true).at(-1).gain,20);
const noCurrent={...stock,eur_quote:null};
near(model.refreshWindow(wrongSymbol,[{stock:noCurrent}],fx,now,true).at(-1).gain,0,'An old EUR snapshot cannot override a missing current listing');

// Latest prices overlay the chart without rewriting native data or inventing
// an observation timestamp for Friday's verified EUR daily close.
const bundled={ticker:'SYN',from:'2026-12-17',rows:[{date:'2026-12-17',close:90},{date:'2026-12-18',close:99,observedAt:123,fair:105}]};
const merged=model.withLatestQuote(bundled,stock,quote,fx);
assert.equal(bundled.rows.at(-1).close,99);
assert.equal(merged.rows.find(row=>row.date==='2026-12-18').close,100);
assert.equal(merged.rows.find(row=>row.date==='2026-12-18').observedAt,undefined);
assert.equal(merged.rows.find(row=>row.date==='2026-12-18').fair,105);
assert.equal(merged.rows.at(-1).close,110);
assert.equal(merged.rows.at(-1).quoteSymbol,'SYN.DE');
const laterNative={rows:[{date:'2026-12-21',close:999,observedAt:Date.parse('2026-12-21T09:30:00Z')}]};
assert.equal(model.withLatestQuote(laterNative,stock,quote,fx).rows.at(-1).close,110,
  'The chosen EUR venue takes precedence even if a different native venue traded later on the same day');
const localHoliday={...stock,eur_quote:{...listing,as_of:'2026-12-18T16:30:00Z'}};
const holidayMarket=model.withLatestQuote(laterNative,localHoliday,eur.quote(localHoliday,fx),fx);
assert.equal(holidayMarket.rows.at(-1).date,'2026-12-18');
assert.equal(holidayMarket.rows.at(-1).close,110,'A later native session cannot replace a closed EUR venue');

const held=(security,shares)=>{
  const market=model.withLatestQuote(null,security,eur.quote(security,fx),fx);
  return {stock:security,market,ledger:market.rows.map(row=>({date:row.date,value:row.close*shares,spent:80}))};
};
const second={...copy(stock),ticker:'SECOND',eur_quote:{...listing,price:18,symbol:'SECOND.DE'},
  eur_price_history:{symbol:'SECOND.DE',currency:'EUR',rows:[{date:'2026-12-18',close:20}]}};
const basket=model.refreshWindow(nativeRuns,[held(stock,2),held(second,3)],fx,now);
assert.deepEqual(basket.map(row=>row.value),[260,274]);
near(basket.at(-1).gain,14);
assert.deepEqual(model.refreshWindow(nativeRuns,[held(stock,2),held({...second,eur_price_history:null},3)],fx,now),[],
  'Portfolio 1D remains unavailable when a required EUR holding has no same-listing baseline');
assert.equal(model.hasEURListing([{stock}],now),true);
assert.equal(model.hasEURListing([{stock:noCurrent}],now),false);

// Real public feed fixture is optional and contains no user holdings.
if (process.argv[2]) {
  const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  const stocks=[...new Map(data.portfolios.flatMap(depot=>depot.stocks).map(value=>[value.ticker,value])).values()];
  let tested=0;
  for (const security of stocks.filter(value=>eur.listingQuote(value,now))) {
    const history=eur.listingHistory(security,now), baseline=history.findLast(row=>row.date<'2026-12-21');
    if (!baseline) continue;
    const result=model.refreshWindow(data.performance_refreshes,[{stock:security}],fx,now,true);
    near(result.at(-1)?.gain,security.eur_quote.price-baseline.close);
    assert.equal(result[0].observedAt,undefined);
    tested++;
  }
  assert.ok(tested>=14,'A real overlay validates at least all Tech positions');
  console.log('PASS '+tested+' real public EUR listings: same-listing daily close to current price');
}
console.log('PASS EUR listing preference, native FX preservation, Outlook shares/dividends, verified history and same-identity 1D baselines');
