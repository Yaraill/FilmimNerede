const CACHE_NAME = 'filmimnerede-v143';
const ASSETS_TO_CACHE = [
  '/index.html',
  '/style.css?v=83',
  '/imax.html',
  '/js/runtime/config.js?v=2',
  '/js/runtime/security.js?v=7',
  '/js/runtime/state.js?v=1',
  '/js/runtime/lazy-loader.js?v=1',
  '/js/runtime/router.js?v=13',
  '/js/runtime/shared-ui.js?v=20',
  '/js/runtime/providers.js?v=10',
  '/js/runtime/platform.js?v=17',
  '/js/runtime/search.js?v=8',
  '/js/runtime/movie.js?v=22',
  '/js/runtime/actor.js?v=15',
  '/js/runtime/home.js?v=16',
  '/js/runtime/profile.js?v=30',
  '/js/runtime/importer.js?v=7',
  '/js/runtime/misc.js?v=17',
  '/app.js?v=84',
  '/turkey-inline.svg',
  '/assets/placeholder.svg',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png',
  '/assets/icons/icon-maskable-192.png',
  '/assets/icons/icon-maskable-512.png'
];

function isVersionedStaticAsset(url) {
  return /\.(?:js|css)$/i.test(url.pathname) && Boolean(url.searchParams.get('v'));
}

function createOfflineResponse() {
  return new Response('Çevrimdışı: İçerik önbellekte bulunamadı.', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

function waitUntilSafe(event, promise) {
  if (typeof event.waitUntil === 'function') {
    event.waitUntil(promise);
  }
}

function putInCache(request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return Promise.resolve();
  }
  const clonedResponse = response.clone();
  return caches.open(CACHE_NAME)
    .then(cache => cache.put(request, clonedResponse))
    .catch(() => {});
}

function handleNavigation(event, requestUrl) {
  return fetch(event.request)
    .then(response => {
      waitUntilSafe(event, putInCache(event.request, response));
      return response;
    })
    .catch(async () => {
      if (requestUrl.pathname === '/imax' || requestUrl.pathname === '/imax/' || requestUrl.pathname === '/imax.html') {
        const imaxPage = await caches.match('/imax.html');
        if (imaxPage) return imaxPage;
      }

      const cached = await caches.match('/index.html');
      if (cached) return cached;
      return createOfflineResponse();
    });
}

async function handleCacheFirst(event) {
  const cached = await caches.match(event.request);
  if (cached) {
    return cached;
  }

  try {
    const response = await fetch(event.request);
    waitUntilSafe(event, putInCache(event.request, response));
    return response;
  } catch (err) {
    return createOfflineResponse();
  }
}

async function handleStaleWhileRevalidate(event) {
  const cached = await caches.match(event.request);
  const networkPromise = fetch(event.request)
    .then(response => {
      const cachePromise = putInCache(event.request, response);
      if (cached) {
        return cachePromise.then(() => response);
      }
      waitUntilSafe(event, cachePromise);
      return response;
    })
    .catch(() => null);

  if (cached) {
    waitUntilSafe(event, networkPromise);
    return cached;
  }

  const networkResponse = await networkPromise;
  if (networkResponse) {
    return networkResponse;
  }
  return createOfflineResponse();
}

// Install event: cache assets
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(ASSETS_TO_CACHE);
    })
  );
});

// Fetch event: split routing by request type
self.addEventListener('fetch', event => {
  // Only handle GET requests for our origin
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.location.origin)) {
    return;
  }

  const requestUrl = new URL(event.request.url);

  // Server-side Netlify response'ları
  // application offline cache'ine alınmaz.
  if (requestUrl.pathname.startsWith('/.netlify/')) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(handleNavigation(event, requestUrl));
    return;
  }

  if (isVersionedStaticAsset(requestUrl)) {
    event.respondWith(handleCacheFirst(event));
    return;
  }

  event.respondWith(handleStaleWhileRevalidate(event));
});

// Activate event: clean up old caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cache => {
          if (cache.startsWith('filmimnerede-') && cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});
