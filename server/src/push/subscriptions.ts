import type { Pool } from "pg";

/** A browser's push subscription, as its PushManager gives it. */
export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

// The browsers' own push services: Chrome, Edge and Android (Google), Firefox (Mozilla), Safari
// (Apple) and Windows. The server sends to a subscription's address, so any other address is
// refused: otherwise a fan could make the server call anything, inside its own network included.
const PUSH_SERVICES = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];

/** The subscription, if it is whole and points at a browser's push service; otherwise null. */
export function parseSubscription(body: unknown): PushSubscription | null {
  const { endpoint, keys } = (body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 1000) return null;
  const p256dh = keys?.p256dh;
  const auth = keys?.auth;
  if (typeof p256dh !== "string" || !p256dh || p256dh.length > 200) return null;
  if (typeof auth !== "string" || !auth || auth.length > 100) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || !PUSH_SERVICES.some((host) => host.test(url.hostname))) return null;
  return { endpoint, keys: { p256dh, auth } };
}

/** Saves a subscription, or renews it if this browser already has one. */
export async function saveSubscription(pool: Pool, userId: number, matchId: string, sub: PushSubscription) {
  await pool.query(
    `INSERT INTO push_subscriptions (endpoint, user_id, match_id, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, match_id = $3, p256dh = $4, auth = $5, created_at = now()`,
    [sub.endpoint, userId, matchId, sub.keys.p256dh, sub.keys.auth],
  );
}

/** Removes a fan's own subscription; someone else's stays. */
export async function removeSubscription(pool: Pool, userId: number, endpoint: string) {
  await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [endpoint, userId]);
}

/** Subscriptions for a match turned on within the last `forMs`. */
export async function activeSubscriptions(pool: Pool, matchId: string, forMs: number): Promise<PushSubscription[]> {
  const { rows } = await pool.query<{ endpoint: string; p256dh: string; auth: string }>(
    `SELECT endpoint, p256dh, auth FROM push_subscriptions
      WHERE match_id = $1 AND created_at > now() - make_interval(secs => $2)`,
    [matchId, forMs / 1000],
  );
  return rows.map(({ endpoint, p256dh, auth }) => ({ endpoint, keys: { p256dh, auth } }));
}

/** Drops a subscription its push service says is gone, and any that have run their time. */
export async function forgetSubscription(pool: Pool, endpoint: string) {
  await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
}
