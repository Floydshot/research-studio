export async function serveFirmVideo(request, assets, totalBytes) {
  // Workers Static Assets sends the whole file for Range requests. Safari
  // uses partial responses to load and seek within MP4 videos.
  const asset = await assets.fetch(new Request(request.url, {method: request.method}));
  if (!asset.ok) return asset;

  const headers = new Headers(asset.headers);
  headers.set('Content-Type', 'video/mp4');
  headers.set('Content-Length', String(totalBytes));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('X-Content-Type-Options', 'nosniff');
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '');
  const ifRange = request.headers.get('If-Range');
  if (request.method === 'HEAD' || !range || (!range[1] && !range[2]) ||
      (ifRange && ifRange !== headers.get('ETag') && ifRange !== headers.get('Last-Modified'))) {
    return new Response(asset.body, {headers});
  }

  const first = range[1] ? Number(range[1]) : Math.max(0, totalBytes - Number(range[2]));
  const last = range[1] && range[2] ? Math.min(Number(range[2]), totalBytes - 1) : totalBytes - 1;
  if (first > last) {
    await asset.body.cancel();
    headers.set('Content-Range', `bytes */${totalBytes}`);
    headers.set('Content-Length', '0');
    return new Response(null, {status: 416, headers});
  }

  headers.set('Content-Range', `bytes ${first}-${last}/${totalBytes}`);
  const length = last - first + 1;
  headers.set('Content-Length', String(length));
  const reader = asset.body.getReader();
  let offset = 0;
  const body = new ReadableStream({
    async pull(controller) {
      while (true) {
        const {value, done} = await reader.read();
        if (done) {
          controller.error(new Error('Incomplete video asset'));
          return;
        }
        const start = offset;
        offset += value.byteLength;
        if (offset <= first) continue;

        controller.enqueue(value.subarray(Math.max(0, first - start), last + 1 - start));
        if (offset > last) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel(reason) { return reader.cancel(reason); }
  });
  return new Response(body.pipeThrough(new FixedLengthStream(length)), {status: 206, headers});
}
