const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const shopping = require('../client/shopping-recommendations.js');
const ResearchCopy = require('../client/research-copy.js');

// Exercise the actual browser recommendation code against a fixed market-data
// snapshot. No network access, browser state or saved private portfolios.
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function declaration(name) {
  const marker = '    function ' + name + '(';
  const start = html.indexOf(marker);
  assert.ok(start >= 0, 'application declaration exists: ' + name);
  const rest = html.slice(start + marker.length);
  const boundary = /\n    (?:(?:async )?function |(?:const|let) [A-Za-z_$])/.exec(rest);
  assert.ok(boundary, 'application declaration boundary exists: ' + name);
  return html.slice(start, start + marker.length + boundary.index);
}
function constant(name) {
  const match = html.match(new RegExp('^    const ' + name + ' = [^\\n]+', 'm'));
  assert.ok(match, 'application constant exists: ' + name);
  return match[0];
}

const now = Date.parse('2026-11-26T10:00:00Z');
const start = '2026-11-26T06:31:00Z';
const end = '2026-11-26T06:32:00Z';
const retrieved = '2026-11-26T06:31:30Z';
const quote = '2026-11-25T21:00:00Z';
const batch = () => ({ version: 1, id: start, started_at: start, completed_at: end, status: 'live' });
function marketData() {
  return { schema_version: 1, data_mode: 'live', updated_at: end, refresh_batch: batch() };
}
function stock(overrides = {}) {
  const fields = ['current_pe', 'forward_pe', 'price', 'currency', 'sma200', 'rsi14'];
  return {
    ticker: 'MSFT', name: 'Microsoft', current_pe: 22, forward_pe: 20,
    price: 80, currency: 'USD', sma200: 90, rsi14: 40, as_of: quote,
    technicals_as_of: quote, tranche_key: 'buy',
    field_sources: Object.fromEntries(fields.map(key => [key, 'live'])),
    field_updated_at: Object.fromEntries(fields.map(key => [key, retrieved])),
    refresh: { version: 1, batch_id: start, status: 'live', missing_fields: [] },
    ...overrides
  };
}
function screenedStock({ pass = true, ticker = 'GS' } = {}) {
  const tsm = ticker === 'TSM';
  const candidate = stock({ ticker, hist_pe: 20, current_pe: pass ? 16 : tsm ? 26 : 19, forward_pe: 18, tranche_key: pass ? 'watch' : 'buy' });
  candidate.buy_indicator = {
    version: 1, status: pass ? 'eligible' : 'watch', currency: 'USD',
    as_of: quote, evaluated_at: retrieved,
    conditions: [
      { key: 'current_pe', actual: candidate.current_pe, threshold: tsm ? 25 : 17, passed: pass },
      { key: 'forward_pe', actual: 18, threshold: 20, passed: true },
      { key: 'sma200', actual: 80, threshold: 90, passed: true },
      { key: 'rsi14', actual: 40, threshold: tsm ? 45 : 50, passed: true }
    ]
  };
  return candidate;
}

let checks = 0;
function eq(actual, expected, message) { assert.deepEqual(actual, expected, message); checks++; }
function result(candidate, setup = {}) {
  const input = structuredClone(candidate), data=setup.data || marketData();
  const before = JSON.stringify(input);
  const value = shopping.evaluate(input,{
    now,batch:data.refresh_batch,dataMode:data.data_mode,
    dividends:setup.portfolio==='value',individualOnly:setup.policy==='individual_only',
    refreshFailed:!!setup.refreshFailed,suggestion:ResearchCopy.trigger(input)
  });
  eq(JSON.stringify(input), before, 'screening does not mutate the supplied stock');
  return value;
}
function expectKey(candidate, key, message, setup) {
  const value = result(candidate, setup);
  eq(value.key, key, message);
  return value;
}
function unavailable(candidate, message, setup) {
  const value = expectKey(candidate, 'unavailable', message, setup);
  eq(value.color, 'orange', message + ': no positive color');
}

const buy = expectKey(stock(), 'buy', 'fresh existing buy tranche is restored');
eq(buy.label, 'Buy');
eq(buy.color, 'emerald');
eq(buy.basis, 'Forward P/E rule', 'generic and personal rules stay distinct');
const formerDip = expectKey(stock({ forward_pe: 27, tranche_key: 'dip' }), 'watch', 'older dip recommendations now display Hold');
eq(formerDip.label, 'Hold');
eq(formerDip.color, 'amber');
const watch = expectKey(stock({ forward_pe: 35, tranche_key: 'watch' }), 'watch', 'fresh watch tranche is restored');
eq(watch.label, 'Hold');
eq(watch.color, 'amber');
// Compatibility: older feeds without a derived tranche still use the existing
// Tech/Value policy rather than losing a valid classification.
for (const [portfolio, multiple, expected] of [
  ['tech', 23, 'buy'], ['tech', 24, 'watch'], ['tech', 29, 'watch'], ['tech', 29.1, 'watch'],
  ['value', 11.3, 'buy'], ['value', 11.31, 'watch'], ['value', 13, 'watch'], ['value', 13.01, 'watch']
]) {
  const candidate = stock({ forward_pe: multiple }); delete candidate.tranche_key;
  expectKey(candidate, expected, portfolio + ' existing policy boundary ' + multiple, { portfolio });
}
const partialData = marketData(); partialData.data_mode = 'partial'; partialData.refresh_batch.status = 'partial';
expectKey(stock(), 'buy', 'a complete stock can be evaluated when another provider is partial', { data: partialData });

