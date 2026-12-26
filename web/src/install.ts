import { useSyncExternalStore } from "react";

/** Chrome's and Edge's offer to install the app. Not in TypeScript's types, as it isn't a standard. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
}

// The browser makes its offer once, soon after the page loads and on whichever screen is open, so it
// is caught here and kept until a screen has a button for it.
let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();

function setOffer(next: InstallOffer | null) {
  offer = next;
  listeners.forEach((listener) => listener());
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault(); // The app has its own button, so the browser needn't show a banner as well.
  setOffer(event as InstallOffer);
});
window.addEventListener("appinstalled", () => setOffer(null));

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Opens the browser's install window, or null while it has made no offer. An offer works once. */
export function useInstall(): (() => void) | null {
  const current = useSyncExternalStore(subscribe, () => offer);
  if (!current) return null;
  return () => {
    setOffer(null);
    current.prompt().catch(() => {
      // The browser took its offer back. Its menu can still install the app.
    });
  };
}

/** Whether this is an iPhone or iPad with the app not installed: they install from the Share menu only. */
export function installsFromShareMenu() {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  return apple && !installed;
}
