// tools/site-yap.js üretir, elle düzenleme. Her şey tek sürüm olarak kayıtlı kopyadan açılır;
// yeni sürüm arkada iner, uygulamanın sonraki açılışında görünür.
const ON_EK = 'gunlugum-';
const DEPO = ON_EK + '9ac075158c2e';
const DOSYALAR = ["./","app.js","editor.js","export-view.js","export.js","fonts/fonts.css","fonts/inter-latin-400-normal.woff2","fonts/inter-latin-500-normal.woff2","fonts/inter-latin-600-normal.woff2","fonts/inter-latin-ext-400-normal.woff2","fonts/inter-latin-ext-500-normal.woff2","fonts/inter-latin-ext-600-normal.woff2","fonts/literata-latin-400-italic.woff2","fonts/literata-latin-400-normal.woff2","fonts/literata-latin-700-italic.woff2","fonts/literata-latin-700-normal.woff2","fonts/literata-latin-ext-400-italic.woff2","fonts/literata-latin-ext-400-normal.woff2","fonts/literata-latin-ext-700-italic.woff2","fonts/literata-latin-ext-700-normal.woff2","icons.js","manifest.webmanifest","markdown.js","settings.js","simge-180.png","simge-192.png","simge-512.png","styles.css","sync-ui.js","sync.js","tema.js","vendor/jsQR.js","vendor/qrcode.js","web-api.js"];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(DEPO).then((c) => c.addAll(DOSYALAR.map((u) => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(ON_EK) && k !== DEPO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const what = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.match(what, { cacheName: DEPO }).then((k) => k || fetch(e.request)));
});
