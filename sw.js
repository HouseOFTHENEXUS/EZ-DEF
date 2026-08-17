/* EZ-DIT v0.3 offline shell. Keep this list aligned with the static app files. */
const CACHE_PREFIX = "ez-dit-static-";
const CACHE_VERSION = "v0.3.0";
const STATIC_CACHE = CACHE_PREFIX + CACHE_VERSION;

// Installation is deliberately fail-closed for everything required to run a
// camera session. MediaPipe chooses its WASM variant at runtime, so every
// shipped variant is required rather than guessing which one a browser needs.
const CORE_APP_SHELL_PATHS = [
  "./index.html",
  "./styles.css",
  "./app.js",
  "./timing-core.js",
  "./threat-core.js",
  "./audio-language.js",
  "./defense-map.js",
  "./session-memory.js",
  "./vol-core.js",
  "./scoring-core.js",
  "./vision-core.js",
  "./pose-adapter.js",
  "./rope-core.js",
  "./chassis-core.js",
  "./report-core.js",
  "./vendor/mediapipe/vision_bundle.mjs",
  "./vendor/mediapipe/pose_landmarker_lite.task",
  "./vendor/mediapipe/wasm/vision_wasm_internal.js",
  "./vendor/mediapipe/wasm/vision_wasm_internal.wasm",
  "./vendor/mediapipe/wasm/vision_wasm_module_internal.js",
  "./vendor/mediapipe/wasm/vision_wasm_module_internal.wasm",
  "./vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js",
  "./vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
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
  "./vendor/mediapipe/LICENSE-APACHE-2.0.txt",
  "./vendor/mediapipe/NOTICE.md",
  "./vendor/mediapipe/UPSTREAM-README.md",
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
const withoutSearch = (url) => {
  const normalized = new URL(url);
  normalized.search = "";
  normalized.hash = "";
  return normalized.toString();
};
const CORE_APP_SHELL_URLS = new Set(CORE_APP_SHELL_PATHS.map(inScopeUrl));

const canCache = (response) =>
  response &&
  response.ok &&
  (response.type === "basic" || response.type === "default");

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);

      // Fetch sequentially to avoid holding several large WASM responses in
      // memory at once. Any miss rejects installation and leaves the previous
      // working service worker in control.
      for (const path of CORE_APP_SHELL_PATHS) {
        const url = inScopeUrl(path);
        const response = await fetch(new Request(url, { cache: "reload" }));

        if (!canCache(response)) {
          throw new Error("Unable to precache " + url);
        }

        await cache.put(url, response);
      }

      // Icons, the convenience root URL, and notices do not affect a training
      // session, so a host-specific miss must not block the runnable shell.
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

  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  // A .task model request has an empty destination in Chromium. Explicitly
  // matching the required URL set keeps model and WASM loads offline-safe.
  if (CORE_APP_SHELL_URLS.has(withoutSearch(request.url))) {
    event.respondWith(cacheFirstCore(request));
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
    if (canCache(response)) await cache.put(request, response.clone());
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

async function cacheFirstCore(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cachedResponse = await cache.match(request, { ignoreSearch: true });
  if (cachedResponse) return cachedResponse;

  const response = await fetch(request);
  if (canCache(response)) await cache.put(request, response.clone());
  return response;
}

async function cacheFirstWithRefresh(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cachedResponse = await cache.match(request, { ignoreSearch: true });

  if (cachedResponse) {
    event.waitUntil(refreshCachedRequest(cache, request));
    return cachedResponse;
  }

  const response = await fetch(request);
  if (canCache(response)) await cache.put(request, response.clone());
  return response;
}

async function refreshCachedRequest(cache, request) {
  try {
    const response = await fetch(request);
    if (canCache(response)) await cache.put(request, response);
  } catch {
    // The cached response remains available while the device is offline.
  }
}
