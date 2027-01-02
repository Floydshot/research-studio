import studio from '../dist/worker.mjs';

export { ProjectPasswordVerifier } from '../dist/worker.mjs';

const encoder = new TextEncoder();
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url, 308);
    }
    if (!env.PREVIEW_PASSWORD) return new Response('Preview unavailable', { status: 503, headers: privateHeaders });
    const expected = encoder.encode(`Basic ${btoa(`preview:${env.PREVIEW_PASSWORD}`)}`);
    const authorization = encoder.encode(request.headers.get('Authorization') ?? '');
    if (authorization.length !== expected.length || !crypto.subtle.timingSafeEqual(authorization, expected)) {
      return new Response('Treehouse preview sign-in required', {
        status: 401,
        headers: { ...privateHeaders, 'WWW-Authenticate': 'Basic realm="Treehouse Preview", charset="UTF-8"' }
      });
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
