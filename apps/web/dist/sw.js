/* OpenPaper Service Worker（构建时由 vite 插件注入清单与构建号） */
const BUILD = 'my1q00jz';
const MANIFEST = ["/apple-touch-icon.png","/assets/index-BsThEv_O.css","/assets/index-h71-t5GX.js","/favicon-32.png","/icon-192.png","/icon-512.png","/icon.svg","/index.html","/manifest.webmanifest","/vendor/markup.js"];
const SHELL = 'op-shell-' + BUILD;
const STATIC = 'op-static-' + BUILD;
const OFFLINE_API = /^\/api\/v1\/(snapshot|sync|papers|authors|reviews|events)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(MANIFEST))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('op-') && k !== SHELL && k !== STATIC).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API：不缓存；读快照类失败时回 503 SYNC.OFFLINE（页面据此改用 IndexedDB）
  if (url.pathname.startsWith('/api/')) {
    if (OFFLINE_API.test(url.pathname)) {
      event.respondWith(
        fetch(req).catch(
          () =>
            new Response(JSON.stringify({ error: { code: 'SYNC.OFFLINE', message: 'offline' } }), {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            }),
        ),
      );
    }
    return;
  }

  // 带哈希的静态资源与按需加载的 MathJax（带版本号的目录）：缓存优先
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/vendor/mathjax/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(STATIC).then((c) => c.put(req, copy)).catch(() => {});
            return res;
          }),
      ),
    );
    return;
  }

  // 导航请求：网络优先，失败落回壳
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put('/index.html', copy)).catch(() => {});
          return res;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match(req)) || new Response('offline', { status: 503 })),
    );
    return;
  }

  // 其它同源静态（图标、清单）：缓存优先，回退网络
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
