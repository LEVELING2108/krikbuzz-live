import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import { AuthProvider } from "../src/auth";
import { MatchList } from "../src/screens/MatchList";
import { fakeApi, user } from "./fake-api";

// The browser's push parts, standing in for a phone with notifications: a service worker whose
// push manager hands out one subscription, and the permission prompt.
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const KEYS = { p256dh: "B".repeat(87), auth: "A".repeat(22) };
// A server key in base64url: the bytes 0xfb 0xff 0xbe, which need both - and _ in this alphabet.
const SERVER_KEY = "-_--";

let subscription: { endpoint: string; toJSON: () => unknown; unsubscribe: Mock } | null;
let pushManager: { getSubscription: Mock; subscribe: Mock };
let requestPermission: Mock;

beforeEach(() => {
  subscription = null;
  pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async () => {
      subscription = {
        endpoint: ENDPOINT,
        toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: KEYS }),
        unsubscribe: vi.fn(async () => {
          subscription = null;
          return true;
        }),
      };
      return subscription;
    }),
  };
  requestPermission = vi.fn(async () => "granted");
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "default", requestPermission });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve({ pushManager }) } });
});

afterEach(() => {
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

function open(loggedIn = true) {
  if (loggedIn) localStorage.setItem("krikbuzz-auth", JSON.stringify({ token: "t", user }));
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<MatchList />} />
          <Route path="/login" element={<p>Log in page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return userEvent.setup();
}

const matches = {
  status: 200,
  body: {
    matches: [{
      id: "demo", teamA: "India", teamB: "Australia", status: "live",
      score: { innings: 1, runs: 50, wickets: 4, overs: "7.5", runRate: 6.38 },
    }],
  },
};
const key = { status: 200, body: { publicKey: SERVER_KEY } };

test("a fan turns wicket alerts on for a match, for the next 2 hours, and off again", async () => {
  const fetch = fakeApi(matches, key, { status: 201, body: { subscribed: true } }, { status: 204 });
  const ui = open();
  const toggle = await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" });
  expect(toggle).toHaveAttribute("aria-checked", "false");

  await ui.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
  expect(requestPermission).toHaveBeenCalled();
  // The browser gets the server's key as bytes, and promises to show every push it receives.
  expect(pushManager.subscribe).toHaveBeenCalledWith({
    userVisibleOnly: true,
    applicationServerKey: new Uint8Array([0xfb, 0xff, 0xbe]),
  });
  const [url, init] = fetch.mock.calls[2]!;
  expect(url).toBe("/api/matches/demo/push");
  expect(init!.method).toBe("POST");
  expect(new Headers(init!.headers).get("Authorization")).toBe("Bearer t");
  expect(JSON.parse(init!.body as string)).toEqual({ endpoint: ENDPOINT, expirationTime: null, keys: KEYS });
  expect(screen.getByText("On for the next 2 hours.")).toBeInTheDocument();

  await ui.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
  const [offUrl, offInit] = fetch.mock.calls[3]!;
  expect(offUrl).toBe("/api/matches/demo/push");
  expect(offInit!.method).toBe("DELETE");
  expect(JSON.parse(offInit!.body as string)).toEqual({ endpoint: ENDPOINT });
  expect(subscription).toBeNull();
});

test("turned on in this browser less than 2 hours ago, the switch shows on", async () => {
  const fetch = fakeApi(matches, key, { status: 201, body: { subscribed: true } });
  const ui = open();
  await ui.click(await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));

  // A new visit: the page is opened again.
  cleanup();
  fakeApi(matches, key);
  open();
  const toggle = await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" });
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
});

test("after 2 hours the server stops the alerts, so the switch shows off", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const fetch = fakeApi(matches, key, { status: 201, body: { subscribed: true } });
  const ui = open();
  await ui.click(await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));

  vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000 + 1000);
  cleanup();
  fakeApi(matches, key);
  open();
  const toggle = await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  vi.useRealTimers();
});

test("logged out, it asks the fan to log in first", async () => {
  fakeApi(matches, key);
  const ui = open(false);
  await ui.click(await screen.findByRole("link", { name: "Log in to get wicket alerts" }));
  expect(await screen.findByText("Log in page")).toBeInTheDocument();
});

test("if notifications are blocked, it says how to allow them and turns nothing on", async () => {
  requestPermission.mockResolvedValue("denied");
  const fetch = fakeApi(matches, key);
  const ui = open();
  const toggle = await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" });
  await ui.click(toggle);
  expect(await screen.findByText("Notifications are blocked for this site. Allow them in your browser's settings to get wicket alerts."))
    .toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(pushManager.subscribe).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("if the server can't save it, the switch stays off and says so", async () => {
  fakeApi(matches, key, { status: 500 });
  const ui = open();
  const toggle = await screen.findByRole("switch", { name: "Wicket alerts for India v Australia" });
  await ui.click(toggle);
  expect(await screen.findByText("Couldn't turn on wicket alerts. Try again.")).toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-checked", "false");
});

test("when the server has no push key, there is no switch", async () => {
  const fetch = fakeApi(matches, { status: 404, body: { error: "Wicket alerts are not set up" } });
  open();
  await screen.findByRole("link", { name: /India v Australia/ });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  expect(screen.queryByText(/wicket alerts/i)).not.toBeInTheDocument();
});

test("a browser without push never asks the server for its key", async () => {
  vi.stubGlobal("PushManager", undefined);
  const fetch = fakeApi(matches, key);
  open();
  await screen.findByRole("link", { name: /India v Australia/ });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
});
