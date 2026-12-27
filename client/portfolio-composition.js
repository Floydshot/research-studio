function validCompositionYield(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

function compositionIsLowYieldShare(stock, yieldPct, cutoff) {
  return stock?.asset_type !== 'etf' && validCompositionYield(yieldPct) && Number.isFinite(cutoff) && yieldPct < cutoff;
}

/* Current EUR composition. The combined view groups by ticker across depot types
 * and only needs market values, so it remains usable without dividend inputs. */
function aggregateComposition(entries, {combine = false, growthYieldBelow = null} = {}) {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const isLowYieldShare = row => compositionIsLowYieldShare(row.stock,row.dividendYieldPct,growthYieldBelow);
  const compare = (a,b) => a === b ? 0 : a < b ? -1 : 1;
  const netFactor = 1 - .26375;
  const createGroup = kind => ({kind,totalValue:0,annualNet:0,depotCount:0,companyCount:0,positions:[],empty:true});
  const kinds = combine ? ['combined'] : ['growth','dividends'];
  const result = Object.fromEntries(kinds.map(kind => [kind, createGroup(kind)]));
  const totals = Object.fromEntries(kinds.map(kind => [kind, new Map()]));
  const failures = Object.fromEntries(kinds.map(kind => [kind, new Map()]));
  const reject = (kind,id,name) => failures[kind].set(id,name || id);
  const rejectAll = () => {
    for (const kind of kinds) {
      result[kind] = {...createGroup(kind),totalValue:null,annualNet:null,empty:false,
        error:'Check the depots',invalidPortfolios:[]};
    }
    return result;
  };
  if (!Array.isArray(entries) || entries.length > 22) return rejectAll();
  const included = entries.filter(entry => entry?.includeInOverview !== false && entry?.settings?.includeInOverview !== false)
    .sort((a,b)=>compare(typeof a?.id==='string'?a.id:'',typeof b?.id==='string'?b.id:''));
  const ids = new Set();
  for (const entry of included) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)
        || typeof entry.dividends !== 'boolean') return rejectAll();
    ids.add(entry.id);
    const kind = combine ? 'combined' : entry.dividends ? 'dividends' : 'growth';
    const group = result[kind], countIncome = kind === 'dividends';
    const splitByYield = countIncome && finite(growthYieldBelow);
    const rejectDepot = () => {
      reject(kind,entry.id,entry.name);
      if (splitByYield && Array.isArray(entry.rows) &&
          entry.rows.some(row=>row?.included === true && row.weight !== 0 && isLowYieldShare(row))) {
        reject('growth',entry.id,entry.name);
      }
    };
    group.depotCount++;
    const initial = Object.prototype.hasOwnProperty.call(entry,'currentValue') ? entry.currentValue : entry.result?.initial;
    if (entry.includeInOverview !== undefined && typeof entry.includeInOverview !== 'boolean'
        || entry.settings?.includeInOverview !== undefined && typeof entry.settings.includeInOverview !== 'boolean'
        || !finite(initial) || initial < 0
        || !Array.isArray(entry.rows)) {
      rejectDepot(); continue;
    }
    const active = [];
    let valid = true;
    for (const row of entry.rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) { valid=false; break; }
      if (row.included !== true) continue;
      if (!finite(row.weight) || row.weight < 0) { valid=false; break; }
      if (row.weight === 0) continue;
      // Missing future growth/return assumptions do not invalidate holdings
      // today; only current allocation and, for income, observed yield matter.
      const symbol = row.stock?.ticker ?? row.ticker ?? row.id;
      if (typeof symbol !== 'string') { valid=false; break; }
      const ticker = symbol.trim().toUpperCase();
      if (!/^[A-Z0-9.^=-]{1,24}$/.test(ticker)
          || row.stock?.ticker !== undefined && row.ticker !== undefined
             && String(row.stock.ticker).trim().toUpperCase() !== String(row.ticker).trim().toUpperCase()) {
        valid=false; break;
      }
      const name = typeof row.stock?.name === 'string' && row.stock.name.trim() ? row.stock.name.trim()
        : typeof row.name === 'string' && row.name.trim() ? row.name.trim() : ticker;
      const positionKind = splitByYield && isLowYieldShare(row) ? 'growth' : kind;
      const dividendYieldPct = countIncome ? (validCompositionYield(row.dividendYieldPct) ? row.dividendYieldPct : null) : 0;
      active.push({ticker,name,stock:row.stock,weight:row.weight,dividendYieldPct,positionKind});
    }
    if (!valid || initial > 0 && !active.length) { rejectDepot(); continue; }
    if (!active.length) continue;
    active.sort((a,b)=>compare(a.ticker,b.ticker)||compare(a.name,b.name)||compare(a.weight,b.weight)||compare(a.dividendYieldPct,b.dividendYieldPct));
    // In Shares mode the UI has already converted position values and the
    // depot's initial total to EUR. Normalize those same weights exactly once.
    const maxWeight = Math.max(...active.map(row=>row.weight));
    const scaledWeight = active.reduce((sum,row)=>sum+row.weight/maxWeight,0);
    if (!finite(scaledWeight) || scaledWeight <= 0) { rejectDepot(); continue; }
    for (const row of active) {
      if (row.dividendYieldPct === null) { reject(kind,entry.id,entry.name); continue; }
      const value = initial * (row.weight/maxWeight/scaledWeight);
      const annualNet = value * (row.dividendYieldPct/100) * netFactor;
      if (!finite(value) || !finite(annualNet)) { reject(row.positionKind,entry.id,entry.name); continue; }
      // Planned positions with no current capital are not current holdings.
      if (value === 0) continue;
      const positionTotals = totals[row.positionKind];
      const previous = positionTotals.get(row.ticker);
      if (previous) {
        previous.value += value;
        previous.annualNet += annualNet;
        // A deterministic representative name also makes reversed depot input
        // order produce the same displayed company name.
        if (compare(row.name,previous.name) < 0) { previous.name=row.name; previous.stock=row.stock; }
      } else positionTotals.set(row.ticker,{ticker:row.ticker,name:row.name,stock:row.stock,value,annualNet});
    }
  }
  for (const kind of kinds) {
    const group = result[kind], positions = [...totals[kind].values()];
    const totalValue = positions.reduce((sum,position)=>sum+position.value,0);
    const annualNet = positions.reduce((sum,position)=>sum+position.annualNet,0);
    if (!finite(totalValue) || !finite(annualNet) || positions.some(position=>!finite(position.value)||!finite(position.annualNet))) reject(kind,'','');
    if (failures[kind].size) {
      const invalid = [...failures[kind]].sort(([a],[b])=>compare(a,b));
      result[kind] = {...group,totalValue:null,annualNet:null,companyCount:0,positions:[],empty:false,
        error:invalid.length === 1 && invalid[0][1] ? 'Check '+invalid[0][1] : 'Check the depots',
        invalidPortfolios:invalid.map(([id])=>id).filter(Boolean)};
      continue;
    }
    group.totalValue=totalValue; group.annualNet=annualNet;
    group.positions=positions.sort((a,b)=>b.value-a.value||compare(a.name,b.name)||compare(a.ticker,b.ticker))
      .map(position=>({...position,allocationPct:totalValue>0?position.value/totalValue*100:0,payoutPct:annualNet>0?position.annualNet/annualNet*100:0}));
    group.companyCount=positions.length;
    group.empty=positions.length===0;
  }
  return result;
}

