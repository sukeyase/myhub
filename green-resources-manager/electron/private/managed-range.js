const { BLOCK_SIZE } = require('./managed-media');

function safeNumber(digits) {
  if (!digits) return null;
  // A larger valid decimal is still useful for suffix and endpoint clamping.
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : Infinity;
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || !size) return null;
  const first = safeNumber(match[1]);
  const last = safeNumber(match[2]);
  if (first === null) return last ? { start: Math.max(0, size - last), end: size - 1 } : null;
  if (first >= size || (last !== null && last < first)) return null;
  return { start: first, end: last === null ? size - 1 : Math.min(last, size - 1) };
}

function mediaType(value) {
  return typeof value === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(value)
    ? value
    : 'application/octet-stream';
}

function createManagedRange({ media }) {
  return async function serve(request, handle) {
    const headers = new Headers({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    });
    const stop = new AbortController();
    const signal = AbortSignal.any([request.signal, stop.signal]);
    let readable;
    try {
      readable = media.openHandle(handle, signal);
    } catch {
      return new Response(null, { status: 404, headers });
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      headers.set('Allow', 'GET, HEAD');
      return new Response(null, { status: 405, headers });
    }
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Content-Type', mediaType(readable.contentType));
    const range = request.method === 'GET' ? request.headers.get('Range') : null;
    const extent = range === null ? { start: 0, end: readable.size - 1 } : parseRange(range, readable.size);
    if (!extent) {
      headers.set('Content-Range', `bytes */${readable.size}`);
      return new Response(null, { status: 416, headers });
    }
    const status = range === null ? 200 : 206;
    if (status === 206) headers.set('Content-Range', `bytes ${extent.start}-${extent.end}/${readable.size}`);
    headers.set('Content-Length', String(extent.end - extent.start + 1));
    if (request.method === 'HEAD' || !readable.size) return new Response(null, { status, headers });

    const lifetime = AbortSignal.any([signal, readable.signal]);
    let cursor = extent.start;
    let onAbort;
    function cleanup() {
      lifetime.removeEventListener('abort', onAbort);
    }
    const body = new ReadableStream({
      start(controller) {
        onAbort = () => {
          cleanup();
          controller.error(new Error('PRIVATE_LOCKED'));
        };
        lifetime.addEventListener('abort', onAbort, { once: true });
        if (lifetime.aborted) onAbort();
      },
      async pull(controller) {
        let plain;
        try {
          readable.check();
          const index = Math.floor(cursor / BLOCK_SIZE);
          const start = cursor % BLOCK_SIZE;
          plain = await readable.readBlock(index);
          readable.check();
          const length = Math.min(plain.length - start, extent.end - cursor + 1);
          controller.enqueue(Uint8Array.from(plain.subarray(start, start + length)));
          cursor += length;
          if (cursor > extent.end) {
            cleanup();
            controller.close();
          }
        } catch (error) {
          cleanup();
          controller.error(error);
        } finally {
          plain?.fill(0);
        }
      },
      cancel() {
        cleanup();
        stop.abort();
      },
    }, { highWaterMark: 0 });
    return new Response(body, { status, headers });
  };
}

module.exports = { createManagedRange };