for (const [name, mutate, setup] of [
  ['failed reload', () => {}, { refreshFailed: true }],
  ['missing stock batch', candidate => { delete candidate.refresh; }],
  ['different stock batch', candidate => { candidate.refresh.batch_id = 'older-batch'; }],
  ['partial stock', candidate => { candidate.refresh.status = 'partial'; }],
  ['missing required field', candidate => { candidate.refresh.missing_fields = ['rsi14']; }],
  ['missing completion evidence', candidate => { delete candidate.refresh.missing_fields; }],
  ['old quote', candidate => { candidate.as_of = '2026-11-20T21:00:00Z'; }],
  ['future quote', candidate => { candidate.as_of = '2026-11-27T21:00:00Z'; }],
  ['timezone-less quote', candidate => { candidate.as_of = '2026-11-25T21:00:00'; }],
  ['blank currency', candidate => { candidate.currency = ''; }],
  ['zero price', candidate => { candidate.price = 0; }],
  ['loss-making P/E', candidate => { candidate.current_pe = -12; }],
  ['missing current P/E', candidate => { candidate.current_pe = null; }],
  ['missing forward P/E', candidate => { candidate.forward_pe = null; }],
  ['zero forward P/E', candidate => { candidate.forward_pe = 0; }],
  ['nonfinite forward P/E', candidate => { candidate.forward_pe = Infinity; }],
  ['unavailable tranche', candidate => { candidate.tranche_key = 'unavailable'; }]
]) {
  const candidate = stock(); mutate(candidate); unavailable(candidate, name + ' never creates a buy recommendation', setup);
}
for (const mode of ['initial', 'stale']) {
  const data = marketData(); data.data_mode = mode;
  unavailable(stock(), 'feed mode ' + mode + ' blocks positive recommendations', { data });
}
const oldData = marketData();
oldData.refresh_batch = { version: 1, id: '2026-11-25T06:31:00Z', started_at: '2026-11-25T06:31:00Z', completed_at: '2026-11-25T06:32:00Z', status: 'live' };
unavailable(stock(), 'prior daily batch is not current even if the feed calls it live', { data: oldData });
const afterWeekend = Date.parse('2026-11-30T08:00:00Z');
const friday = {...marketData(), portfolios:[{id:'tech',stocks:[stock()]}]};
eq(shopping.display(stock(),friday,{},afterWeekend).key, 'buy', 'a confirmed snapshot can be displayed on a later day');
eq(shopping.display(stock(),friday,{},afterWeekend).asOf, end, 'the display carries the actual confirmation timestamp');
const retained = shopping.updateStoredRatings(friday,{},now);
eq(retained.MSFT.key, 'buy', 'a validated batch establishes the carry-forward record');
const incomplete = stock({tranche_key:'unavailable',refresh:{...stock().refresh,status:'partial',missing_fields:['forward_pe']}});
const partial = {...marketData(),data_mode:'partial',shopping_ratings:retained,portfolios:[{id:'tech',stocks:[incomplete]}]};
eq(shopping.display(incomplete,partial,{},afterWeekend).key, 'buy', 'a partial snapshot retains the previously confirmed result');
eq(shopping.updateStoredRatings(partial,retained,afterWeekend),retained,'an incomplete refresh leaves the previous decision intact');
eq(shopping.display({...incomplete,currency:'EUR'},partial,{},afterWeekend).key, 'unavailable','a different currency cannot inherit a decision');
eq(shopping.display({...incomplete,isin:'US5949181045'},partial,{},afterWeekend).key, 'unavailable','a changed listing identifier cannot inherit a decision');
eq(shopping.display({...incomplete,field_metadata:{hist_pe:{share_basis:'new split basis'}}},partial,{},afterWeekend).key, 'unavailable','a changed share basis cannot inherit a decision');
eq(shopping.display(incomplete,{...partial,shopping_ratings:{MSFT:{...retained.MSFT,asOf:'2026-12-01T10:00:00Z'}}},{},afterWeekend).key, 'unavailable','a future record cannot be displayed');
eq(shopping.display(incomplete,{...partial,shopping_ratings:{}},{},afterWeekend).key, 'unavailable','no decision is invented for unverified data');
const alphabet=stock({ticker:'GOOGL'});
const alphabetRecords=shopping.updateStoredRatings({...friday,portfolios:[{id:'tech',stocks:[alphabet]}]}, {}, now);
const enriched={...alphabet,isin:'US02079K3059',wkn:'A14Y6F',refresh:incomplete.refresh};
eq(shopping.display(enriched,{...partial,shopping_ratings:alphabetRecords},{},afterWeekend).key,
  'buy','publisher and browser agree on the verified US listing identity');
eq(shopping.display({...enriched,isin:'US02079K1079'},{...partial,shopping_ratings:alphabetRecords},{},afterWeekend).key,
  'unavailable','an explicit different Alphabet share class cannot inherit an older decision');
const tokio=stock({ticker:'8766.T',currency:'JPY'});
unavailable(tokio,'Tokio Marine requires the same issuer reports during archival evaluation');
const report={provider:'Tokio Marine IR',source_url:'https://www.tokiomarinehd.com/ir/report.pdf'};
expectKey({...tokio,field_metadata:{current_pe:report,forward_pe:report}},'buy','verified Tokio Marine reports can still produce a rating');
const nextStart='2026-11-30T06:31:00Z', nextEnd='2026-11-30T06:32:00Z';
const hold = stock({tranche_key:'watch',as_of:'2026-11-27T21:00:00Z',
  refresh:{...stock().refresh,batch_id:nextStart},
  field_updated_at:Object.fromEntries(Object.keys(stock().field_sources).map(field=>[field,nextStart]))});
const monday = {...marketData(),refresh_batch:{...batch(),id:nextStart,started_at:nextStart,completed_at:nextEnd},
  portfolios:[{id:'tech',stocks:[hold]}],shopping_ratings:retained};
eq(shopping.display(hold,monday,{},afterWeekend).key,'watch','a newly validated Hold replaces the archived Buy');
eq(shopping.updateStoredRatings(monday,retained,afterWeekend).MSFT.asOf,nextEnd,'only a newly validated decision advances the saved timestamp');
for (const field of ['current_pe', 'forward_pe', 'price', 'currency']) {
  const missingSource = stock(); missingSource.source_status = 'live'; delete missingSource.field_sources[field];
  unavailable(missingSource, field + ' needs explicit live provenance, not an overall-status fallback');
  for (const provenance of ['previous', 'initial', 'unavailable']) {
    const candidate = stock(); candidate.field_sources[field] = provenance;
    unavailable(candidate, field + ' from ' + provenance + ' cannot create a positive badge');
  }
  for (const stamp of [null, 'bad-date', '2026-11-25T06:31:30Z', '2026-11-26T06:33:00Z', '2026-11-26T06:31:30']) {
    const candidate = stock(); candidate.field_updated_at[field] = stamp;
    unavailable(candidate, field + ' requires a timestamp from this completed batch: ' + stamp);
  }
}

for (const candidate of [stock({ ticker:'UNLISTED',tranche_key:'individual' }), stock({ ticker:'UNLISTED',tranche_policy:'individual_only' })]) {
  const value = expectKey(candidate, 'individual', 'individually researched rules do not inherit generic portfolio cutoffs');
  eq(value.color, 'slate');
}
eq(expectKey(stock(), 'individual', 'individual-only portfolio remains neutral', { policy: 'individual_only' }).color, 'slate');
const etf = stock({ asset_type: 'etf', ticker: 'JEPQ', shopping_etf_valuation: {
  ticker:'JEPQ', currency:'USD', metric:'distribution_yield', retrieved_at:retrieved,
  current:{as_of:'2026-11-25',value:10}, observations:[
    {as_of:'2025-12-31',value:8},{as_of:'2026-03-31',value:10},{as_of:'2026-06-30',value:9}] } });
