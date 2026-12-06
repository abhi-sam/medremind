// Service worker: runs in the background, even when the website is closed.
const CACHE = 'medremind-v3';
const SHELL = ['/', '/style.css', '/app.js', '/i18n.js', '/manifest.json', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, fall back to the saved copy (so the app opens offline too).
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request, { ignoreSearch: true })));
});

// This is what makes the phone buzz when the server sends a push.
self.addEventListener('push', (event) => {
  let data = { title: 'Medicine reminder', body: '', lang: 'en' };
  try { data = event.data.json(); } catch { if (event.data) data.body = event.data.text(); }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon-192.png',
      tag: data.tag || 'medicine',
      renotify: true,
      requireInteraction: true,                       // stays on screen until the user taps it
      vibrate: [400, 150, 400, 150, 400, 150, 800],   // long buzz pattern
      data: { text: data.body, lang: data.lang || 'en' }  // used to speak aloud when tapped
    })
  );
});

// When the notification is tapped, open the app and ask it to read the reminder aloud.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { text = '', lang = 'en' } = event.notification.data || {};
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.postMessage({ type: 'speak', text, lang }); // app is already open
          return c.focus();
        }
      }
      // app is closed: open it, passing the words to speak in the address
      return clients.openWindow('/?speak=' + encodeURIComponent(text) + '&lang=' + encodeURIComponent(lang));
    })
  );
});
