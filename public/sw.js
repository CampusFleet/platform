// CampusFleet PWA Service Worker
const CACHE_NAME = 'campusfleet-v6';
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
// Same pattern as src/lib/push/ring-rules.ts RING_VIBRATE.
const RING_VIBRATE = [700, 300, 700, 300, 700, 1200, 700, 300, 700, 300, 700];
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
  // Call-style alerts (SOS, roll call): long vibration, stay on screen, ring again (src/lib/push/ring.ts).
  const ring = Boolean(data.ring && data.tag);
  const options = {
    body: data.body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    requireInteraction: ring || Boolean(data.requireInteraction),
    actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
    vibrate: ring ? RING_VIBRATE : [100, 50, 100],
    data: Object.assign({}, data.data || {}, { url: sameOriginUrl(data.url).href, ring: ring, tag: data.tag || '' }),
  };
  event.waitUntil(
    self.registration.showNotification(data.title || 'CampusFleet', options).then(() => {
      if (!ring) return;
      // App open on screen: also show the full ringing screen there (components/common/RingingScreen.tsx).
      return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
        list.forEach((c) => c.postMessage({ type: 'cf-ring', title: data.title, body: data.body, url: sameOriginUrl(data.url).href, tag: data.tag, actions: Array.isArray(data.actions) ? data.actions.slice(0, 3) : [] }));
      });
    })
  );
});

/** Stop ringing for this user (tap or swipe away = answered / declined). Same-origin: the session cookie goes with it. */
const ackRing = (n) => {
  const d = (n && n.data) || {};
  if (!d.ring || !d.tag) return Promise.resolve();
  return fetch('/api/push/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag: d.tag }), credentials: 'same-origin' }).catch(() => undefined);
};
self.addEventListener('notificationclose', (event) => {
  event.waitUntil(ackRing(event.notification));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(ackRing(event.notification));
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