expectKey(etf, 'buy', 'distribution yield above the own historical median qualifies');
expectKey({...etf,shopping_etf_valuation:{...etf.shopping_etf_valuation,current:{as_of:'2026-11-25',value:9}}}, 'watch', 'on the median is neutral');
expectKey({...etf,shopping_etf_valuation:null}, 'unavailable','missing history cannot trigger an ETF purchase');
expectKey({...etf,currency:'EUR'}, 'unavailable', 'mismatched quote currency is unavailable');
expectKey(etf, 'unavailable','a failed refresh blocks ETF advice',{refreshFailed:true});
const fund = stock({asset_type:'etf',ticker:'QDVE.DE',isin:'IE00B3WJKG14',current_pe:22,
  shopping_etf_valuation:{ticker:'QDVE.DE',isin:'IE00B3WJKG14',metric:'fund_pe',retrieved_at:retrieved,
    current:{as_of:'2026-11-25',value:22},observations:[
      {as_of:'2026-10-30',value:24},{as_of:'2026-11-06',value:26},{as_of:'2026-11-13',value:25}]}});
expectKey(fund,'buy','issuer holdings P/E below its historical median qualifies');
expectKey({...fund,isin:'OTHER'},'unavailable','different share class cannot inherit an ETF signal');
const insurer=stock({ticker:'NN.AS',isin:'NL0010773842',price:40,currency:'EUR',hist_pe:10,
  field_metadata:{hist_pe:{currency:'EUR',comparable_to_current:true}},
  tranche_policy:'individual_only',shopping_company_rule:{metric:'pe',isin:'NL0010773842',currency:'EUR',
    period_end:'2026-06-30',expires:'2027-03-01',per_share:6,solvency:224,minimum_solvency:200}});
expectKey(insurer,'buy','the individual valuation and solvency conditions are both met');
expectKey({...insurer,price:70},'watch','a valuation above the company threshold cannot trigger buying');
expectKey({...insurer,shopping_company_rule:{...insurer.shopping_company_rule,expires:'2026-11-26'}},
  'unavailable','expired issuer disclosure cannot create a purchase signal');

const adidas=stock({ticker:'ADS.DE',isin:'DE000A1EWWW0',currency:'EUR',forward_pe:20,rsi14:45,tranche_key:'individual'});
expectKey(adidas,'buy','existing forward P/E and RSI thresholds apply on the matching listing');
expectKey({...adidas,rsi14:45.1},'watch','RSI can independently block an Adidas Buy');
unavailable({...adidas,isin:'OTHER'},'a mismatched share basis cannot use the listed indicator');
unavailable({...adidas,field_sources:{...adidas.field_sources,rsi14:'previous'}},'stale named RSI cannot qualify as Buy');
const partialAdidas={...adidas,refresh:{...adidas.refresh,status:'partial',missing_fields:['div_yield']}};
expectKey(partialAdidas,'buy','an unrelated missing dividend field does not disable a verified RSI screen');
const sap=stock({ticker:'SAP.DE',isin:'DE0007164600',currency:'EUR',forward_pe:25,price:80,sma200:80,tranche_key:'individual'});
expectKey(sap,'buy','the existing SAP rule compares price to the same-basis 200-day SMA');
expectKey({...sap,sma200:79},'watch','a price above the SMA does not pass');
const cocaCola=stock({ticker:'KO',isin:'US1912161007',forward_pe:22,div_yield:3,tranche_key:'individual'});
cocaCola.field_sources.div_yield='live';cocaCola.field_updated_at.div_yield=retrieved;
expectKey(cocaCola,'buy','the classic dividend rule uses its recorded thresholds');
expectKey({...cocaCola,div_yield:2.9},'watch','unmet yield threshold is a verified Hold');
const savedAdidas=shopping.updateStoredRatings({...marketData(),portfolios:[{id:'classic',stocks:[adidas]}]}, {}, now);
const priorAdidas=shopping.display({...adidas,rsi14:null},{...marketData(),shopping_ratings:savedAdidas},{individualOnly:true},afterWeekend);
eq([priorAdidas.key,priorAdidas.asOf,priorAdidas.retained],['buy',end,true],'the specific screen retains the previous verified decision and timestamp');

const apple=stock({ticker:'AAPL',isin:'US0378331005',forward_pe:26,rsi14:45,tranche_key:'watch'});
const classicApple={...apple,tranche_key:'individual'};
expectKey(apple,'watch','the primary Apple listing keeps its assigned rating');
expectKey(classicApple,'buy','classic Apple uses its own forward P/E and RSI thresholds');
expectKey({...classicApple,rsi14:45.1},'watch','classic Apple requires both conditions');
const classicMicrosoft=stock({isin:'US5949181045',forward_pe:24,sma200:70,tranche_key:'individual'});
expectKey(classicMicrosoft,'buy','classic Microsoft accepts its P/E threshold independently');
expectKey({...classicMicrosoft,forward_pe:25,sma200:80},'buy','classic Microsoft accepts price at its 200-day SMA independently');
expectKey({...classicMicrosoft,forward_pe:25},'watch','classic Microsoft holds unless either condition passes');
for (const [ticker,isin,forwardMax,minimumYield] of [
  ['MUV2.DE','DE0008430026',11,4.5], ['ALV.DE','DE0008404005',11.5,5.5]
]) {
  const insurer=stock({ticker,isin,currency:'EUR',forward_pe:forwardMax,div_yield:minimumYield-.1,tranche_key:'individual'});
  insurer.field_sources.div_yield='live';
  insurer.field_updated_at.div_yield=retrieved;
  expectKey(insurer,'buy',ticker+' classic accepts its P/E threshold independently');
  expectKey({...insurer,forward_pe:forwardMax+.1,div_yield:minimumYield},'buy',ticker+' classic accepts its yield threshold independently');
  expectKey({...insurer,forward_pe:forwardMax+.1},'watch',ticker+' classic holds unless either condition passes');
  expectKey({...insurer,tranche_key:'watch'},'watch',ticker+' primary listing keeps its assigned rating',{portfolio:'value'});
}
const duplicateApple={...marketData(),portfolios:[
  {id:'tech',stocks:[apple]}, {id:'classic',tranche_policy:'individual_only',stocks:[classicApple]}
]};
const duplicateRatings=shopping.updateStoredRatings(duplicateApple,{},now);
eq(Object.keys(duplicateRatings),['AAPL','classic:AAPL'],'both intentional uses of a ticker are stored');
const partialApple={...duplicateApple,refresh_batch:null,shopping_ratings:duplicateRatings};
const primaryRating=shopping.display(apple,partialApple,{},afterWeekend);
const classicRating=shopping.display(classicApple,partialApple,{individualOnly:true},afterWeekend);
eq([primaryRating.key,classicRating.key,classicRating.asOf],['watch','buy',end],'partial refresh retains each screen independently');
eq(shopping.updateStoredRatings(partialApple,duplicateRatings,afterWeekend),duplicateRatings,
  'recording a partial batch preserves both decisions');