/* Combine year-end amounts calculated by FutureModel. Cash payouts are not holdings. */
function aggregateProjectedComposition(entries,year) {
  const projected = entries.map(({entry,projection}) => {
    const snapshot = projection?.annualHoldings?.[year];
    const currentValue = snapshot?.portfolio ?? (!projection && !entry.result?.error && entry.currentValue===0 && !entry.rows.length ? 0 : null);
    const stocks = new Map(entry.rows.map(row=>[row.id,row.stock]));
    const rows = (snapshot?.positions || []).map(position => ({
      stock: stocks.get(position.id),
      ticker: position.id,
      name: position.id,
      included: true,
      weight: position.value
    }));
    return {id:entry.id,name:entry.name,dividends:false,currentValue,rows};
  });
  return aggregateComposition(projected,{combine:true}).combined;
}

function compositionLabel(value) {
  return typeof value === 'string' ? value.normalize('NFKC').trim() : '';
}

function compositionPeriodReturn(group, returnPctForStock) {
  if (group.error || group.empty) return null;
  let openingValue = 0;
  for (const {stock,value} of group.positions) {
    const change = returnPctForStock(stock);
    if (!Number.isFinite(change) || change <= -100) return null;
    openingValue += value / (1 + change / 100);
  }
  return openingValue > 0 && Number.isFinite(openingValue)
    ? (group.totalValue / openingValue - 1) * 100 : null;
}

/* Shared breakdown of today's already-converted EUR holdings and net payouts.
 * No prices, forecast values, taxes or company allocations are recomputed. */
