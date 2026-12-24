import { expect, test } from "vitest";
import { api, ApiError } from "../src/api";
import { fakeApi } from "./fake-api";

test("a logged-in request sends the token as Bearer, and the JSON reply comes back", async () => {
  const fetch = fakeApi({ status: 200, body: { matches: [] } });
  expect(await api("/api/matches", { token: "abc" })).toEqual({ matches: [] });
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("/api/matches");
  expect(new Headers(init!.headers).get("authorization")).toBe("Bearer abc");
});

test("a body is sent as JSON, and no token means no Authorization header", async () => {
  const fetch = fakeApi({ status: 201, body: { ok: true } });
  await api("/api/auth/login", { method: "POST", body: { email: "a@b.co" } });
  const init = fetch.mock.calls[0]![1]!;
  expect(init.method).toBe("POST");
  expect(init.body).toBe('{"email":"a@b.co"}');
  expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  expect(new Headers(init.headers).has("authorization")).toBe(false);
});

test("an error reply becomes an ApiError with the server's message and status", async () => {
  fakeApi({ status: 409, body: { error: "An account with this email already exists" } });
  const error = await api("/api/auth/signup", { method: "POST", body: {} }).catch((e) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 409, message: "An account with this email already exists" });
});

test("an error without a message, or no connection, still gets a readable one", async () => {
  fakeApi({ status: 502 });
  await expect(api("/api/matches")).rejects.toMatchObject({ status: 502, message: "Something went wrong. Try again." });
  fakeApi();
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  await expect(api("/api/matches")).rejects.toMatchObject({ status: 0, message: "No connection. Check your internet and try again." });
});

test("a refusal to slow down says how many seconds to wait", async () => {
  fakeApi({ status: 429, body: { error: "Slow down" }, headers: { "Retry-After": "6" } });
  await expect(api("/api/matches/demo/chat", { method: "POST", body: {} }))
    .rejects.toMatchObject({ status: 429, retryAfter: 6 });
  fakeApi({ status: 409, body: { error: "No" } });
  await expect(api("/api/x")).rejects.toMatchObject({ retryAfter: null });
});