eq(shopping.display(classicApple,{...partialApple,shopping_ratings:{AAPL:duplicateRatings.AAPL}},
  {individualOnly:true},afterWeekend).pending,true,'the other screen cannot supply a missing classic decision');

const rio=stock({ticker:'RIO',isin:'US7672041008',price:70,forward_pe:9,tranche_key:'individual',
  share_basis:'1 listed ADS per ordinary share',
  field_metadata:{forward_pe:{quote_currency:'USD',financial_currency:'USD',forward_eps_vendor:70/9,share_basis:'1 listed ADS per ordinary share'}},
  issuer_snapshot:{status:'matched_latest_provider_quarter',as_of:'2026-06-30'},
  shopping_company_rule:{metric:'forward_pe_regular_yield',isin:'US7672041008',currency:'USD',period_end:'2026-06-30',
    expires:'2027-03-01',maximum_multiple:10,minimum_yield:6,regular_distribution:4.65,forward_basis_verified:true}});
expectKey(rio,'buy','Rio uses its verified USD ADS valuation and regular yield');
expectKey({...rio,price:80},'watch','a regular yield below the existing minimum blocks Buy');
unavailable({...rio,shopping_company_rule:{...rio.shopping_company_rule,forward_basis_verified:false}},
  'an unverified analyst listing basis cannot qualify for Buy');
unavailable({...rio,field_metadata:{forward_pe:{...rio.field_metadata.forward_pe,financial_currency:'GBP'}}},
  'an FX mismatch in new forward EPS cannot qualify for Buy');
unavailable({...rio,issuer_snapshot:{status:'review_required',as_of:'2026-09-30'}},'a superseding filing must be verified before producing a fresh rating');
expectKey({...rio,price:80,forward_pe:null},'watch','verified yield alone can rule out Buy even when forward P/E is unavailable');
unavailable({...rio,price:80,field_sources:{...rio.field_sources,price:'previous'}},'Hold from a failed yield test still requires a verified price');

const realty=stock({ticker:'O',isin:'US7561091049',price:57,tranche_key:'individual',
  issuer_snapshot:{status:'matched_latest_provider_quarter',as_of:'2026-09-30'},
  shopping_company_rule:{metric:'forward_affo',isin:'US7561091049',currency:'USD',period_end:'2026-09-30',
    expires:'2027-03-01',per_share:4.455,maximum_multiple:13,payout_ratio:72.7,maximum_payout:80}});
expectKey(realty,'buy','issuer AFFO guidance and payout support an independent REIT assessment');
expectKey({...realty,price:60},'watch','a price above the AFFO cap is a verified Hold');
unavailable({...realty,shopping_company_rule:{...realty.shopping_company_rule,payout_ratio:null}},'GAAP P/E cannot substitute for missing AFFO coverage');

const bnp=stock({ticker:'BNP.PA',currency:'EUR',isin:'FR0000131104',current_pe:7,hist_pe:7,tranche_key:'individual',
  field_metadata:{hist_pe:{currency:'EUR',share_basis:'Paris ordinary share',verified_at:'2026-11-25',comparable_to_current:true}},
  shopping_company_rule:{metric:'historical_pe_safety',isin:'FR0000131104',currency:'EUR',period_end:'2026-09-30',expires:'2027-02-13',
    source_url:'https://invest.bnpparibas/en/document/3q26-pr',check:{label:'CET1 ratio',minimum:12.5,value:13,unit:'%'}}});
expectKey(bnp,'buy','where the existing comparison is inclusive, an equal P/E with a qualifying issuer check passes');
expectKey({...bnp,current_pe:7.1},'watch','a valuation above its verified same-listing median is Hold');
const missingSafety={...bnp.shopping_company_rule,check:{...bnp.shopping_company_rule.check,value:null}};
unavailable({...bnp,shopping_company_rule:missingSafety},'an otherwise qualifying P/E cannot substitute for a missing issuer check');
expectKey({...bnp,current_pe:7.1,shopping_company_rule:missingSafety},'watch','valid P/E failure can confirm Hold on its own');
unavailable({...bnp,field_metadata:{hist_pe:{...bnp.field_metadata.hist_pe,currency:'USD'}}},'a noncomparable median cannot be used');
const bnpRatings=shopping.updateStoredRatings({...marketData(),security_universe:{stocks:[bnp]}}, {}, now);
const partialBnp={...bnp,shopping_company_rule:missingSafety};
const priorBnp=shopping.display(partialBnp,{...marketData(),shopping_ratings:bnpRatings},{},afterWeekend);
eq([priorBnp.key,priorBnp.asOf,priorBnp.retained],['buy',end,true],'a missing current safety measurement can retain a previous confirmed rating');

const lgen=stock({ticker:'LGI.F',currency:'EUR',isin:'GB0005603997',current_pe:12,tranche_key:'individual',
  field_metadata:{current_pe:{fact_type:'core_operating_basic_eps_ttm'}},
  shopping_company_rule:{metric:'lgen_core_pe',isin:'GB0005603997',currency:'EUR',period_end:'2026-09-30',
    expires:'2027-03-08',maximum_multiple:12,solvency:213,minimum_solvency:190,core_eps_gbp:.22118,
    regular_distribution_gbp:.2191,minimum_coverage:1,dividend_ex_dates:['2026-04-23','2026-08-20']}});
expectKey(lgen,'buy','fresh core P/E at the cap and covered cash yield with issuer solvency can qualify');
expectKey({...lgen,current_pe:14.069055},'watch','a premium over the proposed core P/E cap is Hold');
expectKey({...lgen,shopping_company_rule:{...lgen.shopping_company_rule,regular_distribution_gbp:.23}},
  'watch','core earnings must cover the amount of the regular distributions');
unavailable({...lgen,field_metadata:{current_pe:{fact_type:'ifrs_eps'}}},'generic IFRS P/E cannot stand in for core operating P/E');
unavailable({...lgen,field_sources:{...lgen.field_sources,current_pe:'previous'}},'retained issuer ratios cannot produce a current Buy');

