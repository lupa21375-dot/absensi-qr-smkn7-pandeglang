// S-Absensi QR — SMKN 7 Pandeglang Service Worker
const CACHE_NAME = 'sabsensi-cache-v6';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './logo.png',
  './logo-sekolah.png',
  './logo-aplikasi.png',
  './app-icon-512.png',
  './app-icon-192.png',
  './sounds/notify.wav',
  './manifest.json'
];

// Install event: Pre-cache core shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).then(() => self.skipWaiting())
  );
});

// Activate event: Clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch event: Network-first with cache fallback
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return networkResponse;
      })
      .catch(() => caches.match(event.request))
  );
});

// Push events are delivered by the browser even when the portal page is closed.
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || 'Ada pembaruan absensi siswa.' };
  }

  const notification = {
    title: payload.title || 'Absensi siswa — SMKN 7 Pandeglang',
    body: payload.body || 'Ada pembaruan absensi siswa.',
    tag: payload.tag || 'sabsensi-push',
    url: new URL(payload.url || './', self.registration.scope).href
  };
  const icon = new URL('./logo-sekolah.png', self.registration.scope).href;
  const badge = new URL('./logo-aplikasi.png', self.registration.scope).href;

  event.waitUntil((async () => {
    await self.registration.showNotification(notification.title, {
      body: notification.body,
      icon,
      badge,
      tag: notification.tag,
      data: { url: notification.url },
      renotify: true
    });
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      client.postMessage({ type: 'PUSH_NOTIFICATION', notification });
    }
  })());
});

// Message listener from web app for native notification popups
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { title, body, icon, badge, vibrate, tag } = event.data;
    self.registration.showNotification(title, {
      body,
      icon: icon || './logo.png',
      badge: badge || './logo.png',
      vibrate: vibrate || [200, 100, 200],
      tag: tag || 'sabsensi_notif',
      renotify: true,
      requireInteraction: false
    });
  }
});

// Notification Click Event: Focus or Open App
self.addEventListener('notificationclick', (event) => {
  const targetUrl = event.notification.data?.url || self.registration.scope;
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
