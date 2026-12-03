/* オフライン用 Service Worker。
   公開版（tools/make_dist.py で作る dist/）を一度開くと、サイトの全ファイルをブラウザに保存し、
   以降はネットが切れても保存したものから表示する。動画のシーク（Range）にも対応。
   VERSION と FILES は make_dist.py が書き込む（このリポジトリのままでは 'dev' で、何も保存しない）。 */
const VERSION = 'dev';
const FILES = [];
const CACHE = 'arte-slides-' + VERSION;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  if (VERSION === 'dev') return;
  e.waitUntil(precache());
});

async function precache(report) {
  const cache = await caches.open(CACHE);
  let done = 0, bytes = 0;
  for (const f of FILES) {
    const url = new URL(f, self.registration.scope).href;
    if (!(await cache.match(url))) {
      try {
        // …/index.html は Cloudflare が …/ へ転送するので、最初から …/ を取りに行く
        const res = await fetch(url.replace(/index\.html$/, ''), { cache: 'reload' });
        if (res.ok) { bytes += +(res.headers.get('content-length') || 0); await cache.put(url, await plain(res)); }
      } catch (err) { /* 1つ失敗しても続ける（開いたときにもう一度試す） */ }
    }
    done++;
    if (report && (done % 20 === 0 || done === FILES.length)) report({ done, total: FILES.length });
  }
}

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('arte-slides-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  const d = e.data || {};
  const reply = (m) => e.source && e.source.postMessage(m);
  if (d.type === 'status') status().then((s) => reply(Object.assign({ type: 'offline-status' }, s)));
  if (d.type === 'precache') precache((p) => reply(Object.assign({ type: 'offline-progress' }, p)))
    .then(() => status()).then((s) => reply(Object.assign({ type: 'offline-status' }, s)));
});

async function status() {
  if (VERSION === 'dev') return { version: VERSION, saved: 0, total: 0 };
  const cache = await caches.open(CACHE);
  let saved = 0;
  for (const f of FILES) if (await cache.match(new URL(f, self.registration.scope).href)) saved++;
  return { version: VERSION, saved, total: FILES.length };
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || VERSION === 'dev') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(respond(req, url));
});

async function respond(req, url) {
  const cache = await caches.open(CACHE);
  const key = url.origin + url.pathname;              // ?mode=preview などは無視
  let hit = await cache.match(key);
  if (!hit && key.endsWith('/')) hit = await cache.match(key + 'index.html');
  if (hit) {
    if (hit.redirected) hit = await plain(hit);       // 古い保存分の救済
    const range = req.headers.get('range');
    return range ? sliceRange(hit, range) : hit;
  }
  // 保存していないもの：ネットから取って保存しておく
  try {
    const res = await fetch(req);
    if (res.ok && res.status === 200 && !req.headers.get('range')) cache.put(key, await plain(res.clone()));
    return res;
  } catch (err) {
    return new Response('オフラインで、このファイルは保存されていません: ' + url.pathname, { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

// 転送を経た応答（redirected）はページとして返すと ERR_FAILED になるので、中身だけの応答に作り直す
async function plain(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function sliceRange(res, range) {
  const buf = await res.arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = 0, end = buf.byteLength - 1;
  if (m) {
    if (m[1] !== '') start = +m[1];
    if (m[2] !== '') end = Math.min(+m[2], end);
    if (m[1] === '' && m[2] !== '') { start = buf.byteLength - +m[2]; end = buf.byteLength - 1; }
  }
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${buf.byteLength}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}
