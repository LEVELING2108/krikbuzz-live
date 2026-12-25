// Krikbuzz Live service worker: opens the app and the last scorecard offline, and shows wicket
// alerts. Plain JavaScript, served as is from /sw.js (test/sw.test.ts runs this file).

// Bump to drop everything saved by an older version.
const CACHE = "krikbuzz-v1";

// The scorecard's public reads: kept so the last score can be shown offline. Personal reads
// (your predictions), logins and anything sent are never kept, so nothing private is cached.
const SCORECARD = [/^\/api\/matches$/, /^\/api\/matches\/[^/]+\/balls$/, /^\/api\/matches\/[^/]+\/summaries$/];

// Installing saves the app shell and the files it loads: without them the first offline visit
// would open a page with no script.
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const home = new URL("/", self.location.origin).href;
    const shell = await fetch(new Request(home, { cache: "reload" }));
    await cache.put(home, shell.clone());
    const html = await shell.text();
    const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => new URL(m[1], home).href);
    await cache.addAll([...new Set(files)]);
    await self.skipWaiting();
  })());
});

// A new version drops the old caches and takes over open pages straight away.
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Pages: the network first, so a new deploy shows at once; the saved shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(fresh(request, new URL("/", self.location.origin).href));
    return;
  }
  // Built files have the content's hash in their name, so a saved copy never goes stale.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(saved(request));
    return;
  }
  if (SCORECARD.some((path) => path.test(url.pathname))) event.respondWith(fresh(request));
  // Everything else, the live socket included, goes to the network untouched.
});

/** The network's answer, saved for next time; the saved one when the network can't be reached. */
async function fresh(request, savedAs = request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(savedAs, response.clone());
    return response;
  } catch (error) {
    const copy = await cache.match(savedAs);
    if (copy) return copy;
    throw error;
  }
}

/** The saved copy, or the network's, saved for next time. */
async function saved(request) {
  const cache = await caches.open(CACHE);
  const copy = await cache.match(request);
  if (copy) return copy;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

// A wicket alert from the server. The tag makes a new wicket replace the last one on screen.
self.addEventListener("push", (event) => {
  const alert = event.data ? event.data.json() : null;
  if (!alert) return;
  event.waitUntil(self.registration.showNotification(alert.title, {
    body: alert.body,
    tag: alert.tag,
    renotify: true,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: alert.url },
  }));
});

// Tapping an alert brings the match to the front, or opens it.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const match = open.find((client) => new URL(client.url).pathname === url);
    if (match) await match.focus();
    else await self.clients.openWindow(url);
  })());
});
