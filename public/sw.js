/* Shows church notifications, and keeps the app opening without internet: the app itself is saved on the phone; church details refresh when online. */
const CACHE = 'pbm-v4';
const SHELL = ['/', '/index.html', '/verses.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const ours = u.origin === location.origin, shared = /prarthanabhavan\.com\/defaults\.js$|fonts\.(googleapis|gstatic)\.com|gstatic\.com\/firebasejs/.test(u.href);
  if (!ours && !shared) return;
  // newest first, saved copy when offline
  e.respondWith(fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request).then(m => m || (ours && e.request.mode === 'navigate' ? caches.match('/index.html') : Response.error()))));
});

/* ---------- church notifications (sent by the app's server through Firebase) ---------- */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { data: { body: e.data && e.data.text() } }; }
  const m = Object.assign({}, d.notification || {}, d.data || {});
  const title = m.title || 'Prarthana Bhavan';
  e.waitUntil(self.registration.showNotification(title, {
    body: m.body || '', icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', lang: '',
    tag: m.tag || undefined, renotify: !!m.tag, data: { link: m.link || '/' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = new URL((e.notification.data && e.notification.data.link) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => x.url.startsWith(self.location.origin));
    if (w) { w.postMessage({ pbmOpen: link }); return w.focus(); }
    return self.clients.openWindow(link);
  }));
});
