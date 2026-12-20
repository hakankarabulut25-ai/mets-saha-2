// METS Saha 2 — çevrimdışı çalışma. Uygulama her zaman telefondaki kopyadan açılır; yeni sürüm arkada iner.
const VERSION = "2.1.0", CACHE = `saha2-${VERSION}`;
const FILES = ["./", "index.html", "app.css", "app.js", "core.js", "store.js", "excel.js", "docx.js", "zip.js", "exif.js", "fflate.js", "leaflet.js", "leaflet.css", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith("saha2-") && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("message", e => { if (e.data === "guncelle") self.skipWaiting(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request.mode === "navigate" ? "./" : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
