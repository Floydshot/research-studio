'use strict';

(() => {
  const dayMs = 86400000;
  const source = 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html';
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  const positive = value => Number.isFinite(value) && value > 0;

  function parseHistory(xml, currencies) {
    return Array.from(new DOMParser().parseFromString(xml,'application/xml').querySelectorAll('Cube[time]'), day => [
      day.getAttribute('time'),
      ...currencies.map(currency => Number(day.querySelector('Cube[currency="'+currency+'"]')?.getAttribute('rate')) || null)
    ]);
  }

  function rates(history, latest, extra = []) {
    const {currencies = [], rows = []} = history || {};
    const byDate = new Map([...rows,...extra].map(([day,...values]) => [day,Object.fromEntries(currencies.map((currency,index) => [currency,values[index]]))]));
    if (latest?.base==='EUR' && Number.isFinite(date(latest.as_of))) {
      byDate.set(latest.as_of,{...byDate.get(latest.as_of),...latest.rates});
    }
    const lastDate = [...byDate.keys()].sort().at(-1);
    return (currency,day) => {
      if (currency==='EUR') return {rate:1};
      const stamp=date(day);
      if (!Number.isFinite(stamp)) return null;
      const start=Math.min(stamp,date(lastDate));
      for (let time=start; time>=stamp-4*dayMs; time-=dayMs) {
        const as_of=new Date(time).toISOString().slice(0,10), rate=byDate.get(as_of)?.[currency];
        if (positive(rate)) return {rate,as_of,source_url:source};
      }
      return null;
    };
  }

  function listingQuote(stock, now=Date.now()) {
    const listing=stock?.eur_quote;
    if (listing?.currency!=='EUR' || !positive(listing.price) || typeof listing.symbol!=='string' || !listing.symbol.trim()
        || !Number.isFinite(Date.parse(listing.as_of)) || Date.parse(listing.as_of)>now
        || !Number.isFinite(Date.parse(listing.retrieved_at)) || Date.parse(listing.retrieved_at)>now
        || stock.isin && listing.isin && stock.isin!==listing.isin) return null;
    return listing;
  }

  function listingHistory(stock, now=Date.now()) {
    const listing=listingQuote(stock,now), history=stock?.eur_price_history;
    if (!listing || history?.currency!=='EUR' || history.symbol!==listing.symbol || !Array.isArray(history.rows)) return [];
    const through=new Date(now).toISOString().slice(0,10), rows=new Map();
    for (const row of history.rows) {
      if (!Number.isFinite(date(row?.date)) || new Date(date(row.date)).toISOString().slice(0,10)!==row.date
          || row.date>through || !positive(row.close)) continue;
      rows.set(row.date,{date:row.date,close:row.close,quoteSymbol:listing.symbol,quoteCurrency:'EUR'});
    }
    return [...rows.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }

  function quote(stock, lookup) {
    const listing=listingQuote(stock);
    if (listing) {
      const day=listing.as_of.slice(0,10);
      // The listing price is already EUR. Keep the native-currency FX rate
      // separate for dividends and projections; it is not the price converter.
      return {date:day,value:listing.price,fx:lookup(stock.currency,day),eurQuote:listing};
    }
    const intraday=stock.intraday_quote;
    if (intraday?.currency===stock.currency && positive(intraday.price) &&
        Date.parse(intraday.as_of)<=Date.now() && Date.parse(intraday.retrieved_at)<=Date.now()) {
      const day=intraday.as_of.slice(0,10), fx=lookup(stock.currency,day);
      if (fx) return {date:day,value:intraday.price/fx.rate,fx,intraday};
    }
    const day=stock.as_of?.slice(0,10);
    const fx=lookup(stock.currency,day);
    return positive(stock.price) && fx ? {date:day,value:stock.price/fx.rate,fx} : null;
  }

  function period(input, currency, lookup) {
    if (!input || !Number.isFinite(input.value) || input.value < -100) return input;
    if (currency==='EUR') return input;
    const start=lookup(currency,input.start), end=lookup(currency,input.end);
    const days=(date(input.end)-date(input.start))/dayMs;
    if (!start || !end || !(days>0)) return {
      ...input,value:null,reason:'Verified ECB exchange rates are unavailable for this period.'
    };
    // Reinvested distributions are converted at the same rate as the shares
    // bought with them. Only the two FX endpoints change the wealth factor.
    const currencyFactor=Math.log(start.rate/end.rate)*(input.annualized ? 365.2425/days : 1);
    const value=Math.expm1(Math.log1p(input.value/100)+currencyFactor)*100;
    return {...input,value,fxStart:start.as_of,fxEnd:end.as_of};
  }

  function historyInEuro(input, lookup) {
    if (!input || !input.currency || input.currency==='EUR') return input;
    const periods = Object.fromEntries(Object.entries(input.periods || {}).map(([key,row]) => [key,period(row,input.currency,lookup)]));
    const covered = input.eur_covered_all;
    const available = input.available_history
      ? {...period(input.available_history,input.currency,lookup),currency:'EUR'} : input.available_history;
    if (periods.all?.value === null && covered?.end === input.as_of && covered?.start >= '1999-01-04' &&
        input.since < covered.start && Number.isFinite(covered.value) && covered.value > -100 &&
        covered.annualized === ((date(covered.end) - date(covered.start))/dayMs >= 365.2425) &&
        !(input.quality_notes || []).some(note => note.date > covered.start && note.date <= covered.end)) {
      const converted = period(covered,input.currency,lookup);
      if (Number.isFinite(converted.value)) {
        periods.all = {...converted,limitedToEcbHistory:true};
        return {...input,currency:'EUR',since:covered.start,periods,available_history:available};
      }
    }
    return {...input,currency:'EUR',periods,available_history:available};
  }

  const model={source,parseHistory,rates,listingQuote,listingHistory,quote,period,historyInEuro};
  if (typeof module!=='undefined') module.exports=model;
  else window.TreehouseEurMarket=Object.freeze(model);
})();
