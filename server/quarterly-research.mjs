import {serveEarningsPdf} from './earnings-documents.mjs';

const pages = 'https://floydshot.github.io/research-studio/research-quarterly/';
const ticker = '[A-Z0-9][A-Z0-9.-]{0,20}';
const reportPath = new RegExp(`^/research/quarterly/(index|${ticker})\\.json$`);
const logoPath = new RegExp(`^/research/quarterly/(logo/${ticker}\\.(png|ico|webp|jpg|gif))$`);
const pdfPath = new RegExp(`^/research/quarterly-pdf/(${ticker})/([a-f0-9]{24})\\.pdf$`);
const allowDocumentCDN = /^(?:s\d+\.q4(?:cdn|inc)\.com|d1io3yog0oux5\.cloudfront\.net)$/;
const imageTypes = {png:'image/png',ico:'image/x-icon',webp:'image/webp',jpg:'image/jpeg',gif:'image/gif'};
const jsonHeaders = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=60','X-Content-Type-Options':'nosniff'};

function upstream(path, accept) {
  const url = new URL(path,pages);
  if (accept==='application/json') {
    // Refresh the GitHub CDN cache independently from any financial reporting date.
    url.searchParams.set('window',String(Math.floor(Date.now()/60000)));
  }
  return fetch(url.href,{redirect:'manual',headers:{Accept:accept},signal:AbortSignal.timeout(4000),
    cf:{cacheTtlByStatus:{'200':60,'300-599':0}}});
}

async function json(response,key) {
  if (!response?.ok || !response.body) return null;
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length>512000) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const data = JSON.parse(await new Response(new Blob(chunks)).text());
    if (data?.version!==1) return null;
    if (key==='index' && Array.isArray(data.stocks) && data.stocks.length<=5000 && Number.isFinite(Date.parse(data.checkedAt))) return data;
    return key!=='index' && data.ticker===key ? data : null;
  } catch { return null; }
}

const dated = (data,key) => Date.parse(data?.[key==='index' ? 'checkedAt' : 'calendarCheckedAt'] ?? '');
async function readRecord(key, origin, assets) {
  const [feed,archive] = await Promise.all([
    upstream(key+'.json','application/json').then(async response=>({status:response.status,data:await json(response,key)}))
      .catch(()=>({status:'unavailable',data:null})),
    assets?.fetch(new Request(origin+'/research/quarterly/'+key+'.json')).then(response=>json(response,key)).catch(()=>null),
  ]);
  if (feed.data && (!archive || dated(feed.data,key)>=dated(archive,key))) return {data:feed.data,source:'pages',feedStatus:feed.status};
  return archive ? {data:archive,source:'release',feedStatus:feed.status} : null;
}

function publicHttps(address) {
  try {
    const url = new URL(address);
    if (url.protocol==='https:' && !url.username && !url.password && !url.port &&
        /^[a-z0-9.-]+\.[a-z]{2,20}$/.test(url.hostname)) return url;
  } catch { /* Invalid document address. */ }
  return null;
}

async function boundPdf(report,ticker,id) {
  const record = report?.quarterlyDocuments?.find(item=>item.format==='pdf' &&
    item.readerUrl===`/research/quarterly-pdf/${ticker}/${id}.pdf`);
  const url = publicHttps(record?.url), source = publicHttps(record?.sourcePage);
  if (!url || !source || !/^\d{4}-\d{2}-\d{2}$/.test(record.periodEnd) ||
      (url.hostname!==source.hostname && !allowDocumentCDN.test(url.hostname))) return null;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(record.url)));
  const expected = [...hash.slice(0,12)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  return expected===id ? url.href : null;
}

function unavailable(status=404) {
  return new Response('Research-Quelle nicht verfügbar.',{status,headers:{'Cache-Control':'no-store'}});
}

export async function serveQuarterlyResearch(request, assets) {
  const {pathname,origin} = new URL(request.url);
  const isHead = request.method==='HEAD';
  const report = reportPath.exec(pathname);
  if (report) {
    const record = await readRecord(report[1],origin,assets);
    return record ? new Response(isHead ? null : JSON.stringify(record.data),
      {headers:{...jsonHeaders,'X-Research-Snapshot':record.source,'X-Research-Feed-Status':String(record.feedStatus)}}) : unavailable();
  }
  const logo = logoPath.exec(pathname);
  if (logo) {
    const local = await assets?.fetch(new Request(origin+pathname,{method:request.method}));
    if (local?.ok) return local;
    const type = imageTypes[logo[2]];
    try {
      const image = await upstream(logo[1],type);
      if (!image.ok || !image.body || (image.headers.get('Content-Type') ?? '').startsWith('text/') ||
          Number(image.headers.get('Content-Length'))>180000) return unavailable();
      if (isHead) await image.body.cancel();
      return new Response(isHead ? null : image.body,{headers:{...jsonHeaders,'Content-Type':type}});
    } catch { return unavailable(503); }
  }
  const pdf = pdfPath.exec(pathname);
  if (pdf) {
    const record = await readRecord(pdf[1],origin,assets);
    const source = await boundPdf(record?.data,pdf[1],pdf[2]);
    if (!source) return unavailable();
    try { return await serveEarningsPdf(request,source); }
    catch { return unavailable(502); }
  }
  return null;
}
