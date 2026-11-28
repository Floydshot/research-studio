/* Pure composition tests: no browser, network, saved settings or private data. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {aggregateComposition} = require('../client/portfolio-composition.js');
let checks=0;
const equal=(actual,expected,message)=>{assert.deepEqual(actual,expected,message);checks++;};
const near=(actual,expected,message)=>{assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-8*Math.max(1,Math.abs(expected)),`${message}: ${actual} / ${expected}`);checks++;};
const clone=value=>JSON.parse(JSON.stringify(value));
const net=.73625;
const row=(ticker,name,weight,dividendYieldPct=0,extra={})=>({id:ticker,included:true,stock:{ticker,name,currency:'USD'},weight,dividendYieldPct,...extra});
const depot=(id,dividends,initial,rows,extra={})=>({id,name:id,dividends,includeInOverview:true,result:{initial},rows,...extra});
const growthA=depot('tech',false,100000,[row('A','Alpha',60),row('B','Beta',40)]);
const growthB=depot('custom-growth',false,300000,[row('A','Alpha',25),row('C','Gamma',75)]);
const dividendsA=depot('value',true,200000,[row('ALV.DE','Allianz',3,6),row('D05.SI','DBS',1,4)]);
const dividendsB=depot('custom-dividends',true,100000,[row('ALV.DE','Allianz',25,5),row('O','Realty Income',75,6)]);
const entries=[growthA,growthB,dividendsA,dividendsB],before=clone(entries);
const result=aggregateComposition(entries);
equal(result.growth.error,undefined,'Valid growth depots aggregate');
equal(result.dividends.error,undefined,'Valid dividend depots aggregate');
equal(result.growth.depotCount,2,'Growth depot count');
equal(result.growth.companyCount,3,'Same ticker in multiple growth depots is one company');
equal(result.growth.positions.map(position=>position.ticker),['C','A','B'],'Current-value descending order');
near(result.growth.totalValue,400000,'Growth depot EUR initial values add');
near(result.growth.positions[0].value,225000,'A larger depot retains its absolute influence');
near(result.growth.positions[1].value,135000,'Duplicate ticker adds current value across depots');
near(result.growth.positions[1].allocationPct,33.75,'Combined allocation uses group current EUR value');
equal(result.growth.annualNet,0,'Growth depots have no dividends');
equal(result.growth.positions.every(position=>position.annualNet===0&&position.payoutPct===0),true,'Growth payout columns are zero');
equal(result.dividends.depotCount,2,'Dividend depot count');
equal(result.dividends.companyCount,3,'Duplicate dividend company is merged');
near(result.dividends.totalValue,300000,'Dividend depot EUR values add');
const allianz=result.dividends.positions.find(position=>position.ticker==='ALV.DE');
near(allianz.value,175000,'Same dividend ticker can have different depot allocations');
near(allianz.annualNet,(150000*.06+25000*.05)*net,'Different observed yields are value-weighted before payout summation');
near(result.dividends.annualNet,(150000*.06+50000*.04+25000*.05+75000*.06)*net,'Net annual dividends apply the configured flat tax exactly once');
near(allianz.payoutPct,allianz.annualNet/result.dividends.annualNet*100,'Payout composition uses net annual payout shares');
near(result.dividends.positions.reduce((sum,position)=>sum+position.allocationPct,0),100,'Allocations sum to 100% per group');
near(result.dividends.positions.reduce((sum,position)=>sum+position.payoutPct,0),100,'Payout contributions sum to 100%');
equal(entries,before,'The function never mutates entries, rows or stock records');

const reversed=aggregateComposition([...entries].reverse());
equal(reversed,result,'Input depot order does not change totals or ordering');
const fractional=[depot('fraction-c',true,1000.01,[row('A','Alpha',1/3,1.7),row('B','Beta',2/3,3.3)]),depot('fraction-a',true,999.99,[row('A','Alpha',.1,1.7),row('B','Beta',.9,3.3)]),depot('fraction-b',true,1234.56,[row('A','Alpha',.7,1.7),row('B','Beta',.3,3.3)])];
const shuffled=fractional.slice().reverse().map(entry=>({...entry,rows:entry.rows.slice().reverse()}));
equal(aggregateComposition(shuffled),aggregateComposition(fractional),'Fractional weights retain deterministic sums when both depot and row order change');
const tie=aggregateComposition([depot('ties',false,200,[row('ZZ','Alpha',1),row('AA','Beta',1)])]);
equal(tie.growth.positions.map(position=>position.ticker),['ZZ','AA'],'Equal values use company name as tie-breaker');
const sameName=aggregateComposition([depot('same-name',false,200,[row('ZZ','Same',1),row('AA','Same',1)])]);
equal(sameName.growth.positions.map(position=>position.ticker),['AA','ZZ'],'Same company names use ticker as final tie-breaker');

const shares=depot('shares',true,40000,[row('A','Shares A',10000,5,{shares:20,valueEUR:10000}),row('B','Shares B',30000,3,{shares:100,valueEUR:30000})],{settings:{allocationMode:'shares'}});
const sharesResult=aggregateComposition([shares]).dividends;
near(sharesResult.totalValue,40000,'Shares mode initial is already EUR');
near(sharesResult.positions.find(position=>position.ticker==='A').value,10000,'Shares EUR weights are normalized once, not multiplied by shares again');
near(sharesResult.annualNet,(10000*.05+30000*.03)*net,'Shares-derived dividends use the EUR position values');
const assumedFuture=clone(shares);assumedFuture.result.final={portfolio:99999999};assumedFuture.result.monthly=1000;assumedFuture.result.reinvest=true;
equal(aggregateComposition([assumedFuture]),aggregateComposition([shares]),'Future end values, contributions and reinvestment do not alter today’s composition');

const ignored=depot('ignored',true,999999,[row('IGN','Ignored',1,99)],{includeInOverview:false,result:{error:'Invalid scenario'}});
equal(aggregateComposition([...entries,ignored]),result,'An excluded invalid depot adds nothing and cannot block composition');
equal(aggregateComposition([{...ignored,includeInOverview:true,settings:{includeInOverview:false}}]),aggregateComposition([]),'Settings-level exclusion is also respected');
const skipped=depot('skipped-rows',true,1000,[row('A','Alpha',1,5),row('NO','Not included',null,null,{included:false,problem:'Missing'}),row('ZERO','Zero weight',0,null)]);
equal(aggregateComposition([skipped]).dividends.companyCount,1,'Excluded and zero-weight rows are absent');
near(aggregateComposition([skipped]).dividends.annualNet,50*net,'Excluded and zero-weight rows do not dilute active weights');
const empty=aggregateComposition([]);
for(const kind of ['growth','dividends']) {
  equal(empty[kind].empty,true,`${kind} empty state is explicit`);
  equal(empty[kind].positions,[],`${kind} empty positions`);
  equal(empty[kind].totalValue,0,`${kind} has no invented capital`);
  equal(empty[kind].annualNet,0,`${kind} has no invented payouts`);
  equal(empty[kind].companyCount,0,`${kind} empty company count`);
}
const zero=aggregateComposition([depot('empty-custom',true,0,[])]);
equal(zero.dividends.empty,true,'A new empty depot remains clean');
equal(zero.dividends.depotCount,1,'An empty included depot remains counted as a depot');
equal(aggregateComposition([depot('plan-only',false,0,[row('A','Future position',100)])]).growth.empty,true,'An unfunded planned position is not a current holding');
const nonpayer=aggregateComposition([depot('nonpayer',true,1000,[row('A','No dividend',100,0)])]);
equal(nonpayer.dividends.annualNet,0,'A confirmed nonpayer does not create dividends');
equal(nonpayer.dividends.positions[0].payoutPct,0,'A zero-payout group has no NaN payout percentages');

const bad=depot('bad-growth',false,1000,[row('BAD','Bad',null)]);
const partial=aggregateComposition([bad,dividendsA]);
equal(partial.growth.invalidPortfolios,['bad-growth'],'An included invalid depot marks its group incomplete');
equal(partial.growth.totalValue,null,'A group error cannot be mistaken for zero holdings');
equal(partial.growth.positions,[],'No misleading partial positions are shown for an invalid group');
near(partial.dividends.totalValue,200000,'An independent valid group remains usable');
for(const replacement of [null,NaN,Infinity,-1,true,'1000']) {
  const input=depot('bad-initial',false,replacement,[row('A','Alpha',100)]);
  equal(!!aggregateComposition([input]).growth.error,true,'Invalid current capital fails closed: '+String(replacement));
}
for(const yieldPct of [null,NaN,Infinity,-1,101,true,'5']) {
  const input=depot('bad-yield',true,1000,[row('A','Alpha',1,yieldPct)]);
  equal(!!aggregateComposition([input]).dividends.error,true,'Invalid dividend yield fails closed: '+String(yieldPct));
}
equal(aggregateComposition([depot('unallocated',false,1000,[])]).growth.invalidPortfolios,['unallocated'],'Positive unallocated current capital is not ignored');
equal(aggregateComposition([depot('broken-result',false,1000,[row('A','Alpha',1)],{result:{error:'Missing input'}})]).growth.invalidPortfolios,['broken-result'],'An included failed scenario is not silently dropped');
const currentDespiteProjection=depot('today-valid',false,99999,[row('A','Alpha',1,0,{problem:'Bitte Wachstumsrate anpassen'})],{currentValue:12345,result:{error:'Missing future growth'}});
near(aggregateComposition([currentDespiteProjection]).growth.totalValue,12345,'Explicit current EUR value works independently of future projection errors');
equal(aggregateComposition([currentDespiteProjection]).growth.error,undefined,'A missing future growth assumption does not hide valid current holdings');
const incomeDespiteProjection=depot('income-today-valid',true,99999,[row('ALV.DE','Allianz',1,5,{problem:'Keine bestätigte Rendite verfügbar.'})],{currentValue:20000,result:{error:'Missing future return'}});
near(aggregateComposition([incomeDespiteProjection]).dividends.annualNet,1000*net,'Current observed dividend yield remains usable when future returns are missing');
const badExplicitCurrent={...growthA,currentValue:null};
equal(!!aggregateComposition([badExplicitCurrent]).growth.error,true,'An explicitly missing current value does not fall back to a stale projection amount');
equal(!!aggregateComposition([depot('broken-rows',false,1000,[null])]).growth.error,true,'Malformed rows do not crash aggregation');
equal(!!aggregateComposition([depot('mismatch',false,1000,[row('A','Alpha',1,0,{ticker:'B'})])]).growth.error,true,'Conflicting ticker metadata fails closed');
equal(!!aggregateComposition([growthA,{...growthB,id:growthA.id}]).growth.error,true,'Duplicate depot IDs cannot double count a depot');
equal(!!aggregateComposition([{...growthA,dividends:'false'}]).growth.error,true,'Missing or invalid depot type cannot silently become growth');
equal(!!aggregateComposition(null).growth.error,true,'Invalid collection fails closed');
equal(!!aggregateComposition(Array.from({length:23},(_,i)=>depot('too-many-'+i,false,0,[]))).growth.error,true,'Bounded maximum depot collection');
const huge=aggregateComposition([depot('huge-a',false,1e308,[row('A','Alpha',1)]),depot('huge-b',false,1e308,[row('B','Beta',1)])]);
equal(!!huge.growth.error,true,'Overflow cannot produce infinite totals');

const script=fs.readFileSync(path.join(__dirname,'..','client','portfolio-composition.js'),'utf8');
const browser={window:{}};vm.createContext(browser);vm.runInContext(script,browser);
equal(typeof browser.window.aggregateComposition,'function','Browser export exists without CommonJS');
equal(JSON.parse(JSON.stringify(browser.window.aggregateComposition(entries))),result,'Browser and CommonJS output agree');
console.log(`PASS ${checks} composition checks: current EUR allocations, ticker merging, net payouts, type/exclusion, shares, empty/error states and source immutability.`);
