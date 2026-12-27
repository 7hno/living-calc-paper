/**
 * 活体演算纸：Service Worker 离线缓存（HTTPS 环境下生效，支持 iPhone 添加主屏幕后断网使用）
 */
const CACHE_NAME = 'living-scratchpad-v7';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/units.js',
  './js/engine.js',
  './js/templates.js',
  './js/charts.js',
  './js/qr.js',
  './js/pad-store.js',
  './js/app.js',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 跳过局域网信息接口，始终走实时网络
  if (url.pathname.endsWith('/api/lan-info')) return;

  // 联网优先并刷新缓存，断网时立即回退离线缓存（既不卡旧版本又支持完全离线）
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
