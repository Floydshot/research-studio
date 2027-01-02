import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readdir, readFile} from 'node:fs/promises';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createContext, runInContext} from 'node:vm';
import {serveEarningsPdf} from '../server/earnings-documents.mjs';

// Run the generated route, replacing only the Cloudflare-only module wiring.
execFileSync(process.execPath, [fileURLToPath(new URL('./build-worker.mjs', import.meta.url))]);
const generated = await readFile(new URL('../dist/worker.mjs', import.meta.url), 'utf8');
const declarations = generated.search(/^const /m);
assert.ok(declarations >= 0);
const context = createContext({ URL, Response, serveEarningsPdf });
const worker = runInContext(
  generated.slice(declarations).replace(/^export default \{/m, 'const worker = {') + '\nworker;',
  context
);
const sources = runInContext('EARNINGS_PDF_SOURCES', context);
const archiveDir = new URL('../public/research/earnings-pdf/', import.meta.url);
const archives = new Set(await readdir(archiveDir));
const filename = path => path.split('/').at(-1);
const [tsmcPath, tsmcSource] = Object.entries(sources).find(([, source]) =>
  new URL(source).hostname === 'investor.tsmc.com' && decodeURIComponent(source).includes('3Q26 Presentation'));
const [unarchivedPath, unarchivedSource] = Object.entries(sources).find(([path]) => !archives.has(filename(path)));
const bundled = await readFile(new URL(filename(tsmcPath), archiveDir));
const upstreamPdf = '%PDF-mock upstream';
const pdfHeaders = { 'Content-Type': 'application/pdf' };

function fixture(t, assetResponse) {
  const assets = [], upstream = [];
  t.mock.method(globalThis, 'fetch', async address => {
    upstream.push(address);
    return new Response(upstreamPdf, { headers: pdfHeaders });
  });
  const env = { ASSETS: { async fetch(request) {
    assets.push(new URL(request.url).pathname);
    return assetResponse();
  } } };
  const request = path => worker.fetch(new Request('https://treehouse.example' + path), env, {});
  return { assets, upstream, request };
}

test('The same-origin TSMC presentation uses the bundled bytes without contacting the issuer', async t => {
  const { assets, upstream, request } = fixture(t, () => new Response(bundled, { headers: pdfHeaders }));
  const response = await request(tsmcPath);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bundled);
  assert.deepEqual(assets, [tsmcPath]);
  assert.deepEqual(upstream, []);
});

test('An unarchived issuer document uses the verified upstream PDF route', async t => {
  const { assets, upstream, request } = fixture(t, () => new Response(null, { status: 404 }));
  const response = await request(unarchivedPath);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), upstreamPdf);
  assert.deepEqual(assets, []);
  assert.deepEqual(upstream, [unarchivedSource]);
});

test('A missing bundled asset falls back to its verified upstream source', async t => {
  const { assets, upstream, request } = fixture(t, () => new Response(null, { status: 404 }));
  const response = await request(tsmcPath);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), upstreamPdf);
  assert.deepEqual(assets, [tsmcPath]);
  assert.deepEqual(upstream, [tsmcSource]);
});
