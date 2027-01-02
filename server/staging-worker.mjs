import studio from '../dist/worker.mjs';

export { ProjectPasswordVerifier } from '../dist/worker.mjs';

const encoder = new TextEncoder();
const cookieName = '__Host-treehouse-preview';
const sessionSeconds = 12 * 60 * 60;
const loginPath = '/_preview/login';
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };

function equal(first, second) {
  const actual = encoder.encode(first);
  const expected = encoder.encode(second);
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

async function signature(password, expires) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${cookieName}:${expires}`)));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function hasSession(request, password) {
  const cookie = (request.headers.get('Cookie') ?? '').split(';').map(pair => pair.trim())
    .find(pair => pair.startsWith(cookieName + '='));
  const match = cookie?.slice(cookieName.length + 1).match(/^(\d{10})\.([A-Za-z0-9_-]{43})$/);
  if (!match || Number(match[1]) <= Date.now() / 1000) return false;
  return equal(match[2], await signature(password, match[1]));
}

function loginPage(next, failed = false) {
  return new Response(`<!doctype html><html lang="de"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Treehouse-Vorschau</title><style>
    :root{color-scheme:dark;font:16px/1.5 system-ui,sans-serif;background:#181818;color:#f5f5f5}
    *{box-sizing:border-box}body{display:grid;min-height:100svh;place-items:center;margin:0;padding:24px}
    main{width:min(100%,360px)}h1{font-size:1.55rem;font-weight:600;margin:0 0 24px}
    label,input{display:block;width:100%}input,button{font:inherit;border:1px solid #ffffff3d;border-radius:6px;padding:10px 12px}
    input{background:#ffffff10;color:inherit;margin:5px 0 14px}button{background:#bce6c6;color:#17221a;cursor:pointer}
    :focus-visible{outline:2px solid #bce6c6;outline-offset:3px}p{color:#c6c6c6;margin:14px 0 0}[role=alert]{color:#ffb6b9}
    </style><main><h1>Treehouse-Vorschau</h1>
    <form method="post" action="${loginPath}?next=${encodeURIComponent(next)}">
      <label for="preview-password">Vorschau-Passwort</label>
      <input id="preview-password" name="password" type="password" autocomplete="current-password" aria-describedby="preview-password-hint" maxlength="128" required>
      <button>Vorschau öffnen</button>
      ${failed ? '<p role="alert">Hier brauchst du das Vorschau-Passwort aus deiner Zugangsdatei.</p>' : ''}
    </form><p id="preview-password-hint">Das Vorschau-Passwort steht in deiner Zugangsdatei. Die <strong>0000</strong> ist der PIN für <strong>Budenheim</strong> unter <strong>Members</strong>.</p></main></html>`, {
    status: failed ? 401 : 200,
    headers: {
      ...privateHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'same-origin'
    }
  });
}

async function signIn(request, url, password) {
  const candidate = url.searchParams.get('next') ?? '/';
  const next = /^\/(?![/\\])/.test(candidate) && new URL(candidate, url).origin === url.origin ? candidate : '/';
  if (request.method === 'GET') return loginPage(next);
  if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) {
    return new Response('Forbidden', { status: 403, headers: privateHeaders });
  }
  if (Number(request.headers.get('Content-Length')) > 2048) return loginPage(next, true);
  const submitted = new URLSearchParams(await request.text()).get('password')?.trim() ?? '';
  if (!equal(submitted, password)) return loginPage(next, true);
  const expires = String(Math.floor(Date.now() / 1000) + sessionSeconds);
  const token = `${expires}.${await signature(password, expires)}`;
  return new Response(null, {
    status: 303,
    headers: {
      ...privateHeaders,
      'Location': new URL(next, url).href,
      'Set-Cookie': `${cookieName}=${token}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Lax`
    }
  });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url, 308);
    }
    if (!env.PREVIEW_PASSWORD) return new Response('Preview unavailable', { status: 503, headers: privateHeaders });
    if (url.pathname === loginPath) return signIn(request, url, env.PREVIEW_PASSWORD);
    if (!await hasSession(request, env.PREVIEW_PASSWORD)) {
      const page = /^\/(?:$|(?:index|landing)\.html$|forest$|our-firm(?:\/.*)?$)/.test(url.pathname);
      if (request.method === 'GET' && page) return loginPage(url.pathname + url.search);
      return new Response('Treehouse preview sign-in required', { status: 401, headers: privateHeaders });
    }

    const headers = new Headers(request.headers);
    headers.delete('Authorization');
    const studioRequest = new Request(request, { headers });
    const response = await studio.fetch(studioRequest, env, context);
    const assetFallback = response.status === 404 && ['GET', 'HEAD'].includes(request.method) && !url.pathname.startsWith('/api/');
    const result = assetFallback ? await env.ASSETS.fetch(studioRequest) : response;
    const guarded = new Response(result.body, result);
    for (const [name, value] of Object.entries(privateHeaders)) guarded.headers.set(name, value);
    return guarded;
  }
};