const redditPeriod = '2026-09-30';
const redditFiling = 'https://www.sec.gov/Archives/edgar/data/1713445/000171344526000116/rddt-20260930.htm';
const redditRelease = 'https://www.sec.gov/Archives/edgar/data/1713445/000171344526000114/earningspressreleaseq326.htm';
const shareBasis = 'NYSE RDDT · Class A common stock · USD';
const reddit = stock({
  ticker:'RDDT', isin:'US75734B1008', sec_cik:1713445, share_basis:shareBasis, tranche_policy:'individual_only',
  price:107.67, ps_ratio:6.731513,
  shopping_company_rule:{metric:'sales_growth_cash_flow',isin:'US75734B1008',currency:'USD',period_end:redditPeriod,
    expires:'2027-02-12',maximum_multiple:8,minimum_dauq_growth:10,minimum_fcf_margin:25,source_url:redditRelease},
  reported_fundamentals:{period:redditPeriod,filed_at:'2026-10-30',currency:'USD',share_basis:shareBasis,
    accounting_basis:'US-GAAP',ttm_revenue:3088880000,shares_outstanding:193116334,source_url:redditFiling,
    latest_operating_metrics:{period:redditPeriod,currency:'USD',global_dauq_yoy_pct:12,revenue:894957000,
      free_cash_flow:362568000,source_url:redditRelease}},
  field_metadata:{ps_ratio:{currency:'USD',share_basis:shareBasis,accounting_basis:'US-GAAP',as_of:redditPeriod,source_url:redditFiling}},
});
reddit.field_sources.ps_ratio = 'live';
reddit.field_updated_at.ps_ratio = retrieved;
expectKey(reddit,'buy','fresh verified P/S and quarterly operating metrics support the Reddit proposal',{policy:'individual_only'});
const expensiveReddit = {...reddit,price:200,ps_ratio:200 * 193116334 / 3088880000};
expectKey(expensiveReddit,'watch','a valuation above the company-specific P/S limit is Hold');
const slowerReddit = structuredClone(reddit);
slowerReddit.reported_fundamentals.latest_operating_metrics.global_dauq_yoy_pct = 9;
expectKey(slowerReddit,'watch','slower reported user growth is Hold');
const lowerCashFlow = structuredClone(reddit);
lowerCashFlow.reported_fundamentals.latest_operating_metrics.free_cash_flow = -1;
expectKey(lowerCashFlow,'watch','insufficient free cash flow is Hold');
for (const [description, mutate] of [
  ['different share identity', stock => { stock.isin = 'OTHER'; }],
  ['changed share basis', stock => { stock.field_metadata.ps_ratio.share_basis = 'ADS'; }],
  ['different statement currency', stock => { stock.reported_fundamentals.latest_operating_metrics.currency = 'EUR'; }],
  ['mismatched periods', stock => { stock.reported_fundamentals.latest_operating_metrics.period = '2026-06-30'; }],
  ['expired quarter', stock => { stock.shopping_company_rule.expires = '2026-11-25'; }],
  ['absent cash flow', stock => { stock.reported_fundamentals.latest_operating_metrics.free_cash_flow = null; }],
  ['unverified filing URL', stock => { stock.reported_fundamentals.latest_operating_metrics.source_url = 'https://example.com'; }],
  ['stale price-to-sales', stock => { stock.field_sources.ps_ratio = 'previous'; }],
  ['ratio disagrees with disclosed denominator', stock => { stock.price = 200; }],
]) {
  const candidate = structuredClone(reddit);
  mutate(candidate);
  unavailable(candidate,'Reddit requires consistent data: '+description);
}
const redditMarket = {...marketData(),security_universe:{stocks:[reddit]}};
eq(shopping.updateStoredRatings(redditMarket,{},now),{},'Reddit current personal screen is not carried forward');
eq(shopping.display(reddit,redditMarket,{refreshFailed:true},now).pending,true,'a failed refresh never presents a current Reddit Buy');

const noHistory={...etf,shopping_etf_valuation:null};
const pending=shopping.display(noHistory,marketData(),{},now);
eq([pending.key,pending.label,pending.color,pending.pending,pending.asOf],['unavailable','Hold','slate',true,undefined],
  'a visible neutral Hold is distinguished from a verified recommendation');
eq(shopping.updateStoredRatings({...marketData(),portfolios:[{id:'tech',stocks:[noHistory]}]}, {}, now),{},
  'the neutral display is never persisted as a confirmed rating');
// A freshly evidenced GAAP loss makes corporate P/E economically inapplicable;
// it is not a missing data point and must never inherit a forward-only buy.
const noMeaningfulPE = stock({ ticker: 'OTHER', current_pe: null, tranche_key: 'buy' });
noMeaningfulPE.field_sources.current_pe = 'not_applicable';
const loss = expectKey(noMeaningfulPE, 'individual', 'fresh not-applicable P/E remains an individual assessment');
eq(loss.color, 'slate');
eq(loss.label, 'Review individually');
assert.match(loss.reason, /P\/E/); checks++;
unavailable(noMeaningfulPE, 'inapplicable P/E does not bypass an old daily batch', { data: oldData });
unavailable(noMeaningfulPE, 'inapplicable P/E does not bypass a failed reload', { refreshFailed: true });
const partialLoss = structuredClone(noMeaningfulPE); partialLoss.refresh.status = 'partial';
partialLoss.refresh.missing_fields = ['forward_pe'];
unavailable(partialLoss, 'inapplicable P/E does not hide other unconfirmed inputs');

const cloudflare = { ...noMeaningfulPE, ticker: 'NET', ps_ratio: 20,
  field_sources: {...noMeaningfulPE.field_sources, ps_ratio: 'live'},
  field_updated_at: {...noMeaningfulPE.field_updated_at, ps_ratio: retrieved} };
expectKey(cloudflare, 'buy', 'Cloudflare qualifies at 20× sales with no meaningful earnings multiple');
expectKey({...cloudflare, ps_ratio: 25}, 'watch', 'the former Cloudflare dip band now displays Hold');
expectKey({...cloudflare, ps_ratio: 25.01}, 'watch', 'the generic buy tranche cannot override the Cloudflare rule');
unavailable({...cloudflare, ps_ratio: null}, 'missing sales multiple cannot produce a signal');
unavailable({...cloudflare, currency: 'EUR'}, 'different currency cannot produce a signal');
unavailable({...cloudflare, field_updated_at: {...cloudflare.field_updated_at, ps_ratio: quote}},
  'an older sales multiple cannot produce a signal');
unavailable(cloudflare, 'Cloudflare also requires a current daily batch', {data: oldData});
unavailable(cloudflare, 'Cloudflare also requires a successful reload', {refreshFailed: true});

