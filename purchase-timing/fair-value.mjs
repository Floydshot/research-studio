const DAY = 864e5;
const MINIMUM_SESSIONS = 252;
const time = date => Date.parse(date+'T00:00:00Z');

function fiveYearsEarlier(date) {
  const year=Number(date.slice(0,4))-5;
  const earlier=year+date.slice(4);
  return new Date(time(earlier)).toISOString().slice(0,10)===earlier ? earlier : year+'-02-28';
}

function median(values) {
  const sorted=values.toSorted((a,b)=>a-b);
  const mid=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
}

export function fairValueRows(snapshot, filing, fxByDate, sentiment) {
  const quarters=filing?.quarters ?? [];
  const history=[];
  let earningsIndex=0, historyStart=0;
  return snapshot.rows.map(([date,close])=>{
    const [fear,mood]=sentiment.get(date) ?? [];
    while(quarters[earningsIndex]?.[1]<date) earningsIndex++;
    const latest=quarters.slice(Math.max(0,earningsIndex-4),earningsIndex);
    const knownThrough=latest.at(-1)?.[1];
    const eps=latest.length===4 && time(date)-time(knownThrough)<=155*DAY && latest.every(([end],i)=>
      !i || (time(end)-time(latest[i-1][0]))/DAY>=75 && (time(end)-time(latest[i-1][0]))/DAY<=105
    ) ? latest.reduce((sum,row)=>sum+row[2],0) : null;
    const fx=fxByDate.get(date) ?? null;
    const threshold=fiveYearsEarlier(date);
    while(historyStart<history.length && history[historyStart][0]<threshold) historyStart++;
    const count=history.length-historyStart;
    const reference=Number.isFinite(eps) && eps>0 && fx>0 && count>=MINIMUM_SESSIONS
      ? median(history.slice(historyStart).map(row=>row[1])) : null;
    const fair=reference===null ? null : Number((eps*reference/fx).toFixed(6));
    if(eps>0 && fx>0) history.push([date,close*fx/eps]);
    return [date,close,fear ?? null,mood ?? null,fx,eps,reference,fair,knownThrough ?? null,count,
      reference===null ? null : history[historyStart]?.[0]];
  });
}
