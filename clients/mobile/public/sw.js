// Rayuela PWA Service Worker — Offline-first with build-time precache
// The PRECACHE_MANIFEST placeholder is replaced by generate-sw.js after each build.

const CACHE_NAME = '/*CACHE_VERSION*/';
const PRECACHE_MANIFEST = /*PRECACHE_MANIFEST*/[];

// ── Install: precache all static assets ──────────────────────────────
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            // Use allSettled so one missing file doesn't block the whole install
            return Promise.allSettled(
                PRECACHE_MANIFEST.map(entry => {
                    const url = typeof entry === 'string' ? entry : entry.url;
                    return cache.add(url).catch(err => {
                        console.warn(`[SW] Failed to precache ${url}:`, err.message);
                    });
                })
            );
        })
    );
    // Don't skipWaiting() — let the app control when to activate the new SW
});

// ── Activate: clean old caches ───────────────────────────────────────
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            );
        })
    );
    self.clients.claim();
});

// ── Fetch: strategy depends on request type ──────────────────────────
self.addEventListener('fetch', (event) => {
    // Skip non-GET requests
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);

    // ─ API requests: network-only (no caching) ─
    if (url.pathname.startsWith('/api/') ||
        url.pathname.startsWith('/auth/') ||
        url.pathname.startsWith('/projects')) {
        return; // Let the browser handle these normally
    }

    // ─ External requests (CDN fonts, scripts): network-first, cache fallback ─
    if (url.origin !== self.location.origin) {
        event.respondWith(
            fetch(event.request)
                .then((response) => {
                    if (response.ok) {
                        const clone = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                    }
                    return response;
                })
                .catch(() => caches.match(event.request))
        );
        return;
    }

    // ─ Hashed assets (immutable): cache-first ─
    if (url.pathname.includes('/assets/') && /[-\.][a-zA-Z0-9]{8,}\./.test(url.pathname)) {
        event.respondWith(
            caches.match(event.request).then((cached) => {
                if (cached) return cached;
                return fetch(event.request).then((response) => {
                    if (response.ok) {
                        const clone = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                    }
                    return response;
                });
            })
        );
        return;
    }

    // ─ Everything else (HTML, manifest, unhashed): network-first, cache fallback ─
    event.respondWith(
        fetch(event.request)
            .then((response) => {
                if (response.ok) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                }
                return response;
            })
            .catch(() => {
                return caches.match(event.request).then((cached) => {
                    // For navigation requests, fall back to index.html (SPA)
                    if (!cached && event.request.mode === 'navigate') {
                        return caches.match('/app/index.html');
                    }
                    return cached;
                });
            })
    );
});

// ── Listen for SKIP_WAITING message from the app ─────────────────────
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});
