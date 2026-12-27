import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { AuthProvider } from "../src/auth";
import { MatchList } from "../src/screens/MatchList";
import { fakeApi } from "./fake-api";

const demo = {
  id: "demo", teamA: "India", teamB: "Australia", status: "live",
  score: { innings: 1, runs: 50, wickets: 4, overs: "7.5", runRate: 6.38 },
};

// Forgets an offer a test left unused: it is kept for the whole visit, not for one screen.
afterEach(() => act(() => void window.dispatchEvent(new Event("appinstalled"))));

async function open() {
  fakeApi({ status: 200, body: { matches: [demo] } });
  render(<AuthProvider><MemoryRouter><MatchList /></MemoryRouter></AuthProvider>);
  await screen.findByRole("link", { name: /Open match/ });
  return userEvent.setup();
}

/** Chrome or Edge saying the app can be installed. */
function offer(outcome: "accepted" | "dismissed" = "accepted") {
  const prompt = vi.fn(async () => ({ outcome }));
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
  act(() => void window.dispatchEvent(event));
  return { prompt, event };
}

const button = () => screen.queryByRole("button", { name: "Install app" });

function onPhone(userAgent: string, installed = false) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: installed && query.includes("standalone") }));
}
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1";
afterEach(() => vi.restoreAllMocks());

test("the button shows once the browser can install the app, and opens its install window", async () => {
  const ui = await open();
  expect(button()).not.toBeInTheDocument();

  const { prompt, event } = offer();
  expect(event.defaultPrevented).toBe(true);
  // Found, not read at once: an offer can land just before the screen starts listening for it.
  await ui.click(await screen.findByRole("button", { name: "Install app" }));
  expect(prompt).toHaveBeenCalledOnce();
  // An offer works once, so the button goes until the browser makes another.
  expect(button()).not.toBeInTheDocument();
});

test("an offer made before the list shows is kept for it", async () => {
  offer();
  await open();
  expect(button()).toBeInTheDocument();
});

test("the button goes when the app is installed another way, such as from the browser's menu", async () => {
  await open();
  offer();
  act(() => void window.dispatchEvent(new Event("appinstalled")));
  expect(button()).not.toBeInTheDocument();
});

test("on an iPhone, which never offers, the button says how to install", async () => {
  onPhone(IPHONE);
  const ui = await open();
  await ui.click(button()!);
  expect(screen.getByRole("status")).toHaveTextContent("Tap Share, then Add to Home Screen.");
});

test("an iPhone that has the app open from its home screen shows no button", async () => {
  onPhone(IPHONE, true);
  await open();
  expect(button()).not.toBeInTheDocument();
});
