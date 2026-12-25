/** A message for every fan of a match: a ball, a commentary line, chat, the leaderboard or a summary. */
export type LiveMessage = { type: string; [field: string]: unknown };
type Deliver = (matchId: string, message: LiveMessage) => void;

/**
 * Carries messages to every instance's hub. With one instance it delivers straight away; with
 * several, Redis pub/sub carries each message to the others (see redis.ts).
 */
export interface Bus {
  /** Delivers to this instance at once, then to the others. */
  publish(matchId: string, message: LiveMessage): void;
  /** Where this instance's messages, and those from other instances, are delivered. */
  subscribe(deliver: Deliver): void;
  close(): Promise<void>;
}

/** A single instance: nothing to share, so a message is delivered as it is published. */
export function localBus(): Bus {
  let deliver: Deliver = () => {};
  return {
    publish: (matchId, message) => deliver(matchId, message),
    subscribe: (to) => (deliver = to),
    close: async () => {},
  };
}

/**
 * Several instances in one process, for tests: a stand-in for Redis pub/sub. Each call gives one
 * instance's bus. Like the Redis bus, other instances get a message a moment later, not at once.
 */
export function memoryNetwork(): () => Bus {
  const instances = new Set<{ deliver: Deliver }>();
  return () => {
    const self = { deliver: (() => {}) as Deliver };
    instances.add(self);
    return {
      publish(matchId, message) {
        self.deliver(matchId, message);
        for (const other of instances) if (other !== self) setImmediate(() => other.deliver(matchId, message));
      },
      subscribe: (to) => (self.deliver = to),
      close: async () => void instances.delete(self),
    };
  };
}