function compositionBreakdown(group, labelForPosition, preferredOrder=[]) {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const compare = (a,b) => a === b ? 0 : a < b ? -1 : 1;
  if (!group || group.error || group.empty === true || !Array.isArray(group.positions)
      || !finite(group.totalValue) || group.totalValue < 0 || !finite(group.annualNet) || group.annualNet < 0) return [];
  const sectors = new Map();
  let totalValue=0, totalNet=0;
  for (const [index,position] of group.positions.entries()) {
    if (!position || !finite(position.value) || position.value < 0
        || !finite(position.annualNet) || position.annualNet < 0
        || position.value === 0 && position.annualNet !== 0) return [];
    if (position.value === 0) continue;
    const name = labelForPosition(position);
    const sector = sectors.get(name) || {name,value:0,annualNet:0,companies:new Set()};
    sector.value+=position.value;
    sector.annualNet+=position.annualNet;
    sector.companies.add(compositionLabel(position.ticker).toUpperCase() || 'position:'+index);
    sectors.set(name,sector);
    totalValue+=position.value; totalNet+=position.annualNet;
  }
  const agrees = (actual,expected) => Math.abs(actual-expected) <= 1e-8 + 1e-12*Math.max(Math.abs(actual),Math.abs(expected));
  if (!finite(totalValue) || !finite(totalNet) || !agrees(totalValue,group.totalValue) || !agrees(totalNet,group.annualNet)
      || [...sectors.values()].some(sector=>!finite(sector.value)||!finite(sector.annualNet))) return [];
  const order = new Map();
  if (Array.isArray(preferredOrder)) for (const raw of preferredOrder) {
    const name=compositionLabel(raw);
    if (name && !order.has(name)) order.set(name,order.size);
  }
  return [...sectors.values()]
    .sort((a,b)=>(order.get(a.name)??Infinity)-(order.get(b.name)??Infinity)||b.value-a.value||compare(a.name,b.name))
    .map(sector=>({name:sector.name,value:sector.value,allocationPct:totalValue>0?sector.value/totalValue*100:0,
      annualNet:sector.annualNet,payoutPct:totalNet>0?sector.annualNet/totalNet*100:0,companyCount:sector.companies.size}));
}

function valueCompositionSector(cluster, ticker='') {
  const name=compositionLabel(cluster), symbol=compositionLabel(ticker).toUpperCase();
  if (name === 'Asien & Japan Finanzen') {
    if (symbol === 'D05.SI') return 'Banken';
    if (['8630.T','8725.T','8766.T'].includes(symbol)) return 'Erstversicherer';
    return 'Finanzen';
  }
  // Geography belongs in the separate country chart, not a Value sector label.
  const sector=name.replace(/\s+(?:Vereinigtes Königreich|Großbritannien|Deutschland|Frankreich|Niederlande|Hongkong|Singapur|Australien|Österreich|Schweden|Dänemark|Norwegen|Finnland|Spanien|Italien|Belgien|Schweiz|Kanada|Taiwan|Europa|Asien|Japan|China|USA)$/u,'').trim();
  if (['Big Tech','Semiconducter','Semiconductor','Semiconductors','Cybersecurity','SaaS','Technologie'].includes(sector)) return 'Technologie';
  if (['Erstversicherer','Versicherer'].includes(sector)) return 'Erstversicherer';
  if (sector === 'Integrierte Energie') return 'Energie';
  return sector || 'Sonstige';
}

function compositionSectorName(position, valueSectors=false) {
  return valueSectors ? valueCompositionSector(position?.stock?.cluster,position?.ticker)
    : compositionLabel(position?.stock?.cluster)||'Sonstige';
}

function aggregateCompositionSectors(group, preferredOrder=[], options={}) {
  const valueSectors=options?.valueSectors===true;
  const preferred=Array.isArray(preferredOrder)&&valueSectors ? preferredOrder.flatMap(raw=>{
    const name=compositionLabel(raw);
    return !name ? [] : name==='Asien & Japan Finanzen' ? ['Banken','Erstversicherer','Finanzen'] : [valueCompositionSector(name)];
  }) : preferredOrder;
  const sectorForPosition = options?.sectorForPosition;
  const labelForPosition = typeof sectorForPosition === 'function'
    ? position=>compositionLabel(sectorForPosition(position))||'Sonstige'
    : position=>compositionSectorName(position,valueSectors);
  return compositionBreakdown(group,labelForPosition,preferred);
}

function aggregateCompositionCountries(group, countryResolver) {
  return compositionBreakdown(group, position=>{
    let country;
    try {
      if (typeof countryResolver === 'function') country=countryResolver(position.stock??{ticker:position.ticker},position);
    } catch (_) { /* An unavailable classification stays explicitly unassigned. */ }
    return compositionLabel(country)||'Nicht zugeordnet';
  });
}
if (typeof window !== 'undefined') {
  window.aggregateComposition=aggregateComposition;
  window.compositionIsLowYieldShare=compositionIsLowYieldShare;
  window.aggregateProjectedComposition=aggregateProjectedComposition;
  window.compositionPeriodReturn=compositionPeriodReturn;
  window.aggregateCompositionSectors=aggregateCompositionSectors;
  window.aggregateCompositionCountries=aggregateCompositionCountries;
  window.compositionSectorName=compositionSectorName;
}
if (typeof module !== 'undefined') module.exports={aggregateComposition,compositionIsLowYieldShare,aggregateProjectedComposition,compositionPeriodReturn,aggregateCompositionSectors,aggregateCompositionCountries,compositionSectorName};
