import { AiError, type Generate } from "./generate.js";

export interface Provider {
  name: string;
  generate: Generate;
}

// Commentary makes far more calls than everything else and could use up every free quota. This one is
// kept for what a fan is waiting for: Ask, chat moderation and the innings summaries.
const RESERVED = "Groq";

/** The providers commentary may use: all but the reserved one, or that one when there is no other. */
export function withoutReserved(providers: Provider[]): Provider[] {
  const others = providers.filter((provider) => provider.name !== RESERVED);
  return others.length > 0 ? others : providers;
}

const QUOTA_PAUSE_MS = 10 * 60_000;

/**
 * Asks each provider in turn until one answers. A refusal is an answer, so it is not passed on.
 * A provider that reports its quota is used up is skipped for 10 minutes.
 */
export function createChain(
  providers: Provider[],
  { now = Date.now }: { now?: () => number } = {},
): Generate {
  const pausedUntil = new Map<string, number>();

  return async (request) => {
    for (const { name, generate } of providers) {
      if (now() < (pausedUntil.get(name) ?? 0)) continue;
      const started = now();
      try {
        return await generate(request);
      } catch (error) {
        // A full quota will not clear in seconds: stop asking this provider for a while.
        if (error instanceof AiError && error.status === 429) pausedUntil.set(name, now() + QUOTA_PAUSE_MS);
        const took = now() - started;
        console.error(`${name} did not answer after ${took} ms, so the next provider was tried:`, (error as Error).message);
      }
    }
    throw new AiError("No AI provider answered");
  };
}