const eligible = expectKey(screenedStock(), 'buy', 'all confirmed personal conditions can trigger a buy despite cached generic watch');
eq(eligible.basis, 'Personal indicator');
expectKey(screenedStock({ pass: false }), 'watch', 'failed personal condition overrides cached generic buy');
expectKey(screenedStock({ ticker: 'TSM' }), 'buy', 'TSM requires its technical observation date in addition to personal checks');
for (const [name, mutate] of [
  ['missing structured record', candidate => { candidate.buy_indicator = null; }],
  ['unknown version', candidate => { candidate.buy_indicator.version = 2; }],
  ['unavailable evaluation', candidate => { candidate.buy_indicator.status = 'unavailable'; }],
  ['empty conditions', candidate => { candidate.buy_indicator.conditions = []; }],
  ['missing condition', candidate => { candidate.buy_indicator.conditions.pop(); }],
  ['extra condition', candidate => { candidate.buy_indicator.conditions.push({ key: 'invented', actual: 1, threshold: 2, passed: true }); }],
  ['unknown condition', candidate => { candidate.buy_indicator.conditions[0].key = 'invented'; }],
  ['duplicate condition', candidate => { candidate.buy_indicator.conditions[1].key = 'current_pe'; }],
  ['unconfirmed condition', candidate => { candidate.buy_indicator.conditions[0].passed = null; }],
  ['nonboolean pass value', candidate => { candidate.buy_indicator.conditions[0].passed = 1; }],
  ['contradictory pass value', candidate => { candidate.buy_indicator.conditions[0].passed = false; }],
  ['actual differs from snapshot', candidate => { candidate.buy_indicator.conditions[0].actual = 1; }],
  ['SMA threshold differs from snapshot', candidate => { candidate.sma200 = 50; }],
  ['current P/E threshold differs from existing personal policy', candidate => { candidate.buy_indicator.conditions[0].threshold = 18; }],
  ['Forward P/E threshold differs from existing personal policy', candidate => { candidate.buy_indicator.conditions[1].threshold = 21; }],
  ['RSI threshold differs from existing personal policy', candidate => { candidate.buy_indicator.conditions[3].threshold = 60; }],
  ['historical reference is missing', candidate => { candidate.hist_pe = null; }],
  ['historical reference is nonpositive', candidate => { candidate.hist_pe = -1; }],
  ['unknown structured-policy ticker', candidate => { candidate.ticker = 'UNSUPPORTED'; }],
  ['missing threshold', candidate => { candidate.buy_indicator.conditions[0].threshold = null; }],
  ['nonpositive threshold', candidate => { candidate.buy_indicator.conditions[0].threshold = -10; }],
  ['evaluation from yesterday', candidate => { candidate.buy_indicator.evaluated_at = '2026-11-25T06:31:30Z'; }],
  ['evaluation after batch', candidate => { candidate.buy_indicator.evaluated_at = '2026-11-26T06:33:00Z'; }],
  ['timezone-less evaluation', candidate => { candidate.buy_indicator.evaluated_at = '2026-11-26T06:31:30'; }],
  ['different quote date', candidate => { candidate.buy_indicator.as_of = '2026-11-24T21:00:00Z'; }],
  ['currency mismatch', candidate => { candidate.buy_indicator.currency = 'EUR'; }],
  ['unsupported non-USD screen', candidate => { candidate.currency = candidate.buy_indicator.currency = 'EUR'; }],
  ['old SMA field', candidate => { candidate.field_sources.sma200 = 'previous'; }],
  ['old RSI field', candidate => { candidate.field_updated_at.rsi14 = '2026-11-25T06:31:30Z'; }],
  ['invalid SMA', candidate => { candidate.sma200 = null; }],
  ['invalid RSI', candidate => { candidate.rsi14 = 101; }],
  ['invalid negative RSI', candidate => { candidate.rsi14 = -1; }]
]) {
  const candidate = screenedStock(); candidate.tranche_key = 'buy'; mutate(candidate);
  unavailable(candidate, name + ' cannot fall back to a generic positive badge');
}
const contradictoryWatch = screenedStock(); contradictoryWatch.buy_indicator.status = 'watch';
unavailable(contradictoryWatch, 'personal watch inconsistent with every passed condition is rejected');
for (const [index, threshold] of [[0, 26], [1, 21], [3, 50]]) {
  const candidate = screenedStock({ ticker: 'TSM' }); candidate.buy_indicator.conditions[index].threshold = threshold;
  unavailable(candidate, 'TSM absolute policy thresholds cannot be replaced: ' + index);
}
for (const stamp of [null, '2026-11-20T21:00:00Z', '2026-11-27T21:00:00Z', '2026-11-25T21:00:00']) {
  const candidate = screenedStock({ ticker: 'TSM' }); candidate.technicals_as_of = stamp;
  unavailable(candidate, 'TSM technical observation must be valid and recent: ' + stamp);
}

