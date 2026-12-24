import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  localStorage.clear();
  // Pages set the tab title, and nothing else resets it: without this a test can read the last one's.
  document.title = "";
  vi.unstubAllGlobals();
});

// jsdom doesn't scroll. Current browsers' scroll methods return a Promise, so the stand-ins do too:
// code that hands one back to React (an effect's return value) breaks here as it would there.
for (const method of ["scrollIntoView", "scrollTo", "scrollBy"] as const) {
  Object.defineProperty(Element.prototype, method, { configurable: true, value: () => Promise.resolve() });
}
