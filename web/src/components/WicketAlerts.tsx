import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../auth";
import type { Match } from "../types";

// The server stops a match's alerts this long after they're turned on (ALERTS_FOR_MS in
// server/src/instance.ts), so the switch shows off again after it too.
const ALERTS_FOR_MS = 2 * 60 * 60 * 1000;
const BLOCKED = "Notifications are blocked for this site. Allow them in your browser's settings to get wicket alerts.";

/** When this browser turned on a match's alerts, kept so the switch shows on in a later visit. */
const storageKey = (matchId: string) => `krikbuzz-alerts-${matchId}`;

/** Whether this browser can get push alerts at all: a service worker, a push manager and notifications. */
export function pushSupported() {
  return typeof window.PushManager !== "undefined" && typeof window.Notification !== "undefined" && "serviceWorker" in navigator;
}

/**
 * A switch for a match's wicket alerts in this browser. On asks to show notifications, subscribes
 * with the browser's push service, and gives that subscription to the server, which pushes to it
 * when a wicket falls. Off tells the server, then drops the subscription.
 */
export function WicketAlerts({ match, serverKey }: { match: Match; serverKey: string }) {
  const { user, call } = useAuth();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const path = `/api/matches/${encodeURIComponent(match.id)}/push`;

  // On in an earlier visit, and not yet stopped by the server: on, if the browser still has it.
  useEffect(() => {
    if (!user) return;
    const since = Number(localStorage.getItem(storageKey(match.id)));
    if (!since || Date.now() - since >= ALERTS_FOR_MS) return;
    let current = true;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => current && subscription && setOn(true), () => {});
    return () => {
      current = false;
    };
  }, [user, match.id]);

  if (!user) {
    return <p className="alerts"><Link to="/login?next=%2F">Log in to get wicket alerts</Link></p>;
  }

  const turnOn = async () => {
    const permission = await Notification.requestPermission();
    if (permission === "denied") setNote(BLOCKED);
    if (permission !== "granted") return;
    try {
      const { pushManager } = await navigator.serviceWorker.ready;
      const subscription = (await pushManager.getSubscription())
        ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(serverKey) }));
      await call(path, { method: "POST", body: subscription.toJSON() });
      localStorage.setItem(storageKey(match.id), String(Date.now()));
      setOn(true);
      setNote("On for the next 2 hours.");
    } catch {
      setNote("Couldn't turn on wicket alerts. Try again.");
    }
  };

  const turnOff = async () => {
    try {
      const { pushManager } = await navigator.serviceWorker.ready;
      const subscription = await pushManager.getSubscription();
      if (subscription) {
        await call(path, { method: "DELETE", body: { endpoint: subscription.endpoint } });
        await subscription.unsubscribe();
      }
      localStorage.removeItem(storageKey(match.id));
      setOn(false);
      setNote(null);
    } catch {
      setNote("Couldn't turn off wicket alerts. Try again.");
    }
  };

  const toggle = async () => {
    setBusy(true);
    setNote(null);
    await (on ? turnOff() : turnOn());
    setBusy(false);
  };

  return (
    <div className="alerts">
      <button type="button" role="switch" aria-checked={on} aria-label={`Wicket alerts for ${match.teamA} v ${match.teamB}`}
        className="alerts-switch" disabled={busy} onClick={() => void toggle()}>
        <span className="alerts-track" aria-hidden="true"><span className="alerts-thumb" /></span>
        Wicket alerts
      </button>
      {note && <p className="alerts-note" role="status">{note}</p>}
    </div>
  );
}

/** The server's key, sent in base64url, as the bytes the push manager wants. */
function keyBytes(base64url: string) {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
