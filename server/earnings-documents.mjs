const pdfPath = '/research/earnings-pdf/';
const maxBytes = 64 * 1024 * 1024;

function officialUrl(address) {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

// Only build-time issuer links are eligible. The request never supplies an upstream URL.
export function createEarningsDocuments(filings, curated, documentId) {
  const sources = {};
  const listings = {};
  const paths = new Map();
  function add(documents, {url: address, periodEnd, kind, title, sourcePage, directOnly, providerPeriodEnd, format, explicit = false}) {
    const url = officialUrl(address);
    if (!url || (!explicit && !/\.pdf$/i.test(url.pathname))) return;
    if (documents.some(document => document.url === url.href)) return;
    const external = directOnly === true || format === 'html';
    if (!external && !paths.has(url.href)) {
      const path = pdfPath + documentId(url.href) + '.pdf';
      paths.set(url.href, path);
      sources[path] = url.href;
    }
    documents.push({url: url.href, readerUrl: external ? undefined : paths.get(url.href),
      periodEnd, kind, title, format, sourcePage: officialUrl(sourcePage)?.href, directOnly: external || undefined,
      providerPeriodEnd: /^\d{4}-\d{2}-\d{2}$/.test(providerPeriodEnd ?? '') ? providerPeriodEnd : undefined});
  }
  for (const filing of filings) {
    if (filing.fund) continue;
    const documents = [];
    for (const entry of curated[filing.ticker] ?? []) {
      if (!officialUrl(entry.url) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.periodEnd) ||
          !['presentation', 'annual', 'report', 'supplement'].includes(entry.kind) || !entry.title?.trim()) {
        throw new Error('Invalid earnings document for ' + filing.ticker);
      }
      add(documents, {...entry, explicit: true});
    }
    for (const row of [...(filing.annual ?? [])].reverse()) {
      const pathname = officialUrl(row.sourceUrl)?.pathname ?? '';
      if (/\bagm\b|invitation/i.test(pathname)) continue;
      const kind = /press[-_ ]?release|earnings[-_ ]?release/i.test(pathname) ? 'report' : 'annual';
      add(documents, {url: row.sourceUrl, periodEnd: row.periodEnd, kind});
    }
    for (const row of [...(filing.quarters ?? [])].reverse()) {
      const source = row.sourceUrl;
      const isPresentation = /presentation/i.test(officialUrl(source)?.pathname.split('/').at(-1) ?? '');
      add(documents, {url: source, periodEnd: row.periodEnd, kind: isPresentation ? 'presentation' : 'report'});
    }
    for (const row of filing.sources ?? []) {
      const title = row.label ?? row.title ?? '';
      if (!/geschäftsbericht|annual report|konzernabschluss|zwischenbericht|quartalsmitteilung|halbjahresbericht|ergebnisbericht/i.test(title)) continue;
      const kind = /geschäftsbericht|annual report/i.test(title) ? 'annual' : 'report';
      add(documents, {url: row.url, kind, title});
    }
    if (documents.length) listings[filing.ticker] = documents;
  }
  for (const ticker of Object.keys(curated)) {
    if (!listings[ticker]) throw new Error('Missing earnings document listing: ' + ticker);
  }
  return {listings, sources};
}

export async function serveEarningsPdf(request, address) {
  const unavailable = () => new Response('PDF vorübergehend nicht verfügbar.', {
    status: 502, headers: {'Cache-Control': 'no-store'}
  });
  const signal = AbortSignal.timeout(25000);
  const source = new URL(address);
  let url = source;
  let upstream;
  for (let redirects = 0; redirects < 4; redirects++) {
    upstream = await fetch(url.href, {
      method: 'GET', redirect: 'manual', signal,
      headers: {Accept: 'application/pdf, application/octet-stream'},
      cf: {cacheEverything: true, cacheTtlByStatus: {'200': 86400, '300-599': 0}}
    });
    if (upstream.status < 300 || upstream.status >= 400) break;
    const location = upstream.headers.get('Location');
    await upstream.body?.cancel();
    if (!location) return unavailable();
    const next = officialUrl(new URL(location, url).href);
    if (next?.origin !== source.origin) return unavailable();
    url = next;
  }
  const bytes = Number(upstream.headers.get('Content-Length'));
  const type = upstream.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if (upstream.status !== 200 || !upstream.body || bytes > maxBytes ||
      !['application/pdf', 'application/octet-stream', 'binary/octet-stream'].includes(type)) {
    await upstream.body?.cancel();
    return unavailable();
  }

  const reader = upstream.body.getReader();
  const firstChunks = [];
  let total = 0;
  while (total < 5) {
    const {value, done} = await reader.read();
    if (done) return unavailable();
    firstChunks.push(value);
    total += value.byteLength;
  }
  const signature = firstChunks.flatMap(chunk => [...chunk.subarray(0, 5)]).slice(0, 5);
  if (String.fromCharCode(...signature) !== '%PDF-' || total > maxBytes) {
    await reader.cancel();
    return unavailable();
  }

  const headers = {
    'Content-Type': 'application/pdf',
    'Cache-Control': 'public, max-age=86400',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'; sandbox",
    'X-Content-Type-Options': 'nosniff'
  };
  if (request.method === 'HEAD') {
    await reader.cancel();
    return new Response(null, {headers});
  }
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of firstChunks) controller.enqueue(chunk);
    },
    async pull(controller) {
      const {value, done} = await reader.read();
      if (done) return controller.close();
      total += value.byteLength;
      if (total > maxBytes) {
        controller.error(new Error('PDF exceeds size limit'));
        await reader.cancel();
        return;
      }
      controller.enqueue(value);
    },
    cancel: reason => reader.cancel(reason)
  });
  return new Response(body, {headers});
}
