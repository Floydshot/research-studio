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

  function quote(stock, lookup) {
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
    return {...input,currency:'EUR',
      periods:Object.fromEntries(Object.entries(input.periods || {}).map(([key,row]) => [key,period(row,input.currency,lookup)])),
      available_history: input.available_history
        ? {...period(input.available_history,input.currency,lookup),currency:'EUR'} : input.available_history};
  }

  const model={source,parseHistory,rates,quote,period,historyInEuro};
  if (typeof module!=='undefined') module.exports=model;
  else window.TreehouseEurMarket=Object.freeze(model);
})();
