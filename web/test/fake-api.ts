import { vi } from "vitest";

/** Stands in for fetch: each call gets the next reply, and the calls are kept for checking. */
export function fakeApi(...replies: { status: number; body?: unknown }[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const reply = replies.shift() ?? { status: 500 };
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

export const user = { id: 7, email: "priya@example.com", name: "Priya Sharma", role: "fan" };
