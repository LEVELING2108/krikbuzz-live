import { vi } from "vitest";

let summaries: unknown[] = [];

/** What GET /api/matches/:id/summaries answers until the next fakeApi call. */
export function fakeSummaries(list: unknown[]) {
  summaries = list;
}

/**
 * Stands in for fetch: each call gets the next reply, and the calls are kept for checking.
 * Innings summaries are answered on their own (see fakeSummaries), so screens that load them
 * don't shift the replies meant for every other call.
 */
export function fakeApi(...replies: { status: number; body?: unknown; headers?: Record<string, string> }[]) {
  summaries = [];
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const reply = replies.shift() ?? { status: 500 };
    // A 204 has no body at all: Response refuses even an empty one.
    const body = reply.status === 204 ? null : reply.body === undefined ? "" : JSON.stringify(reply.body);
    return new Response(body, {
      status: reply.status, headers: "headers" in reply ? reply.headers : undefined,
    });
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.endsWith("/summaries") ? new Response(JSON.stringify({ summaries }), { status: 200 }) : fetch(url, init));
  return fetch;
}

export const user = { id: 7, email: "priya@example.com", name: "Priya Sharma", role: "fan" };
