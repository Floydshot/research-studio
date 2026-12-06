/* Public synthetic fixtures only: execute the actual search, import and card code. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {countryInfo, securityCountry} = require('../client/security-countries.js');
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
  constructor(tag='', className='', text='') {this.tag=tag; this.className=className; this.text=text; this.children=[]; this.dataset={}; this.attributes={};}
  append(...items) {this.children.push(...items);}
  replaceChildren(...items) {this.children=items;}
  setAttribute(name, value) {this.attributes[name]=value;}
  addEventListener() {}
  querySelector() {return this.note ||= new Node();}
}
const textOf = node => typeof node === 'string' ? node : String(node.textContent ?? node.text ?? '') + node.children.map(textOf).join(' ');
const findClass = (node, name) => node.className?.split(' ').includes(name) ? node : node.children.map(child => typeof child === 'object' ? findClass(child,name) : null).find(Boolean);
const nodes = new Map();
const $ = id => {if(!nodes.has(id))nodes.set(id,new Node()); return nodes.get(id);};
const context = vm.createContext({
  state:{data,visible:[qdve],cardSort:'recommendation',metric:'secondary'}, window:{}, URL,
  $, el:(...args)=>new Node(...args), companyLogo:()=>new Node(),
  shoppingCardStocks:()=>context.state.visible,
  shoppingRecommendation:()=>({key:'etf',color:'slate',label:'ETF separat bewerten',basis:'ETF-Einordnung'}),
  shoppingStockFresh:()=>true, provenance:()=>'', metricCell:()=>new Node(),
  shoppingIndicatorDetails:()=>new Node(), peText:String, percent:String,
  number:value=>typeof value === 'number' ? value : null, moneyAmount:String,
  positive:value=>typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null,
  chartPalette:()=>({}), chartSeries:()=>[], individualOnlyPortfolio:()=>false,
  futureUsesDividends:()=>true, renderFallback:()=>{},
  document:{createTextNode:value=>String(value)}
});
const inputStart = html.indexOf('const PortfolioInput = (() => {');
const inputEnd = html.indexOf('\n    const futureStudio = ', inputStart);
assert.ok(inputStart >= 0 && inputEnd > inputStart);
vm.runInContext(html.slice(inputStart,inputEnd) + '\nglobalThis.PortfolioInput = PortfolioInput;', context);
for(const name of ['futureCatalog','futureCatalogNormalize','futureCatalogMatches','isETF','stockCardHead','stockCardCluster','renderCards','setChartFont','renderChart'])vm.runInContext(declaration(name),context);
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
equal(findClass(card,'stock-title').text,qdve.name,'ETF card uses its actual name');
equal(findClass(card,'stock-ticker').text,'QDVE.DE · ETF','ETF card does not assume an Income strategy or US domicile');
context.renderChart();
ok(!textOf($('research-content').note).includes('JEPQ'),'An unrelated ETF does not receive JEPQ chart notes');
ok(!$('chart-subtitle').textContent.includes('JEPQ'),'An unrelated ETF does not receive a JEPQ chart subtitle');
context.state.visible=[jepq]; context.renderCards(); context.renderChart();
card=$('cards').children[0];
equal(findClass(card,'stock-title').text,jepq.name,'Existing JEPQ still uses its issuer name');
ok(textOf($('research-content').note).includes('JEPQ'),'JEPQ retains its specific chart note');
ok($('chart-subtitle').textContent.includes('JEPQ'),'JEPQ retains its specific chart subtitle');
const country=countryInfo({ticker:'QDVE.DE',currency:'EUR',country:'Germany'});
equal(country.country_code,'IE','Fund domicile is Ireland rather than inferred from the .DE listing');
equal(country.country,'Irland','Ireland has the German display name');
equal(country.basis,'fund_domicile','The fund country definition remains explicit');
equal(country.checked_at,'2026-11-29','New verification does not rewrite older country verification dates');
equal(country.source_url,'https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf','Fund domicile retains its primary source');
equal(securityCountry('JEPQ'),'USA','The existing U.S. ETF retains its domicile');
equal(securityCountry('NVDA'),'USA','Existing company countries remain intact');
for (const [ticker,code,countryName] of [['LDGL.DE','IE','Irland'],['WINC.DE','IE','Irland'],['JEEP.DE','IE','Irland'],['VDIV.DE','NL','Niederlande']]) {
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
equal(context.fieldSourceText(fundPE,'current_pe'),'iShares · Portfoliokennzahl','Fund holdings P/E is attributed to iShares rather than Yahoo');
const provenance=context.provenance(fundPE,'current_pe');
for(const expected of ['iShares','2026-11-27',fundPE.field_metadata.current_pe.method,country.source_url])ok(provenance.includes(expected),'Fund P/E provenance preserves: ' + expected);
ok(!provenance.includes('Yahoo'),'Issuer fund P/E is not falsely attributed to Yahoo');
const retained={...fundPE,field_sources:{current_pe:'previous'}};
equal(context.fieldSourceText(retained,'current_pe'),'iShares · Vorwert (27.11.2026)','A retained fund statistic keeps its original dated issuer source');
for(const [field,value] of [['validation_version',2],['fact_type','company_eps'],['isin','WRONG'],['provider','Yahoo Finance'],
  ['source_url','https://example.com/products/280510/'],['source_url',country.source_url+'.example.com'],
  ['as_of','2026-02-30'],['retrieved_at','2026-11-29T16:52:45'],['method','']]) {
  const invalid={...fundPE,field_metadata:{current_pe:{...fundPE.field_metadata.current_pe,[field]:value}}};
  equal(context.issuerMetric(invalid,'current_pe'),null,'Unverified fund P/E metadata is rejected: ' + field);
}
equal(context.issuerMetric({...fundPE,isin:'OTHER'},'current_pe'),null,'Metadata cannot be reused for another share class');
equal(context.issuerMetric({...fundPE,current_pe:0},'current_pe'),null,'A nonpositive fund P/E does not pass issuer validation');
equal(context.issuerMetric(fundPE,'forward_pe'),null,'Trailing fund P/E metadata does not create a company earnings forecast');
console.log('PASS '+checks+' ETF catalog checks: actual WKN/ISIN/ticker search and imports, generic cards, conditional JEPQ copy and Irish fund domicile.');
