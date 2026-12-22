/**
 * chiavabile service worker.
 * Precaches the shell, serves assets stale-while-revalidate and HTML
 * network-first so a deploy is picked up on the next navigation.
 */

const VERSION = "chiavabile-__BUILD__";
const SHELL = [
  "./",
  "./index.html",
  "./privacy.html",
  "./rules.html",
  "./host.html",
  "./open-source.html",
  "./manifest.json",
  "./icon.svg",
  "./icons/block.svg",
  "./icons/share.svg",
  "./css/style.css",
  "./fonts/fonts.css",
  "./fonts/Archivo-400.woff2",
  "./fonts/CormorantGaramond-500.woff2",
  "./fonts/DMMono-400.woff2",
  "./nostr.bundle.js",
  "./qrcode.min.js",
  "./options.js",
  "./js/db.js",
  "./js/crypto.js",
  "./js/geo.js",
  "./js/relay.js",
  "./js/media.js",
  "./js/sanitize.js",
  "./js/schema.js",
  "./js/media-settings.js",
  "./js/dealbreakers.js",
  "./js/chat.js",
  "./js/moderation.js",
  "./js/reputation.js",
  "./js/progress.js",
  "./js/hidden-posts.js",
  "./js/home-artworks.js",
  "./js/home-page.js",
  "./js/app.js",
  "./img/art/creation-1200.jpg",
  "./img/art/david-1200.jpg",
  "./img/art/victory-1200.jpg",
  "./img/art/dying-slave-1200.jpg",
  "./img/art/last-judgment-1200.jpg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.protocol === "ws:" || url.protocol === "wss:") return;
  if (url.origin !== location.origin) return;
  if (url.pathname.includes("/upload")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match(request))
      || (await caches.match("./index.html"))
      || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } })
    ));
    return;
  }

  // Scripts are fetched network-first: one unversioned import would otherwise
  // pair a stale engine with a new app for a whole session.
  if (request.destination === "script") {
    event.respondWith(fetch(request).then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(VERSION);
        cache.put(request, response.clone());
      }
      return response;
    }).catch(async () => (await caches.match(request))
      || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } })
    ));
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    const network = fetch(request).then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(VERSION);
        cache.put(request, response.clone());
      }
      return response;
    }).catch(() => cached);
    return cached || network;
  })());
});
