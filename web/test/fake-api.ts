import { vi } from "vitest";

/** Stands in for fetch: each call gets the next reply, and the calls are kept for checking. */
export function fakeApi(...replies: { status: number; body?: unknown; headers?: Record<string, string> }[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const reply = replies.shift() ?? { status: 500 };
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), {
      status: reply.status, headers: "headers" in reply ? reply.headers : undefined,
    });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

export const user = { id: 7, email: "priya@example.com", name: "Priya Sharma", role: "fan" };
