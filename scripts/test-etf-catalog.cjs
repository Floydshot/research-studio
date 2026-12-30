/* Public synthetic fixtures only: execute the actual search, import and card code. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {historicalETFMedian} = require('../client/shopping-recommendations.js');
const {countryInfo, securityCountry} = require('../client/security-countries.js');
const {sector: sectorLabel, text: researchText} = require('../client/research-copy.js');
const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message); checks++;};
const ok = (value, message) => {assert.ok(value, message); checks++;};
function declaration(name) {
  const marker = '    function ' + name + '(';
  const start = html.indexOf(marker);
  assert.ok(start >= 0, 'Application function exists: ' + name);
  const rest = html.slice(start + marker.length);
  const end = /\n    (?:(?:async )?function |(?:const|let) [A-Za-z_$])/.exec(rest);
  assert.ok(end, 'Application function boundary exists: ' + name);
  return html.slice(start, start + marker.length + end.index);
}
const qdve = {ticker:'QDVE.DE', name:'iShares S&P 500 Information Technology Sector UCITS ETF USD (Acc)',
  wkn:'A142N1', isin:'IE00B3WJKG14', asset_type:'etf', currency:'EUR', price:40,
  cluster:'Technologie', aliases:['iShares S&P 500 IT', 'QDVE']};
const jepq = {ticker:'JEPQ', name:'JPMorgan Nasdaq Equity Premium Income ETF', asset_type:'etf', currency:'USD', price:50};
const data = {portfolios:[{id:'tech', stocks:[{ticker:'MSFT',name:'Microsoft'}]}, {id:'value',stocks:[jepq]}],
  security_universe:{stocks:[{ticker:'SYNTH',name:'A142N1 example'}, qdve]}};
const before = JSON.stringify(data);
class Node {
  constructor(tag='', className='', text='') {this.tag=tag; this.className=className; this.textContent=text; this.children=[]; this.dataset={}; this.attributes={}; this.listeners={};}
  append(...items) {this.children.push(...items);}
  replaceChildren(...items) {this.children=items;}
  setAttribute(name, value) {this.attributes[name]=value;}
  addEventListener(name, handler) {this.listeners[name]=handler;}
  querySelector(selector) {return findClass(this,selector.slice(1));}
}
const findClass = (node, name) => node.className?.split(' ').includes(name) ? node : node.children.map(child => typeof child === 'object' ? findClass(child,name) : null).find(Boolean);
const nodes = new Map();
const $ = id => {if(!nodes.has(id))nodes.set(id,new Node()); return nodes.get(id);};
const context = vm.createContext({
  state:{data,view:'research',visible:[qdve],cardSort:'recommendation'}, window:{TreehouseShoppingRecommendations:{historicalETFMedian}}, URL, sectorLabel, researchText,
  $, el:(...args)=>new Node(...args), companyLogo:()=>new Node(),
  shoppingCardStocks:()=>context.state.visible, shoppingDisplayedValuation:()=>null,
  shoppingRecommendation:()=>({key:'etf',color:'slate',label:'Hold',pending:true,basis:'ETF assessment'}),
  syncShoppingSort:()=>{},
  renderPositionCards:(container, rows, key, update)=>{
    const mounted=new Map(container.children.map(card=>[card.dataset.ticker,card]));
    container.replaceChildren(...rows.map(row=>{
      const card=mounted.get(key(row))??new Node();
      const summary=new Node('div','position-card-summary');
      card.replaceChildren(summary);update(card,summary,row);return card;
    }));
  },
  shoppingIndicatorCopy:(_stock,_recommendation,evidence)=>{const copy=new Node('div','shopping-indicator-copy');copy.evidence=evidence;return copy;},
  peText:value=>value+'×', percent:value=>value == null ? '—' : value+'%', fmt:(value,digits)=>value.toFixed(digits),
  etfExpenseRatioPct:stock=>stock.fundamentals_reference?.ter_percent ?? null,
  number:value=>typeof value === 'number' ? value : null, moneyAmount:String,
  positive:value=>typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null,
  euroAmount:String, quoteEUR:stock=>({value:stock.price}), quoteEURProvenance:()=>'', sizeShoppingCards:()=>{},
  document:{createTextNode:value=>String(value)}
});
const inputStart = html.indexOf('const PortfolioInput = (() => {');
const inputEnd = html.indexOf('\n    const futureStudio = ', inputStart);
assert.ok(inputStart >= 0 && inputEnd > inputStart);
vm.runInContext(html.slice(inputStart,inputEnd) + '\nglobalThis.PortfolioInput = PortfolioInput;', context);
for(const name of ['futureCatalog','futureCatalogNormalize','futureCatalogMatches','isETF','stockCardHead','metricCell','shoppingFundDetails','positionCardFooter','positionActionButtons','activeShoppingRating','shoppingRatingBadge','renderCards'])vm.runInContext(declaration(name),context);
for(const name of ['source','httpsSource','issuerMetric','fieldSourceText','dateText','provenance','returnDate'])vm.runInContext(declaration(name),context);
vm.runInContext(html.match(/^    const sourceText = [^\n]+/m)[0],context);
const matches = query => context.futureCatalogMatches(query).map(stock=>stock.ticker);
for(const query of ['A142N1','a142n1','  A142N1  ','IE00B3WJKG14','QDVE.DE','QDVE','iShares S&P 500 IT']) {
  equal(matches(query)[0],'QDVE.DE','Actual catalog resolves the reserve ETF: ' + query);
}
equal(matches('not a real fund'),[],'An unknown query remains absent');
equal(matches(''),[],'An empty query does not suggest the whole catalog');
const parse = text => context.PortfolioInput.parse(text, context.futureCatalog(), {mode:'auto'});
for(const text of ['A142N1 10 shares','a142n1 10 shares','IE00B3WJKG14 10 shares','QDVE.DE 10 shares',
  'WKN\tShares\nA142N1\t10','WKN;Gewichtung\nA142N1;10%','WKN Shares\nA142N1 10']) {
  const result=parse(text);
  equal(result.errors,[],'Actual portfolio parser accepts: ' + text);
  equal(result.entries.map(({ticker,value})=>({ticker,value})),[{ticker:'QDVE.DE',value:10}],'Import resolves the exact ETF and quantity');
}
const duplicates=context.PortfolioInput.parse('A142N1 10 shares',[qdve,{ticker:'OTHER',name:'Other fund',wkn:'A142N1'}],{mode:'auto'});
ok(duplicates.errors.length > 0,'Duplicate identifiers are rejected as ambiguous rather than selecting a fund');
equal(JSON.stringify(data),before,'Search/import do not add the reserve ETF to portfolio memberships or mutate catalog data');
context.renderCards();
let card=$('cards').children[0];
equal(findClass(card,'stock-title').textContent,qdve.name,'ETF card uses its actual name');
equal(findClass(card,'stock-category').textContent,'Technology','ETF card translates the recorded category for display');
equal(findClass(card,'shopping-recommendation').textContent,'HOLD','An ETF without a complete assessment shows a neutral Hold');
equal(findClass(card,'position-card-disclosure').hidden,true,'Stock actions start collapsed');
equal(card.children.map(node=>node.className),['position-card-summary','position-card-disclosure'],'Disclosure starts below the shared summary');
ok(findClass(card.children[0],'position-card-toggle'),'The chevron stays in the summary when details open');
findClass(card,'position-card-toggle').listeners.click();
equal(findClass(card,'position-card-disclosure').hidden,false,'Disclosure opens from the shared toggle');
equal(findClass(card,'position-card-actions').children.map(button=>button.textContent),['Add Shares','Kickout Stonks'],'Shopping uses the requested labels in their shared order');
context.renderCards();
equal(findClass($('cards').children[0],'position-card-disclosure').hidden,false,'An open Shopping card keeps its controls visible after a refresh');
context.state.visible=[jepq]; context.renderCards();
card=$('cards').children[0];
equal(findClass(card,'stock-title').textContent,jepq.name,'Existing JEPQ still uses its issuer name');
const country=countryInfo({ticker:'QDVE.DE',currency:'EUR',country:'Germany'});
equal(country.country_code,'IE','Fund domicile is Ireland rather than inferred from the .DE listing');
equal(country.country,'Ireland','Ireland has the English display name');
equal(country.basis,'fund_domicile','The fund country definition remains explicit');
equal(country.checked_at,'2026-11-29','New verification does not rewrite older country verification dates');
equal(country.source_url,'https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf','Fund domicile retains its primary source');
equal(securityCountry('JEPQ'),'United States','The existing U.S. ETF retains its domicile');
equal(securityCountry('NVDA'),'United States','Existing company countries remain intact');
for (const [ticker,code,countryName] of [['LDGL.DE','IE','Ireland'],['WINC.DE','IE','Ireland'],['JEEP.DE','IE','Ireland'],['VDIV.DE','NL','Netherlands']]) {
  const domicile=countryInfo({ticker,currency:'EUR'});
  equal([domicile.country_code,domicile.country,domicile.basis],[code,countryName,'fund_domicile'],'EUR listing retains the documented domicile: '+ticker);
  ok(domicile.source_url.startsWith('https://') && domicile.checked_at==='2026-12-06','Domicile retains issuer evidence: '+ticker);
}
const fundPE={...qdve,current_pe:30.24433,field_sources:{current_pe:'live'},
  field_updated_at:{current_pe:'2026-11-29T16:52:45+00:00'},field_metadata:{current_pe:{
    validation_version:1,fact_type:'fund_holdings_trailing_pe',isin:qdve.isin,
    provider:'iShares/BlackRock',source_url:country.source_url,label:'Fonds-P/E',
    as_of:'2026-11-27',retrieved_at:'2026-11-29T16:52:45+00:00',
    method:'Dated fund portfolio P/E reported by the issuer; not share price divided by fund EPS.'
  }}};
equal(context.issuerMetric(fundPE,'current_pe'),fundPE.field_metadata.current_pe,'The dated fund-level issuer metric passes its strict identity/source contract');
equal(context.fieldSourceText(fundPE,'current_pe'),'iShares · Fund metric','Fund holdings P/E is attributed to iShares rather than Yahoo');
const provenance=context.provenance(fundPE,'current_pe');
for(const expected of ['iShares','2026-11-27',fundPE.field_metadata.current_pe.method,country.source_url])ok(provenance.includes(expected),'Fund P/E provenance preserves: ' + expected);
ok(!provenance.includes('Yahoo'),'Issuer fund P/E is not falsely attributed to Yahoo');
const retained={...fundPE,field_sources:{current_pe:'previous'}};
equal(context.fieldSourceText(retained,'current_pe'),'iShares · Previous value (27/11/2026)','A retained fund statistic keeps its original dated issuer source');
for(const [field,value] of [['validation_version',2],['fact_type','company_eps'],['isin','WRONG'],['provider','Yahoo Finance'],
  ['source_url','https://example.com/products/280510/'],['source_url',country.source_url+'.example.com'],
  ['as_of','2026-02-30'],['retrieved_at','2026-11-29T16:52:45'],['method','']]) {
  const invalid={...fundPE,field_metadata:{current_pe:{...fundPE.field_metadata.current_pe,[field]:value}}};
  equal(context.issuerMetric(invalid,'current_pe'),null,'Unverified fund P/E metadata is rejected: ' + field);
}
equal(context.issuerMetric({...fundPE,isin:'OTHER'},'current_pe'),null,'Metadata cannot be reused for another share class');
equal(context.issuerMetric({...fundPE,current_pe:0},'current_pe'),null,'A nonpositive fund P/E does not pass issuer validation');
equal(context.issuerMetric(fundPE,'forward_pe'),null,'Trailing fund P/E metadata does not create a company earnings forecast');
context.state.visible=[{...fundPE,fundamentals_reference:{ter_percent:.15},shopping_etf_valuation:{
  metric:'fund_pe',ticker:qdve.ticker,isin:qdve.isin,current:{as_of:'2026-11-27',value:30.24433},
  observations:[{as_of:'2026-11-06',value:28},{as_of:'2026-11-13',value:30},{as_of:'2026-11-20',value:31}],
  source_url:country.source_url,method:'Median of weekly issuer observations.'
}}];
context.renderCards();
card=$('cards').children[0];
const metrics=findClass(card,'metrics').children;
equal(metrics.map(cell=>cell.children.map(child=>child.textContent)),
  [['Fund P/E','30.24433×'],['Hist. Fund P/E','30×'],['12M yield','—'],['TER','0.15%']],
  'Fund card shows issuer holdings P/E, the observed median and TER, with no second price');
ok(!findClass(card,'metric-source'),'Collapsed metrics have no source links');
const details=findClass(card,'shopping-indicator-copy');
ok(details.evidence.some(item=>item.label==='Fund P/E' && item.urls.includes(country.source_url)),'Fund P/E source goes to the disclosure');
ok(details.evidence.some(item=>item.label==='Hist. Fund P/E' && item.note.includes('3 observations')),'History sample disclosure accompanies the reference');

console.log('PASS '+checks+' ETF catalog checks: actual WKN/ISIN/ticker search and imports, generic cards, unassessed badges and Irish fund domicile.');