// Test the real card ordering separately from the decision logic already
// exercised above. The deliberately opposing P/E spreads catch a regression
// where historical discount would accidentally outrank the recommendation.
const controls = new Map();
for (const id of ['shopping-sort-pe', 'shopping-sort-recommendation', 'shopping-sort-eulerpool', 'announcer']) {
  controls.set(id, { textContent:'', listeners:[], attributes:{}, setAttribute(name,value) { this.attributes[name]=value; },
    addEventListener(type, listener) { if (type === 'click') this.listeners.push(listener); }, click() { for (const listener of this.listeners) listener(); } });
}
const grid = {
  moves: 0, children: [],
  get firstElementChild() { return this.children[0] ?? null; },
  insertBefore(card, reference) {
    this.children.splice(this.children.indexOf(card),1);
    this.children.splice(reference ? this.children.indexOf(reference) : this.children.length,0,card);
    this.moves++;
  }
};
controls.set('cards',grid);
const sortListener = html.split('\n').find(line => line.includes("['shopping-sort-pe'") && line.includes("addEventListener('click'"));
assert.ok(sortListener, 'actual card sort controls are wired'); checks++;
assert.match(html, /id="shopping-sort-pe"/); checks++;
assert.match(html, /id="shopping-sort-recommendation"/); checks++;
function ratingNode(label) {
  return {
    textContent:label,
    isEqualNode(other) { return this.textContent === other.textContent && this.title === other.title; }
  };
}
const sorting = vm.createContext({
  console, $:id=>controls.get(id), window:{TreehouseShoppingRecommendations:shopping},
  el:(_tag,_classes,label)=>ratingNode(label), queuePositionCardSizing:()=>{}
});
vm.runInContext(`
${constant('state')}
// Recommendation correctness is tested above; here the real sorter consumes
// its key and the historical comparison helper's nullable-number contract.
function shoppingRecommendation(stock){
  return {key:stock.fixtureKey,label:stock.fixtureKey==='buy'?'Buy':'Hold',basis:'Personal indicator'};
}
function shoppingCurrentPESpread(stock){return stock.fixtureSpread;}
function historicalPESpread(stock){return stock.fixtureSpread;}
function shoppingDisplayedValuation(stock){return {upsidePct:stock.fixtureUpside};}
function shoppingHasEulerpool(){return true;}
function loadShoppingEulerpool(){}
function syncShoppingEulerpoolAvailability(){}
${['activeShoppingRating','shoppingRatingBadge','shoppingCardStocks','orderPositionNodes','orderMountedShoppingCards','syncShoppingSort','sortShoppingCards'].map(declaration).join('\n')}
${sortListener}
`, sorting);
eq(vm.runInContext('state.cardSort', sorting), 'recommendation', 'actual application default is recommendation ordering');
const mixed = [
  ['WATCH_A','watch',-95], ['BUY_WIDE','buy',10], ['UNAVAILABLE','unavailable',-99],
  ['ETF','etf',null], ['INDIVIDUAL','individual',-98], ['HOLD_MISSING','watch',null],
  ['BUY_DISCOUNT','buy',-25], ['HOLD_DISCOUNT','watch',-80], ['WATCH_B','watch',-50]
].map(([ticker,fixtureKey,fixtureSpread])=>({ticker,name:ticker,fixtureKey,fixtureSpread}));
sorting.fixtureVisible = structuredClone(mixed);
vm.runInContext('state.visible=fixtureVisible', sorting);
const order = () => Array.from(vm.runInContext('shoppingCardStocks().map(stock=>stock.ticker)', sorting));
const recommendationOrder = ['BUY_DISCOUNT','BUY_WIDE','WATCH_A','HOLD_DISCOUNT','WATCH_B','HOLD_MISSING','INDIVIDUAL','ETF','UNAVAILABLE'];
eq(order(), recommendationOrder, 'buy precedes Hold, with the largest historical discount first within each group');
grid.children = recommendationOrder.map(ticker => {
  const personal = mixed.find(stock=>stock.ticker===ticker).fixtureKey === 'buy' ? 'BUY' : 'HOLD';
  let badge = ratingNode(personal);
  const card = {
    dataset:{ticker}, parentElement:grid, green:false,
    get nextElementSibling() { return grid.children[grid.children.indexOf(this)+1] ?? null; },
    querySelector(selector) {
      return selector === '.shopping-recommendation' ? badge : {classList:{toggle:(_name,value) => {card.green=value;}}};
    }
  };
  const setBadge = node => { badge=node; badge.replaceWith=setBadge; };
  setBadge(badge);
  return card;
});
const badgeFor = ticker => grid.children.find(card=>card.dataset.ticker===ticker).querySelector('.shopping-recommendation').textContent;
const shownOrder = () => grid.children.map(card=>card.dataset.ticker);
eq(JSON.stringify(sorting.fixtureVisible), JSON.stringify(mixed), 'sorting does not mutate the underlying stock order or records');
controls.get('shopping-sort-pe').click();
eq(vm.runInContext('state.cardSort', sorting), 'historical', 'actual P/E control remains selectable');
eq(shownOrder(), ['UNAVAILABLE','INDIVIDUAL','WATCH_A','HOLD_DISCOUNT','WATCH_B','BUY_DISCOUNT','BUY_WIDE','ETF','HOLD_MISSING'], 'P/E mode orders all cards by historical discount instead of recommendation priority');
eq(controls.get('shopping-sort-pe').attributes['aria-pressed'], 'true', 'the P/E control is marked as current');
eq(badgeFor('HOLD_DISCOUNT'),'BUY','A historical P/E discount sets the mounted badge to Buy on the P/E filter');
eq(badgeFor('BUY_WIDE'),'HOLD','A historical premium sets the mounted badge to Hold on the P/E filter');
eq(badgeFor('ETF'),'HOLD','Missing comparable P/E stays Hold');
eq(grid.children.find(card=>card.dataset.ticker==='HOLD_DISCOUNT').green,true,'The current P/E highlights on the active buy signal');
const movesAfterSort = grid.moves;
controls.get('shopping-sort-pe').click();
eq(grid.moves, movesAfterSort, 're-selecting the active sort leaves the cards untouched');
controls.get('shopping-sort-recommendation').click();
eq(vm.runInContext('state.cardSort', sorting), 'recommendation', 'actual recommendation control can be selected again');
eq(shownOrder(), recommendationOrder, 'switching back restores recommendation priority');
eq(JSON.stringify(sorting.fixtureVisible), JSON.stringify(mixed), 'switching sort modes preserves source order and records');
eq(badgeFor('HOLD_DISCOUNT'),'HOLD','Switching back restores the personal Hold');
eq(badgeFor('BUY_WIDE'),'BUY','Switching back restores the personal Buy');
sorting.fixtureVisible.find(stock=>stock.ticker==='HOLD_DISCOUNT').fixtureUpside=20;
sorting.fixtureVisible.find(stock=>stock.ticker==='WATCH_B').fixtureUpside=3.25;
sorting.fixtureVisible.find(stock=>stock.ticker==='BUY_WIDE').fixtureUpside=-5;
sorting.fixtureVisible.find(stock=>stock.ticker==='BUY_DISCOUNT').fixtureUpside=0;
controls.get('shopping-sort-eulerpool').click();
eq(shownOrder().slice(0,4),['HOLD_DISCOUNT','WATCH_B','BUY_DISCOUNT','BUY_WIDE'],'Eulerpool orders by highest verified upside');
eq(badgeFor('HOLD_DISCOUNT'),'BUY','Positive upside sets Buy');
eq(badgeFor('BUY_WIDE'),'HOLD','Downside sets Hold');
eq(badgeFor('BUY_DISCOUNT'),'HOLD','Flat Fair Value sets Hold');
eq(badgeFor('ETF'),'HOLD','Missing comparable upside stays Hold');
sorting.fixtureVisible.find(stock=>stock.ticker==='BUY_WIDE').fixtureUpside=50;
vm.runInContext('orderMountedShoppingCards()',sorting);
eq(shownOrder()[0],'BUY_WIDE','An asynchronously updated valuation moves the card');
eq(badgeFor('BUY_WIDE'),'BUY','An asynchronously updated valuation updates the mounted badge');

const freshness = vm.createContext({
  Date:{now:()=>now,parse:Date.parse}, state:{refreshFailed:false},
  mode:()=> 'live', source:candidate=>candidate.field_sources.current_pe,
  historicalPESpread:()=>-65
});
vm.runInContext(['shoppingCurrentPESpread','shoppingValuationCurrent'].map(declaration).join('\n'),freshness);
eq(freshness.shoppingCurrentPESpread(stock()),-65,'Fresh comparable P/E remains actionable');
eq(freshness.shoppingCurrentPESpread(stock({as_of:'2026-11-18T21:00:00Z'})),null,'An old quote cannot produce a P/E buy');
eq(freshness.shoppingCurrentPESpread(stock({field_sources:{current_pe:'previous'}})),null,'A carried P/E cannot produce a buy');
eq(freshness.shoppingValuationCurrent('2026-11-20T08:00:00Z'),true,'A Fair Value from the current rotation remains actionable');
eq(freshness.shoppingValuationCurrent('2026-11-10T08:00:00Z'),false,'A Fair Value outside the rotation cannot produce a buy');

