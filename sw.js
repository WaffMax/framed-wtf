// Service Worker für PWA-Installation auf Android-Smartphones & Tablets
const CACHE_NAME = "kino-plus-framed-v11";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./js/german-titles.js",
  "./js/framed-data.js",
  "./js/app.js",
  "./assets/rbtv-icon.svg",
  "./assets/rbtv-apple-icon.png",
  "./assets/Rocketbeans-logo.png",
  "./assets/Kinoplus.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-First mit Offline-Cache-Fallback (damit Änderungen sofort sichtbar sind!)
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const resClone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, resClone)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
