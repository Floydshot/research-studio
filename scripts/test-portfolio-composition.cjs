/* Pure composition tests: no browser, network, saved settings or private data. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {aggregateComposition,aggregateProjectedComposition,compositionPeriodReturn,aggregateCompositionSectors,aggregateCompositionCountries,compositionSectorName} = require('../client/portfolio-composition.js');
let checks=0;
const equal=(actual,expected,message)=>{assert.deepEqual(actual,expected,message);checks++;};
const near=(actual,expected,message)=>{assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-8*Math.max(1,Math.abs(expected)),`${message}: ${actual} / ${expected}`);checks++;};
const clone=value=>JSON.parse(JSON.stringify(value));
const net=.73625;
const row=(ticker,name,weight,dividendYieldPct=0,extra={})=>({id:ticker,included:true,stock:{ticker,name,currency:'USD'},weight,dividendYieldPct,...extra});
const depot=(id,dividends,initial,rows,extra={})=>({id,name:id,dividends,includeInOverview:true,result:{initial},rows,...extra});
const growthA=depot('tech',false,100000,[row('A','Alpha',60),row('B','Beta',40)]);
const growthB=depot('custom-growth',false,300000,[row('A','Alpha',25),row('C','Gamma',75)]);
const growthPeriod=aggregateComposition([growthA]).growth;
near(compositionPeriodReturn(growthPeriod,stock=>stock.ticker==='A'?50:-20), (100000/90000-1)*100,'YTD compares current and opening values of the same holdings');
equal(compositionPeriodReturn(growthPeriod,stock=>stock.ticker==='A'?50:null),null,'Missing return data cannot produce a partial portfolio YTD');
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

const yieldSplit = {growthYieldBelow:1.5};
const mixedDividends = depot('mixed-dividends',true,80000,[
  row('MSFT','Microsoft',3,.81),
  row('LOW','Low-dividend equity',1,1.499),
  row('ZERO','No dividend',1,0),
  row('EDGE','At the threshold',1,1.5),
  row('INCOME','Income equity',1,4),
  row('FUND','ETF',1,0,{stock:{ticker:'FUND',name:'ETF',asset_type:'etf'}})
]);
const hiddenGrowth = {...growthA,includeInOverview:false};
const split = aggregateComposition([hiddenGrowth,mixedDividends],yieldSplit);
equal(split.growth.positions.map(position=>position.ticker),['MSFT','LOW','ZERO'],'Only strict sub-threshold equities move to Growth, even with no included growth depots');
equal(split.dividends.positions.map(position=>position.ticker),['EDGE','FUND','INCOME'],'Exactly 1.5%, dividend stocks and funds retain their classification');
near(split.growth.totalValue,50000,'Growth uses the original mixed depot weights');
near(split.dividends.totalValue,30000,'Dividend allocation retains each holding’s original EUR value');
near(split.growth.annualNet+split.dividends.annualNet,aggregateComposition([mixedDividends]).dividends.annualNet,'Classification preserves the dividend income attributed to the depot');
equal(aggregateComposition([mixedDividends],{...yieldSplit,combine:true}),aggregateComposition([mixedDividends],{combine:true}),'The combined holdings view is independent of the threshold');
const duplicateMicrosoft = depot('growth-microsoft',false,12000,[row('MSFT','Microsoft',100)]);
near(aggregateComposition([mixedDividends,duplicateMicrosoft],yieldSplit).growth.positions[0].value,42000,'The same ticker merges across growth and dividend depots');
const unknownYield = depot('unknown-yield',true,10000,[row('MSFT','Microsoft',1,.81),row('UNKNOWN','Unknown yield',1,null)]);
const partialSplit = aggregateComposition([unknownYield],yieldSplit);
near(partialSplit.growth.totalValue,5000,'Unverified yield elsewhere cannot hide a verified low-yield holding');
equal(partialSplit.dividends.invalidPortfolios,['unknown-yield'],'Unknown yield remains unverified');
const missingWeight = depot('missing-weight',true,10000,[row('MSFT','Microsoft',1,.81),row('UNKNOWN','Unknown weight',null,4)]);
equal(aggregateComposition([missingWeight],yieldSplit).growth.invalidPortfolios,['missing-weight'],'An incomplete mixed depot cannot report a partial Growth allocation');

const mixedIncome = depot('mixed-income',true,50000,[
  row('A','Alpha',3,null),row('O','Realty Income',1,null),row('NO','Excluded',4,5,{included:false})
],{currentValue:50000,result:{error:'Missing future growth and dividend yield'}});
const excludedFromCombined = depot('excluded',false,90000,[row('X','Excluded depot',1)],{includeInOverview:false});
const combined = aggregateComposition([growthA,mixedIncome,excludedFromCombined],{combine:true}).combined;
near(combined.totalValue,150000,'Combined current value uses included depots even with missing projection assumptions');
equal(combined.companyCount,3,'A holding in both depot types is a single position');
equal(combined.positions.map(position=>position.ticker),['A','B','O'],'Combined chart keeps active holdings in value order');
near(combined.positions[0].value,97500,'A cross-depot holding combines its EUR values');
near(combined.positions[0].allocationPct,65,'Combined allocation uses the total across depot types');
near(combined.positions.reduce((sum,position)=>sum+position.allocationPct,0),100,'Combined segments sum to the full chart');
equal(aggregateComposition([],{combine:true}).combined.companyCount,0,'Combined view supports empty projects');
equal(aggregateComposition([growthA,depot('missing-price',true,100,[row('P','Missing price',null)])],{combine:true}).combined.totalValue,null,'An unpriced holding prevents a misleading partial total');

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
const categorized=clone(entries);
for(const entry of categorized)for(const item of entry.rows)item.stock.cluster={A:'Big Tech',B:'SaaS',C:'Semiconducter','ALV.DE':'Erstversicherer Europa','D05.SI':'Asien & Japan Finanzen',O:'REITs'}[item.id];
const composition=aggregateComposition(categorized),compositionBefore=clone(composition);
const growthSectors=aggregateCompositionSectors(composition.growth);
equal(growthSectors.map(sector=>sector.name),['Semiconducter','Big Tech','SaaS'],'Sector defaults sort by current EUR value');
near(growthSectors.find(sector=>sector.name==='Big Tech').value,135000,'The same company across two depots contributes its merged current value to one sector');
near(growthSectors.find(sector=>sector.name==='Big Tech').allocationPct,33.75,'Sector allocation uses all included current Growth holdings');
equal(growthSectors.find(sector=>sector.name==='Big Tech').companyCount,1,'A repeated company is counted only once after company aggregation');
equal(growthSectors.every(sector=>sector.annualNet===0&&sector.payoutPct===0),true,'Growth sector payouts remain zero');
const preferred=['  Big Tech  ','SaaS','Big Tech','Missing',null],preferredBefore=clone(preferred);
equal(aggregateCompositionSectors(composition.growth,preferred).map(sector=>sector.name),['Big Tech','SaaS','Semiconducter'],'Configured category order precedes remaining categories');
equal(preferred,preferredBefore,'Preferred order input is not mutated');
const dividendSectors=aggregateCompositionSectors(composition.dividends);
near(dividendSectors.reduce((sum,sector)=>sum+sector.value,0),300000,'Dividend-sector values reconcile with current holdings');
near(dividendSectors.reduce((sum,sector)=>sum+sector.annualNet,0),composition.dividends.annualNet,'Net payouts reconcile without applying tax again');
near(dividendSectors.reduce((sum,sector)=>sum+sector.allocationPct,0),100,'Sector allocation shares sum to 100%');
near(dividendSectors.reduce((sum,sector)=>sum+sector.payoutPct,0),100,'Sector net-payout shares sum to 100%');
const insurance=dividendSectors.find(sector=>sector.name==='Erstversicherer Europa');
near(insurance.value,175000,'Dividend company duplicates are combined before sector aggregation');
near(insurance.annualNet,(150000*.06+25000*.05)*net,'Sector net payouts retain the original weighted dividend basis');
near(insurance.payoutPct,insurance.annualNet/composition.dividends.annualNet*100,'Income sector payout allocation is independent of its capital allocation');
equal(insurance.companyCount,1,'Dividend sector company counts deduplicate the same ticker');
equal(composition,compositionBefore,'Sector aggregation does not mutate company composition or stock metadata');

const unclassified=aggregateCompositionSectors(sharesResult);
equal(unclassified.map(sector=>sector.name),['Sonstige'],'Missing stock categories fall back to Sonstige');
near(unclassified[0].value,40000,'Shares-derived EUR values are reused without another currency conversion');
near(unclassified[0].annualNet,(10000*.05+30000*.03)*net,'Shares-derived net payouts are reused without another tax deduction');
equal(unclassified[0].companyCount,2,'Unclassified distinct positions retain company count');
const unicode=clone(composition.growth);
for(const position of unicode.positions)position.stock.cluster=position.ticker==='A'?'　Ｂｉｇ　Ｔｅｃｈ　':position.ticker==='B'?'Big Tech':'   ';
const unicodeSectors=aggregateCompositionSectors(unicode,['Ｂｉｇ　Ｔｅｃｈ']);
equal(unicodeSectors.map(sector=>sector.name),['Big Tech','Sonstige'],'Categories and preferred order use NFKC and trim normalization');
near(unicodeSectors[0].value,175000,'Unicode-equivalent category labels merge');
equal(unicodeSectors[0].companyCount,2,'A sector can contain multiple unique companies');
const sharesCategorized=clone(shares);sharesCategorized.rows[0].stock.cluster='Sector A';sharesCategorized.rows[1].stock.cluster='Sector B';
equal(aggregateCompositionSectors(aggregateComposition([sharesCategorized,{...ignored}]).dividends).map(sector=>sector.name),['Sector B','Sector A'],'Excluded depots cannot add sectors or change shares-mode sector ordering');
equal(aggregateCompositionSectors(empty.growth),[],'Empty composition gives no invented sector slices');
equal(aggregateCompositionSectors(partial.growth),[],'An erroneous group does not show a misleading partial pie');
equal(aggregateCompositionSectors(nonpayer.dividends)[0].payoutPct,0,'Zero income gives finite zero payout allocation');
equal(aggregateCompositionSectors(null),[],'A missing group is handled cleanly');
equal(aggregateCompositionSectors({...composition.growth,totalValue:composition.growth.totalValue+1}),[],'Inconsistent capital totals fail closed');
equal(aggregateCompositionSectors({...composition.dividends,annualNet:composition.dividends.annualNet+1}),[],'Inconsistent payout totals fail closed');
const invalidSectorGroup=clone(composition.growth);invalidSectorGroup.positions[0].value=NaN;
equal(aggregateCompositionSectors(invalidSectorGroup),[],'Invalid current values cannot create NaN sector shares');
equal(typeof browser.window.aggregateCompositionSectors,'function','Sector helper is exported in the browser');
equal(JSON.parse(JSON.stringify(browser.window.aggregateCompositionSectors(composition.dividends))),dividendSectors,'Browser and CommonJS sector results agree');

const policyStocks=[
  ['MSFT','Big Tech'],['NVDA','Semiconducter'],['NET','Cybersecurity'],['NOW','SaaS'],['SAP.DE','Technologie'],
  ['TTE.PA','Integrierte Energie'],['ALV.DE','Erstversicherer Europa'],['AFL','Versicherer USA'],
  ['JPM','Banken USA'],['D05.SI','Asien & Japan Finanzen'],['8630.T','Asien & Japan Finanzen'],
  ['8725.T','Asien & Japan Finanzen'],['8766.T','Asien & Japan Finanzen'],['UNKNOWN','Asien & Japan Finanzen']
];
const policyEntry=depot('value-policy',true,140000,policyStocks.map(([ticker,cluster])=>row(ticker,ticker,1,4,{stock:{ticker,name:ticker,cluster,currency:'USD'}})));
const policyGroup=aggregateComposition([policyEntry]).dividends,policyBefore=clone(policyGroup);
const policyOrder=['Erstversicherer Europa','Asien & Japan Finanzen','Integrierte Energie','Semiconducter','Cybersecurity',null,''];
const policyOrderBefore=clone(policyOrder),valueSectors=aggregateCompositionSectors(policyGroup,policyOrder,{valueSectors:true});
equal(valueSectors.map(sector=>sector.name),['Erstversicherer','Banken','Finanzen','Energie','Technologie'],'Value preferred order is normalized before categories are merged');
near(valueSectors.find(sector=>sector.name==='Technologie').value,50000,'All five technology categories merge in Value sectors');
equal(valueSectors.find(sector=>sector.name==='Technologie').companyCount,5,'Technology merging preserves distinct company counts');
near(valueSectors.find(sector=>sector.name==='Erstversicherer').value,50000,'European, US and three Japanese insurers share the correct sector');
equal(valueSectors.find(sector=>sector.name==='Banken').companyCount,2,'DBS joins banks independently of its Asian category label');
near(valueSectors.find(sector=>sector.name==='Finanzen').value,10000,'An unknown Asian financial company is not guessed to be a bank or insurer');
near(valueSectors.find(sector=>sector.name==='Energie').value,10000,'Integrated energy is labelled Energie');
near(valueSectors.reduce((sum,sector)=>sum+sector.allocationPct,0),100,'Merged Value sector capital percentages sum to 100%');
near(valueSectors.reduce((sum,sector)=>sum+sector.payoutPct,0),100,'Merged Value sector income percentages sum to 100%');
near(valueSectors.reduce((sum,sector)=>sum+sector.annualNet,0),policyGroup.annualNet,'Value sector grouping does not change net dividends');
equal(policyGroup,policyBefore,'Value-sector policy does not change source company categories');
equal(policyOrder,policyOrderBefore,'Value-sector preferred category configuration is not mutated');
const oldPolicy=aggregateCompositionSectors(policyGroup,policyOrder);
equal(oldPolicy.some(sector=>sector.name==='Big Tech'),true,'Default two-argument sectors preserve the original technology labels');
equal(oldPolicy.some(sector=>sector.name==='Integrierte Energie'),true,'Default sectors retain original energy labels');
equal(oldPolicy.some(sector=>sector.name==='Asien & Japan Finanzen'),true,'Default sectors preserve region categories');
const suffixEntry=depot('suffix-policy',true,30000,[row('GER','German insurers',1,4,{stock:{ticker:'GER',name:'German insurers',cluster:'Erstversicherer Deutschland'}}),row('JPBANK','Japanese banks',1,4,{stock:{ticker:'JPBANK',name:'Japanese banks',cluster:'Banken Japan'}}),row('EUENERGY','European energy',1,4,{stock:{ticker:'EUENERGY',name:'European energy',cluster:'Integrierte Energie Europa'}})]);
equal(aggregateCompositionSectors(aggregateComposition([suffixEntry]).dividends,[],{valueSectors:true}).map(sector=>sector.name),['Banken','Energie','Erstversicherer'],'Country and region suffixes are removed from Value sector names');

const policyPosition = ticker => policyGroup.positions.find(position=>position.ticker===ticker);
equal(compositionSectorName(policyPosition('NVDA')),'Semiconducter','A Growth position retains its configured sector');
equal(compositionSectorName(policyPosition('NVDA'),true),'Technologie','A Value position shares the same sector policy as the aggregate');
equal(compositionSectorName(policyPosition('D05.SI'),true),'Banken','An individual DBS position resolves as banking in Value');
equal(compositionSectorName({stock:{cluster:'　Ｂｉｇ　Ｔｅｃｈ　'}}),'Big Tech','A Growth sector name uses the shared normalization');
equal(compositionSectorName(null),'Sonstige','Missing sector data stays explicitly unassigned');
equal(browser.window.compositionSectorName(policyPosition('D05.SI'),true),'Banken','Browser and CommonJS use the same position classification');

const sectorForPosition = position => position.ticker==='B' ? '  ' : '　Ｂａｎｋｅｎ　';
const groupedByCallback=aggregateCompositionSectors(composition.growth,['Sonstige','Banken USA'],{valueSectors:true,sectorForPosition});
equal(groupedByCallback.map(sector=>sector.name),['Sonstige','Banken'],'Callback sector labels are normalized and use the existing configured order');
equal(groupedByCallback.map(sector=>sector.companyCount),[1,2],'Grouping a custom classification counts each security once');
near(groupedByCallback[0].allocationPct,10,'Blank custom labels count toward Sonstige');
near(groupedByCallback[1].allocationPct,90,'Custom sector allocation uses the same full portfolio market value');
near(groupedByCallback.reduce((sum,sector)=>sum+sector.allocationPct,0),100,'Custom sector weights reconcile to 100%');

const countries={A:'USA',B:'Deutschland',C:'USA','ALV.DE':'Deutschland','D05.SI':'Singapur',O:'USA'};
const resolverCalls=[];
const resolveCountry=(stock,position)=>{resolverCalls.push([stock.ticker,position.ticker]);return countries[stock.ticker];};
const growthCountries=aggregateCompositionCountries(composition.growth,resolveCountry);
equal(growthCountries.map(country=>country.name),['USA','Deutschland'],'Countries use independent metadata, not sector names');
near(growthCountries.find(country=>country.name==='USA').value,360000,'US country value combines companies from different sectors');
near(growthCountries.find(country=>country.name==='USA').allocationPct,90,'Country percentages use current group EUR value');
equal(growthCountries.find(country=>country.name==='USA').companyCount,2,'A duplicate ticker across depots is still one company within its country');
equal(resolverCalls.every(([stockTicker,positionTicker])=>stockTicker===positionTicker),true,'Country resolver receives stock first and position second');
const incomeCountries=aggregateCompositionCountries(composition.dividends,stock=>countries[stock.ticker]);
near(incomeCountries.reduce((sum,country)=>sum+country.allocationPct,0),100,'Country capital percentages sum to 100%');
near(incomeCountries.reduce((sum,country)=>sum+country.payoutPct,0),100,'Country income percentages sum to 100%');
near(incomeCountries.find(country=>country.name==='Deutschland').annualNet,insurance.annualNet,'Country net payouts reuse company amounts without additional taxes');
const falseSectorCountry=clone(composition.growth);for(const position of falseSectorCountry.positions)position.stock.cluster='Japan';
equal(aggregateCompositionCountries(falseSectorCountry,stock=>countries[stock.ticker]),growthCountries,'Changing sector labels cannot change company countries');
const overseasEntry=depot('foreign-listings',true,60000,[
 row('TSM','TSMC ADR',1,2,{stock:{ticker:'TSM',name:'TSMC ADR',currency:'USD',exchange:'NYSE',cluster:'Semiconducter'}}),
 row('TM','Toyota ADR',1,3,{stock:{ticker:'TM',name:'Toyota ADR',currency:'USD',exchange:'NYSE',cluster:'Automobil'}}),
 row('DBSDY','DBS ADR',1,4,{stock:{ticker:'DBSDY',name:'DBS ADR',currency:'USD',exchange:'OTC',cluster:'Banken USA'}})
]);
const corporateCountries={TSM:'Taiwan',TM:'Japan',DBSDY:'Singapur'},overseasGroup=aggregateComposition([overseasEntry]).dividends;
equal(aggregateCompositionCountries(overseasGroup,stock=>corporateCountries[stock.ticker]).map(country=>country.name),['Japan','Singapur','Taiwan'],'US listing, USD trading and a regional category do not override corporate-country metadata');
const countryShares=aggregateCompositionCountries(sharesResult,stock=>stock.ticker==='A'?'USA':'Schweiz');
near(countryShares.find(country=>country.name==='Schweiz').value,30000,'Country breakdown reuses already-converted Shares EUR values');
near(countryShares.find(country=>country.name==='Schweiz').annualNet,30000*.03*net,'Shares country payouts have no second FX conversion or tax');
equal(aggregateCompositionCountries(aggregateComposition([...categorized,ignored]).growth,stock=>countries[stock.ticker]),growthCountries,'Excluded depots cannot affect country composition');
equal(aggregateCompositionCountries(empty.dividends,resolveCountry),[],'Empty country groups have no invented slices');
equal(aggregateCompositionCountries(partial.growth,resolveCountry),[],'Erroneous country groups have no partial pie');
equal(aggregateCompositionCountries(composition.growth,()=>null).map(country=>country.name),['Nicht zugeordnet'],'Unknown company country is explicit');
equal(aggregateCompositionCountries(composition.growth,()=>{throw new Error('No metadata');}).map(country=>country.name),['Nicht zugeordnet'],'Missing country metadata cannot crash the Overview');
equal(aggregateCompositionCountries(composition.growth,()=> '　Ｄｅｕｔｓｃｈｌａｎｄ　').map(country=>country.name),['Deutschland'],'Country labels use NFKC and trim normalization');
const stocklessGroup=aggregateComposition([depot('stockless',false,1000,[{id:'MSFT',included:true,weight:100,dividendYieldPct:0}])]).growth;
equal(aggregateCompositionCountries(stocklessGroup,stock=>stock.ticker==='MSFT'?'USA':null).map(country=>country.name),['USA'],'Ticker-only positions receive a stock fallback for metadata lookup');
equal(composition,compositionBefore,'Independent country aggregation leaves company and sector inputs unchanged');
equal(typeof browser.window.aggregateCompositionCountries,'function','Country helper is exported in the browser');
equal(JSON.parse(JSON.stringify(browser.window.aggregateCompositionCountries(composition.dividends,stock=>countries[stock.ticker]))),incomeCountries,'Browser and CommonJS country outputs agree');
equal(JSON.parse(JSON.stringify(browser.window.aggregateCompositionSectors(policyGroup,policyOrder,{valueSectors:true}))),valueSectors,'Browser and CommonJS normalized Value sectors agree');
const outlookHTML=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const modelStart=outlookHTML.indexOf('const FutureModel =');
const modelEnd=outlookHTML.indexOf('const PortfolioInput =',modelStart);
const model=vm.runInNewContext(outlookHTML.slice(modelStart,modelEnd)+'\nFutureModel');
const growthInput={positions:[{id:'A',weight:60,totalReturnPct:17,dividendYieldPct:0},
  {id:'B',weight:40,totalReturnPct:3,dividendYieldPct:0}],initial:100000,monthly:200,years:30,reinvest:false};
const incomeInput={positions:[{id:'A',weight:50,priceReturnPct:2,dividendYieldPct:4,dividendGrowthPct:6},
  {id:'O',weight:50,priceReturnPct:6,dividendYieldPct:5,dividendGrowthPct:1}],initial:50000,monthly:80,years:30,
  dividendTaxRate:model.DIVIDEND_TAX_RATE};
const growthTrack=model.project({...growthInput,captureHoldings:true});
const incomeTrack=model.projectPriceAndDividends({...incomeInput,reinvest:true,captureHoldings:true});
const payoutTrack=model.projectPriceAndDividends({...incomeInput,reinvest:false,captureHoldings:true});
const retirementTrack=model.projectRetirement({positions:[],years:30,manualReturnPct:0,captureHoldings:true});
equal(growthTrack.annualHoldings.length,31,'Capture one holdings snapshot for Today and each year through 30Y');
equal(model.project({...growthInput,years:1}).annualHoldings,undefined,'Ordinary upper-chart runs remain lightweight');
equal(growthTrack.annualHoldings[0].portfolio,growthInput.initial,'Today starts at the same depot value');
for (const year of [1,5,30]) {
  const growAt=growthTrack.annualHoldings[year];
  const incomeAt=incomeTrack.annualHoldings[year];
  const payoutAt=payoutTrack.annualHoldings[year];
  const retirementAt=retirementTrack.annualHoldings[year];
  near(growAt.portfolio,model.project({...growthInput,years:year}).final.portfolio,'Timeline growth and regular projection agree at '+year);
  near(incomeAt.portfolio,model.projectPriceAndDividends({...incomeInput,reinvest:true,years:year}).final.portfolio,'Reinvestment is part of each timeline value');
  near(payoutAt.portfolio,payoutTrack.series[year*12].wealth-payoutTrack.series[year*12].cash,'Paid-out dividends stay out of invested holdings');
  near(retirementAt.portfolio,2340*year,'Retirement snapshots include contributions and annual allowance');
  const projected=aggregateProjectedComposition([
    {entry:growthA,projection:growthTrack},
    {entry:depot('income-scenario',true,50000,[row('A','Alpha',50,4),row('O','Realty Income',50,5)]),projection:incomeTrack},
    {entry:depot('retirement-scenario',false,0,[]),projection:retirementTrack}
  ],year);
  near(projected.totalValue,growAt.portfolio+incomeAt.portfolio+retirementAt.portfolio,'Overview holdings reconcile to included depots');
  const alpha=projected.positions.find(position=>position.ticker==='A');
  near(alpha.value,growAt.positions[0].value+incomeAt.positions[0].value,'Duplicate tickers merge using their scenario values');
  near(projected.positions.reduce((sum,position)=>sum+position.allocationPct,0),100,'Projected segment weights add to 100%');
  near(projected.positions.find(position=>position.ticker==='SPARPLAN').value,retirementAt.portfolio,'An unfunded retirement plan shows projected savings without inventing a security');
}
equal(Boolean(aggregateProjectedComposition([{entry:growthA,projection:undefined}],5).error),true,'Missing forecasts do not produce partial portfolio values');
console.log(`PASS ${checks} composition checks: current EUR allocations, ticker merging, net payouts, type/exclusion, shares, sectors/countries, empty/error states and source immutability.`);
