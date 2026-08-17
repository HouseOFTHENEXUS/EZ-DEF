/* EZ-DIT v0.2 offline shell. Keep this list aligned with the static app files. */
const CACHE_PREFIX = "ez-dit-static-";
const CACHE_VERSION = "v0.2.0";
const STATIC_CACHE = `${CACHE_PREFIX}${CACHE_VERSION}`;

const CORE_APP_SHELL_PATHS = [
  "./index.html",
  "./styles.css",
  "./app.js",
  "./timing-core.js",
  "./threat-core.js",
];

const OPTIONAL_APP_SHELL_PATHS = [
  "./",
  "./manifest.webmanifest",
  "./icons/ez-dit-192.svg",
  "./icons/ez-dit-512.svg",
  "./icons/ez-dit-maskable.svg",
  "./icons/ez-dit-192.png",
  "./icons/ez-dit-512.png",
  "./icons/ez-dit-maskable-512.png",
  "./icons/apple-touch-icon.png",
];

const CACHEABLE_DESTINATIONS = new Set([
  "audio",
  "font",
  "image",
  "manifest",
  "script",
  "style",
  "worker",
]);

const inScopeUrl = (path) => new URL(path, self.registration.scope).toString();

const canCache = (response) =>
  response &&
  response.ok &&
  (response.type === "basic" || response.type === "default");

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);

      // The trainer itself must be complete before this worker can activate.
      await Promise.all(
        CORE_APP_SHELL_PATHS.map(async (path) => {
          const url = inScopeUrl(path);
          const response = await fetch(new Request(url, { cache: "reload" }));

          if (!canCache(response)) {
            throw new Error(`Unable to precache ${url}`);
          }

          await cache.put(url, response);
        }),
      );

      // Installation icons and convenience routes do not affect offline
      // training, so a host-specific miss must not block the core app shell.
      await Promise.allSettled(
        OPTIONAL_APP_SHELL_PATHS.map(async (path) => {
          const url = inScopeUrl(path);
          const response = await fetch(new Request(url, { cache: "reload" }));
          if (canCache(response)) await cache.put(url, response);
        }),
      );

      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter(
            (cacheName) =>
              cacheName.startsWith(CACHE_PREFIX) && cacheName !== STATIC_CACHE,
          )
          .map((cacheName) => caches.delete(cacheName)),
      );

      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (CACHEABLE_DESTINATIONS.has(request.destination)) {
    event.respondWith(cacheFirstWithRefresh(request, event));
  }
});

async function networkFirstNavigation(request) {
  const cache = await caches.open(STATIC_CACHE);

  try {
    const response = await fetch(request);
    if (canCache(response)) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    return (
      (await cache.match(request, { ignoreSearch: true })) ||
      (await cache.match(inScopeUrl("./index.html"))) ||
      (await cache.match(inScopeUrl("./"))) ||
      Response.error()
    );
  }
}

async function cacheFirstWithRefresh(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cachedResponse = await cache.match(request, { ignoreSearch: true });

  if (cachedResponse) {
    event.waitUntil(refreshCachedRequest(cache, request));
    return cachedResponse;
  }

  const response = await fetch(request);
  if (canCache(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function refreshCachedRequest(cache, request) {
  try {
    const response = await fetch(request);
    if (canCache(response)) {
      await cache.put(request, response);
    }
  } catch {
    // The cached response remains available while the device is offline.
  }
}
