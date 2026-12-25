// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, expect, test, vi, type Mock } from "vitest";

// Runs the real service worker (public/sw.js) with stand-ins for the browser's caches, network,
// notifications and windows, and plays the events a browser would send it.

const ORIGIN = "https://krikbuzz.test";
const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

type Handler = (event: Record<string, unknown>) => void;
let handlers: Record<string, Handler>;
let caches: Map<string, Map<string, Response>>;
let online: boolean;
let network: Mock<(request: { url: string }) => Promise<Response>>;
type Window = { url: string; focus: Mock };
let windows: Window[];
let self: {
  location: { origin: string };
  addEventListener: (type: string, handler: Handler) => void;
  skipWaiting: Mock;
  registration: { showNotification: Mock };
  clients: { claim: Mock; matchAll: Mock; openWindow: Mock<(url: string) => Promise<unknown>> };
};

const SHELL = `<!doctype html><link rel="manifest" href="/manifest.webmanifest">
<script type="module" crossorigin src="/assets/index-abc.js"></script>
<link rel="stylesheet" crossorigin href="/assets/index-def.css">`;

beforeEach(() => {
  handlers = {};
  caches = new Map();
  online = true;
  windows = [];
  network = vi.fn(async (request: { url: string }) => {
    if (!online) throw new TypeError("Failed to fetch");
    const path = new URL(request.url).pathname;
    if (path === "/" || !path.includes(".") && !path.startsWith("/api")) return new Response(SHELL, { headers: { "Content-Type": "text/html" } });
    return new Response(`fresh ${path}${new URL(request.url).search}`);
  });
  const cacheStorage = {
    async open(name: string) {
      if (!caches.has(name)) caches.set(name, new Map());
      const entries = caches.get(name)!;
      const key = (r: { url: string } | string) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;
      return {
        async match(r: { url: string } | string) { return entries.get(key(r))?.clone(); },
        async put(r: { url: string } | string, response: Response) { entries.set(key(r), response.clone()); },
        async addAll(urls: string[]) {
          for (const url of urls) entries.set(key(url), await network({ url: key(url) }));
        },
      };
    },
    async keys() { return [...caches.keys()]; },
    async delete(name: string) { return caches.delete(name); },
  };
  self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
    skipWaiting: vi.fn(async () => {}),
    registration: { showNotification: vi.fn(async () => {}) },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (url: string) => windows.push({ url, focus: vi.fn() })),
    },
  };
  runInNewContext(source, { self, caches: cacheStorage, fetch: network, Request, Response, URL, console });
});

/** Sends an event that may call waitUntil, and waits for it. */
async function lifecycle(type: string, extra: Record<string, unknown> = {}) {
  let wait: Promise<unknown> = Promise.resolve();
  handlers[type]!({ ...extra, waitUntil: (p: Promise<unknown>) => (wait = p) });
  await wait;
}

/** Sends a fetch; resolves to what the service worker answered, or "network" if it let the browser handle it. */
async function request(path: string, { mode = "cors", method = "GET" }: { mode?: string; method?: string; body?: string } = {}) {
  let answer: Promise<Response> | null = null;
  // A plain object: Node won't build a Request in the "navigate" mode browsers use for pages.
  const event = { request: { url: `${ORIGIN}${path}`, method, mode }, respondWith: (r: Promise<Response>) => (answer = r) };
  handlers.fetch!(event);
  if (!answer) return "network";
  return answer;
}

const text = async (r: Response | string) => (typeof r === "string" ? r : r.text());

test("installing saves the app shell and the files it loads, so the app opens offline", async () => {
  await lifecycle("install");
  online = false;
  expect(await text(await request("/match/demo", { mode: "navigate" }))).toContain("/assets/index-abc.js");
  expect(await text(await request("/assets/index-abc.js"))).toBe("fresh /assets/index-abc.js");
  expect(await text(await request("/assets/index-def.css"))).toBe("fresh /assets/index-def.css");
  expect(self.skipWaiting).toHaveBeenCalled();
});

test("a page comes from the network when online, so a new deploy shows at once", async () => {
  await lifecycle("install");
  // A deploy since: the server now has a new page.
  network.mockImplementationOnce(async () => new Response("<!doctype html> new deploy"));
  expect(await text(await request("/", { mode: "navigate" }))).toBe("<!doctype html> new deploy");
  // And that page is what opens offline from now on.
  online = false;
  expect(await text(await request("/match/demo/chat", { mode: "navigate" }))).toBe("<!doctype html> new deploy");
});

test("the scorecard's reads give the last good copy when offline", async () => {
  await lifecycle("install");
  expect(await text(await request("/api/matches"))).toBe("fresh /api/matches");
  expect(await text(await request("/api/matches/demo/balls?since=120"))).toBe("fresh /api/matches/demo/balls?since=120");
  expect(await text(await request("/api/matches/demo/summaries"))).toBe("fresh /api/matches/demo/summaries");

  online = false;
  expect(await text(await request("/api/matches"))).toBe("fresh /api/matches");
  expect(await text(await request("/api/matches/demo/balls?since=120"))).toBe("fresh /api/matches/demo/balls?since=120");
  // Nothing saved for this one: the failure reaches the app, which shows its error state.
  await expect(request("/api/matches/demo/balls?since=7")).rejects.toThrow("Failed to fetch");
});

test("logins, sending, personal reads and the live socket are never touched", async () => {
  expect(await request("/api/auth/login", { method: "POST", body: "{}" })).toBe("network");
  expect(await request("/api/matches/demo/chat", { method: "POST", body: "{}" })).toBe("network");
  expect(await request("/api/matches/demo/predictions")).toBe("network");
  expect(await request("/ws?matchId=demo")).toBe("network");
  expect(await request("/api/push/key")).toBe("network");
});

test("activating drops caches from older versions and takes over open pages", async () => {
  caches.set("krikbuzz-old", new Map());
  await lifecycle("install");
  await lifecycle("activate");
  expect([...caches.keys()]).not.toContain("krikbuzz-old");
  expect(caches.size).toBe(1);
  expect(self.clients.claim).toHaveBeenCalled();
});

test("a wicket alert is shown, replacing the last one for the match", async () => {
  const payload = { title: "Wicket! India 12/1", body: "Max Thornton to Aarav Mehta, out · 0.5 overs", url: "/match/demo", tag: "wicket-demo" };
  await lifecycle("push", { data: { json: () => payload } });
  expect(self.registration.showNotification).toHaveBeenCalledWith("Wicket! India 12/1", expect.objectContaining({
    body: "Max Thornton to Aarav Mehta, out · 0.5 overs",
    tag: "wicket-demo",
    renotify: true,
    data: { url: "/match/demo" },
  }));
});

test("tapping an alert opens the match, or brings an open one to the front", async () => {
  const notification = { data: { url: "/match/demo" }, close: vi.fn() };
  await lifecycle("notificationclick", { notification });
  expect(notification.close).toHaveBeenCalled();
  expect(self.clients.openWindow).toHaveBeenCalledWith("/match/demo");

  windows = [{ url: `${ORIGIN}/match/demo`, focus: vi.fn() }];
  await lifecycle("notificationclick", { notification });
  expect(windows[0]!.focus).toHaveBeenCalled();
  expect(self.clients.openWindow).toHaveBeenCalledTimes(1);
});
