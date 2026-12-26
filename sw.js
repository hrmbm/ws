/* HR&GA Workspace app cache worker — version 20261124-hrga-workspace-22. */
/* pk-asset-version: 20261124-hrga-workspace-22-7288f31221 */
const BUILD = '20261124-hrga-workspace-22';
const ASSET_VERSION = '20261124-hrga-workspace-22-7288f31221';
const APP_ASSET_CACHE = `hrga-workspace-app-assets-${ASSET_VERSION}`;
const APP_CACHE_PREFIXES = ['hrga-workspace-app-assets-', 'hrga-workspace-app-shell-', 'portal-karir-app-assets-', 'portal-karir-app-shell-'];

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data?.type === 'CLEAR_ALL_CACHES') {
    event.waitUntil((async () => {
      const names = await caches.keys();
      await Promise.all(names.map(name => caches.delete(name)));
      event.ports?.[0]?.postMessage({ cleared: true });
    })());
  }
});

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => APP_CACHE_PREFIXES.some(prefix => name.startsWith(prefix)) && name !== APP_ASSET_CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
    try {
      const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientsList) {
        client.postMessage({ type: 'SW_UPDATED', version: ASSET_VERSION });
      }
    } catch {}
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.includes('/api/') ||
    url.pathname.endsWith('/version.json') ||
    url.pathname.endsWith('/healthz') ||
    url.pathname.endsWith('/manifest.webmanifest')
  ) {
    return;
  }

  // Keep HTML navigations uncached so deployments activate immediately.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(new Request(request, { cache: 'no-store' })).catch(() => caches.match(request)));
    return;
  }

  const isContractAsset = url.pathname.includes('/assets/contracts/') && /\.(?:html|json)$/i.test(url.pathname);
  const isImmutableMediaOrVendor = url.pathname.includes('/vendor/') ||
    url.pathname.includes('/assets/vendor/') ||
    (url.pathname.includes('/assets/img/') && /\.(?:png|jpe?g|webp|svg|ico)$/i.test(url.pathname));

  if (isContractAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(APP_ASSET_CACHE);
      const cached = await cache.match(request);
      const networkFetch = fetch(new Request(request, { cache: 'no-cache' })).then(response => {
        const ctype = (response.headers.get('content-type') || '').toLowerCase();
        if (response.ok && response.type !== 'opaque' && (url.pathname.endsWith('.html') || !ctype.includes('text/html'))) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      });
      if (cached) {
        event.waitUntil(networkFetch.catch(() => {}));
        return cached;
      }
      return networkFetch;
    })());
    return;
  }

  if (isImmutableMediaOrVendor) {
    event.respondWith((async () => {
      const cache = await caches.open(APP_ASSET_CACHE);
      const cached = await cache.match(request);
      const networkFetch = fetch(request).then(response => {
        const ctype = (response.headers.get('content-type') || '').toLowerCase();
        if (response.ok && response.type !== 'opaque' && !ctype.includes('text/html')) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      });
      if (cached) {
        event.waitUntil(networkFetch.catch(() => {}));
        return cached;
      }
      return networkFetch;
    })());
    return;
  }

  if (!url.pathname.includes('/assets/') || !/\.(?:js|mjs|css)$/i.test(url.pathname)) return;
  const isLocalDev = /^(localhost|127\.0\.0\.1)$/i.test(self.location.hostname || '');
  if (isLocalDev) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' })).catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        throw new Error('Asset unavailable offline');
      })
    );
    return;
  }

  // Production (GitHub Pages): serve versioned JS/CSS via SWR from ASSET_VERSION-scoped cache
  event.respondWith((async () => {
    const cache = await caches.open(APP_ASSET_CACHE);
    const cached = await cache.match(request);
    const networkFetch = fetch(new Request(request, { cache: 'no-cache' })).then(response => {
      const ctype = (response.headers.get('content-type') || '').toLowerCase();
      if (response.ok && response.type !== 'opaque' && !ctype.includes('text/html')) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    });
    if (cached) {
      event.waitUntil(networkFetch.catch(() => {}));
      return cached;
    }
    return networkFetch;
  })());
});
