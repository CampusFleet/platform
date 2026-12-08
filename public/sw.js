// CampusFleet PWA Service Worker
const CACHE_NAME = 'campusfleet-v5';
const STATIC_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Only handle GET requests and http/https schemes
  if (event.request.method !== 'GET' || !event.request.url.startsWith('http')) {
    return;
  }

  // Never intercept API routes, Next.js server actions, or external APIs (Google Maps, Supabase)
  if (
    event.request.url.includes('/api/') ||
    event.request.url.includes('_next/data') ||
    !event.request.url.startsWith(self.location.origin)
  ) {
    return;
  }

  // Network-first policy for HTML navigation documents
  const isHtml = event.request.headers.get('accept')?.includes('text/html') || event.request.mode === 'navigate';

  if (isHtml) {
    event.respondWith(
      fetch(event.request)
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          const rootCached = await caches.match('/');
          if (rootCached) return rootCached;
          return new Response('Network offline. Please reconnect when network is available.', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: new Headers({ 'Content-Type': 'text/plain' }),
          });
        })
    );
    return;
  }

  // Network-first with cache fallback for static resources (CSS, JS, images)
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.status === 200 && event.request.url.match(/\.(svg|png|jpg|jpeg|css|js|woff2)$/)) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        return new Response('', { status: 404 });
      })
  );
});

// Web Push (payload contract: src/lib/push/types.ts, sender: src/lib/push/send.ts)
const sameOriginUrl = (raw) => {
  try {
    const url = new URL(raw || '/', self.location.origin);
    return url.origin === self.location.origin ? url : new URL('/', self.location.origin);
  } catch (e) {
    return new URL('/', self.location.origin);
  }
};

self.addEventListener('push', (event) => {
  let data = { title: 'CampusFleet', body: 'You have a new notification.', url: '/' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }
  const options = {
    body: data.body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    requireInteraction: Boolean(data.requireInteraction),
    actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
    vibrate: [100, 50, 100],
    data: Object.assign({}, data.data || {}, { url: sameOriginUrl(data.url).href }),
  };
  event.waitUntil(self.registration.showNotification(data.title || 'CampusFleet', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = sameOriginUrl(event.notification.data && event.notification.data.url);
  if (event.action) target.searchParams.set('pushAction', event.action);
  const href = target.href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Same page already open: focus it (and navigate when an action was chosen so the page can react).
      for (const client of clientList) {
        const open = new URL(client.url);
        if (open.origin === target.origin && open.pathname === target.pathname && 'focus' in client) {
          if (event.action && 'navigate' in client) return client.navigate(href).then((c) => (c || client).focus());
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(href);
    })
  );
});
