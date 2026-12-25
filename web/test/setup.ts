import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// The service worker's tests run in plain Node, with no page: only page tests get the page setup.
const page = typeof document !== "undefined";

afterEach(() => {
  vi.unstubAllGlobals();
  if (!page) return;
  cleanup();
  localStorage.clear();
  // Pages set the tab title, and nothing else resets it: without this a test can read the last one's.
  document.title = "";
});

// jsdom doesn't scroll. Current browsers' scroll methods return a Promise, so the stand-ins do too:
// code that hands one back to React (an effect's return value) breaks here as it would there.
for (const method of page ? (["scrollIntoView", "scrollTo", "scrollBy"] as const) : []) {
  Object.defineProperty(Element.prototype, method, { configurable: true, value: () => Promise.resolve() });
}