const valuationTicker = 'BAS.DE';
const valuationIsin = 'DE000BASF111';
const valuationStock = {ticker:valuationTicker, isin:valuationIsin, currency:'EUR', price:50, as_of:quote};
const modelRows = new Map(), watchlist = new Map();
let displayedQuote = {date:'2026-11-25',value:50};
let priceSource = 'live', priceMode = 'live', lastFx;
const modelContext = vm.createContext({
  Date:{now:()=>now,parse:Date.parse}, shoppingWatchlistData:watchlist, shoppingEulerpoolData:modelRows,
  state:{refreshFailed:false}, mode:()=>priceMode, source:()=>priceSource,
  shoppingHasEulerpool:()=>true, isETF:candidate=>candidate.asset_type==='etf',
  positive:value=>Number.isFinite(value) && value>0 ? value : null, dateText:value=>value,
  quoteEUR:candidate=>candidate.eur_quote ? {date:candidate.eur_quote.as_of.slice(0,10),value:candidate.eur_quote.price,eurQuote:candidate.eur_quote} : displayedQuote,
  eurRates:(currency,date)=>{
    lastFx = {currency,date};
    return {rate:{EUR:1,USD:1.10,SGD:1.40}[currency],as_of:'2026-11-25'};
  },
  window:{TreehouseDeepResearch:{securityIsin:candidate=>candidate.isin,shoppingValuation:()=>({value:200})}}
});
vm.runInContext(['shoppingValuationCurrent','shoppingComparableQuote','shoppingDisplayedValuation'].map(declaration).join('\n'),modelContext);
const appraisal = (overrides = {}) => modelContext.shoppingDisplayedValuation({...valuationStock,...overrides});
const cached = {isin:valuationIsin, asOf:end, currency:'EUR', fairValue:55, fairValueEur:55,
  upsidePct:19.1, method:'earnings', calculationBasis:'reported-financials-v1'};
watchlist.set(valuationTicker,{isin:valuationIsin,observedAt:end,currency:'EUR',fairValue:80.39,upsidePct:58.1});
eq(appraisal(),null,'A Watchlist or Research reading cannot supply a missing model valuation');
modelRows.set(valuationTicker,cached);
eq(appraisal().currency,'EUR','The model is expressed in EUR');
eq(appraisal().fairValue,55,'The filed-figures Fair Value is preserved');
eq(Math.round(appraisal().upsidePct),10,'Upside compares independent Fair Value to the current quote');
modelRows.set(valuationTicker,{...cached,currency:'USD',fairValue:55,fairValueEur:48});
eq(Math.round(appraisal().fairValue),50,'Foreign Fair Value is converted at the comparable quote date');
eq(Math.round(appraisal().upsidePct),0,'FX is incorporated in the comparison');
eq(appraisal({as_of:'2026-11-01T22:00:00Z'}).upsidePct,null,'An expired quote cannot supply Upside');
eq(appraisal({as_of:'2026-11-01T22:00:00Z'}).fairValue,48,'The dated EUR valuation remains visible without a comparable live price');
modelRows.set(valuationTicker,{...cached,isin:'US5949181045'});
eq(appraisal(),null,'A valuation for a different security is unavailable');
modelRows.set(valuationTicker,{...cached,asOf:'2026-11-10T08:00:00Z'});
eq(appraisal().upsidePct,null,'An expired model valuation cannot produce a signal');

const rebuilt = {...cached, calculationBasis:'treehouse-fair-value-v2', signalEligible:true,
  currency:'SGD', fairValue:77, fairValueEur:53, inputAsOf:'2026-11-24', headlinePeriodEnd:'2026-09-30',
  methodLabel:'Reported earnings multiple'};
modelRows.set(valuationTicker,rebuilt);
eq(Math.round(appraisal().upsidePct),10,'Updated divergence is derived from the underlying price and dated FX');
eq(lastFx,{currency:'SGD',date:'2026-11-25'},'Model FX lookup uses the quote day');
eq(appraisal().source.includes('Financial period 2026-09-30 · Inputs as of 2026-11-24'),true,'Model period and input date remain available');
for (const invalid of [{signalEligible:false},{inputAsOf:null},{inputAsOf:'2026-11-27'}]) {
  modelRows.set(valuationTicker,{...rebuilt,...invalid});
  eq(appraisal().upsidePct,null,'Uncertified, undated or future-dated v2 inputs cannot supply upside');
  eq(Math.round(appraisal().fairValue),55,'The estimated Fair Value remains visible');
}
modelRows.set(valuationTicker,rebuilt);
priceSource = 'previous';
eq(appraisal().upsidePct,null,'A carried price cannot produce a signal');
const listing = {isin:valuationIsin,price:44,as_of:'2026-11-26T06:00:00Z'};
eq(Math.round(appraisal({eur_quote:listing}).upsidePct),25,'A fresh, equivalent EUR listing can supply the quote independently');
eq(lastFx,{currency:'SGD',date:'2026-11-26'},'The latest available FX rate can support a foreign valuation on a later quote date');
eq(appraisal({eur_quote:{...listing,isin:'US5949181045'}}).upsidePct,null,'A different security cannot supply a parallel EUR quote');
priceSource = 'live';
eq(appraisal({field_as_of:{price:'2026-11-17T22:00:00Z'}}).upsidePct,null,'A fresh stock bundle cannot make an old price current');
priceMode = 'stale';
eq(appraisal().upsidePct,null,'A stale market snapshot cannot supply an actionable price');
priceMode = 'live';
modelContext.state.refreshFailed = true;
eq(appraisal().upsidePct,null,'An unsuccessful market update makes the retained estimate non-actionable');
modelContext.state.refreshFailed = false;
displayedQuote = null;
eq(appraisal().upsidePct,null,'A missing quote in a current snapshot cannot supply an upside');
eq(appraisal().fairValue,53,'A missing quote leaves the dated estimated Fair Value visible');

console.log('PASS', checks, 'actual shopping recommendation and card ordering checks: existing policy, current batch, per-field provenance, personal screen integrity, neutral cases and selectable P/E sorting');

const newSecurity=stock({
  ticker:'RESEARCHED', hist_pe:30, hist_ps:5, ps_ratio:4,
  research_rule:{currency:'USD',maximum_pe:25,maximum_forward_pe:30,maximum_ps:5},
  field_metadata:{
    hist_pe:{currency:'USD',share_basis:'US common',comparable_to_current:true,sample_count:4},
    hist_ps:{currency:'USD',share_basis:'US common',sample_count:5}
  }
});
newSecurity.field_sources.ps_ratio='live';
newSecurity.field_updated_at.ps_ratio=retrieved;
expectKey(newSecurity,'buy','A verified research rule rates a newly admitted stock');
expectKey(newSecurity,'buy','A researched rating applies across depots',{policy:'individual_only'});
expectKey({...newSecurity,ps_ratio:5.5},'watch','The company’s own KUV cap can block a signal');
expectKey({...newSecurity,field_sources:{...newSecurity.field_sources,ps_ratio:'previous'}},
  'unavailable','An unverified KUV cannot be used for a rating');
expectKey({...newSecurity,field_metadata:{...newSecurity.field_metadata,hist_ps:{currency:'USD',share_basis:'ADS',sample_count:5}}},
  'unavailable','A different share basis cannot support a signal');
