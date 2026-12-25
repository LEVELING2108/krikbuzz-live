import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createClient } from "redis";
import type { Limits } from "../chat/rate-limit.js";
import type { Bus, LiveMessage } from "./bus.js";
import type { Lock, LockTiming } from "./leader.js";

/** What instances share through Redis: the messages for fans, the chat and Ask limits, and the simulator lock. */
export interface RedisShared {
  /** Names this instance in the logs and in the X-Instance header. */
  instance: string;
  bus: Bus;
  limits: Limits;
  lock(timing: LockTiming): Lock;
  close(): Promise<void>;
}

// A sliding window in a sorted set: one entry per action, scored by its time. Run in Redis as one
// step, with Redis's own clock, so two instances can't both take the last slot. Returns 0 when
// allowed, or how many milliseconds until a slot frees up.
const TAKE = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local window = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, tonumber(oldest[2]) + window - now)
end
redis.call('ZADD', KEYS[1], now, now .. '-' .. ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return 0`;

// Takes the lock if it is free, or renews it for the instance already holding it.
const HOLD = `
local holder = redis.call('GET', KEYS[1])
if holder == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
if not holder then redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1 end
return 0`;

// Lets go only of a lock this instance still holds: an expired one may belong to another by now.
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

/**
 * Whether Redis answers within timeoutMs. Checked before starting 2 instances: if Redis is down,
 * the server starts as one instance instead of waiting, so the live link stays up.
 */
export async function redisReachable(url: string, timeoutMs: number): Promise<boolean> {
  const client = createClient({ url, socket: { connectTimeout: timeoutMs, reconnectStrategy: false } });
  client.on("error", () => {}); // The result says what happened.
  let timer: NodeJS.Timeout | undefined;
  const giveUp = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), timeoutMs)));
  try {
    const answered = client.connect().then(async () => (await client.ping()) === "PONG");
    return await Promise.race([answered, giveUp]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    // A client that never connected is already closed, and says so by throwing.
    if (client.isOpen) client.destroy();
  }
}

/**
 * Connects to Redis (or Valkey): one connection for commands, and one that only listens, as Redis
 * requires for pub/sub. `rediss://` URLs, as Aiven gives, use TLS.
 */
export async function connectRedis(url: string, { prefix = "krikbuzz" } = {}): Promise<RedisShared> {
  const instance = `${hostname()}-${process.pid}-${randomUUID().slice(0, 6)}`;
  const client = createClient({ url });
  // Without a listener, a dropped connection would crash the process; the client reconnects itself.
  client.on("error", (error: Error) => console.error("Redis:", error.message));
  const listener = client.duplicate();
  listener.on("error", (error: Error) => console.error("Redis listener:", error.message));
  await Promise.all([client.connect(), listener.connect()]);

  const channel = `${prefix}:live`;
  let deliver: (matchId: string, message: LiveMessage) => void = () => {};
  await listener.subscribe(channel, (raw) => {
    try {
      const { from, matchId, message } = JSON.parse(raw) as { from: string; matchId: string; message: LiveMessage };
      // This instance delivered its own message when it published it.
      if (from !== instance) deliver(matchId, message);
    } catch (error) {
      console.error("Redis: unreadable message:", error);
    }
  });

  const bus: Bus = {
    publish(matchId, message) {
      deliver(matchId, message);
      // One connection sends its commands in order, so other instances get messages in order too.
      client.publish(channel, JSON.stringify({ from: instance, matchId, message })).catch((error: Error) => {
        console.error("Redis: could not publish:", error.message);
      });
    },
    subscribe: (to) => void (deliver = to),
    close: async () => {},
  };

  const limits: Limits = {
    limiter(name, limit, windowMs) {
      return {
        async take(key) {
          try {
            const wait = Number(await client.eval(TAKE, {
              keys: [`${prefix}:limit:${name}:${key}`],
              arguments: [String(windowMs), String(limit), randomUUID()],
            }));
            return wait === 0 ? { allowed: true } : { allowed: false, retryAfterMs: wait };
          } catch (error) {
            // Without Redis the count can't be shared: let the fan through rather than fail the request.
            console.error(`Redis: ${name} limit not counted:`, error instanceof Error ? error.message : error);
            return { allowed: true };
          }
        },
      };
    },
  };

  const lock = ({ ttlMs }: LockTiming): Lock => {
    const key = `${prefix}:simulator-lock`;
    return {
      hold: async () => Number(await client.eval(HOLD, { keys: [key], arguments: [instance, String(ttlMs)] })) === 1,
      release: async () => void (await client.eval(RELEASE, { keys: [key], arguments: [instance] })),
    };
  };

  return {
    instance,
    bus,
    limits,
    lock,
    async close() {
      await Promise.allSettled([listener.close(), client.close()]);
    },
  };
}
