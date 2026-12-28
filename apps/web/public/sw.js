/* global self, caches, URL, location, fetch, setTimeout, Headers, Response */

// Two caches keep app code deploy-specific while durable art survives deploys. Two more belong to others: the
// prototype's, and the games' files (packages/host/src/asset-cas.ts), which no deploy of the app may throw away.
const BUILD = '__BUILD__',
  CACHE = 'ogm-' + BUILD,
  ASSETS = 'ogm-assets',
  OTHERS = /^ogm-(?:cas|proto)-/;

// Safari's storage sometimes never answers, and a page that waited for it stayed empty. After two seconds the network
// serves everything, until the storage answers again.
const SILENCE_MS = 2_000;
let silent = false;
const stored = (ask) => {
  if (silent) return Promise.resolve(undefined);
  const answer = ask();
  let waiting = true;
  const done = () => (waiting = silent = false);
  answer.then(done, done);
  const limit = new Promise((resolve) => setTimeout(resolve, SILENCE_MS)).then(() => {
    if (waiting) silent = true;
  });
  return Promise.race([answer.catch(() => undefined), limit]);
};

// A ranged read of a stored file (#4524): the durable cache holds whole files, so the asked bytes are cut from one. A
// form this does not read (several ranges, say) gets the whole file, which a range request allows.
const cut = (range, whole) =>
  whole.arrayBuffer().then((bytes) => {
    const size = bytes.byteLength;
    const asked = /^bytes=(\d*)-(\d*)$/u.exec(range.trim());
    if (!asked || asked[1] + asked[2] === '') return new Response(bytes, { headers: whole.headers });
    const from = asked[1] === '' ? Math.max(0, size - Number(asked[2])) : Number(asked[1]);
    const to = asked[1] === '' || asked[2] === '' ? size - 1 : Math.min(Number(asked[2]), size - 1);
    if (from > to) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const headers = new Headers(whole.headers);
    headers.set('Content-Range', `bytes ${from}-${to}/${size}`);
    headers.set('Content-Length', String(to - from + 1));
    headers.set('Accept-Ranges', 'bytes');
    return new Response(bytes.slice(from, to + 1), { status: 206, headers });
  });

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    stored(() =>
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith('ogm-') && !OTHERS.test(key) && key !== CACHE && key !== ASSETS)
              .map((key) => caches.delete(key)),
          ),
        ),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== location.origin ||
    url.pathname.endsWith('/sw.js') ||
    url.pathname === '/ogm-build.json' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/blobs/') ||
    url.pathname === '/_threaded' ||
    url.pathname.startsWith('/_threaded/') ||
    (request.mode === 'navigate' &&
      /^\/g\/[^/]+\/?$/i.test(url.pathname) &&
      url.searchParams.get('wasmThreads') === '1') ||
    url.searchParams.has('ogm-version')
  ) {
    return;
  }

  const fresh = () =>
    fetch(request.mode === 'navigate' ? request.url : request, {
      cache: 'no-cache',
    });
  // The page gets its answer without waiting for the write, and also where the browser refuses it.
  const keep = (response, name = CACHE) => {
    if (!silent && response.ok && response.type === 'basic') {
      const copy = response.clone();
      const write = stored(() => caches.open(name)).then((cache) => cache?.put(request, copy));
      const saved = write.catch(() => undefined);
      try {
        event.waitUntil(saved);
      } catch {
        // The write goes on without it.
      }
    }
    return response;
  };

  if (request.mode === 'navigate') {
    event.respondWith(
      fresh()
        .then((response) => keep(response))
        .catch(() => caches.match(request)),
    );
    return;
  }

  // town-bake/<hash>/ is content-addressed (#3003), so it joins the durable cache; the unhashed bake path does not.
  if (
    (/\/(town\/models|art)\//.test(url.pathname) && !url.pathname.includes('/bake/')) ||
    url.pathname.startsWith('/town-bake/')
  ) {
    // A piece is cut from a stored file. Without one it is read from the network and kept under a key of its own:
    // the Cache API refuses a 206, and fetching the whole file beside it would cost a slow line what the pieces save.
    const range = request.headers?.get('range');
    if (range) {
      const piece = `${request.url}${url.search ? '&' : '?'}ogm-range=${encodeURIComponent(range.trim())}`;
      event.respondWith(
        stored(() => caches.match(request, { cacheName: ASSETS })).then(async (hit) => {
          if (hit) return cut(range, hit);
          const kept = await stored(() => caches.match(piece, { cacheName: ASSETS }));
          if (kept) {
            const headers = new Headers(kept.headers);
            headers.set('Content-Range', headers.get('X-Content-Range') ?? '');
            headers.delete('X-Content-Range');
            return new Response(kept.body, { status: 206, headers });
          }
          const response = await fetch(request);
          const from = response.headers.get('content-range');
          if (!silent && response.status === 206 && response.type === 'basic' && from) {
            const headers = new Headers(response.headers);
            headers.set('X-Content-Range', from);
            headers.delete('Content-Range');
            const copy = response
              .clone()
              .arrayBuffer()
              .then((body) =>
                stored(() => caches.open(ASSETS)).then((cache) => cache?.put(piece, new Response(body, { headers }))),
              )
              .catch(() => undefined);
            try {
              event.waitUntil(copy);
            } catch {
              // The write goes on without it.
            }
          }
          return response;
        }),
      );
      return;
    }
    const network = fetch(request).then((response) => keep(response, ASSETS));
    event.waitUntil(network.catch(() => undefined));
    event.respondWith(
      stored(() => caches.match(request, { cacheName: ASSETS })).then(
        (hit) => hit || network.catch(() => caches.match(request, { cacheName: ASSETS })),
      ),
    );
    return;
  }

  event.respondWith(
    stored(() => caches.match(request, { ignoreSearch: false })).then(
      (hit) =>
        hit ||
        fresh()
          .then((response) => keep(response))
          .catch(() => caches.match(request)),
    ),
  );
});

self.addEventListener('push', (event) => {
  const payload = event.data?.json() ?? {};
  event.waitUntil(
    self.registration.showNotification(payload.title ?? 'Open Game Maker', {
      body: payload.body,
      ...(payload.id ? { tag: payload.id } : {}),
      data: { url: payload.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data?.url ?? '/'));
});
