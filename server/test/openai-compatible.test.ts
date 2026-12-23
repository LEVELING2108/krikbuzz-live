import { expect, test, vi } from "vitest";
import { AiError } from "../src/ai/generate.js";
import { createOpenAiCompatible } from "../src/ai/openai-compatible.js";

const request = { instruction: "Reply ALLOW or BLOCK", input: "nice six", maxOutputTokens: 64 };
const options = {
  name: "Groq",
  baseUrl: "https://api.groq.com/openai/v1",
  apiKey: "test-key",
  model: "llama-test",
};

/** A stand-in for fetch that answers like a chat completions endpoint. */
function fakeApi(answer: object, status = 200) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(answer), { status }),
  );
}
const reply = (message: object, finish_reason = "stop") => ({ choices: [{ message, finish_reason }] });

test("the request goes to chat completions with the key in a header", async () => {
  const fetch = fakeApi(reply({ role: "assistant", content: "ALLOW" }));
  expect(await createOpenAiCompatible({ ...options, fetch })(request)).toEqual({ text: "ALLOW" });

  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe("https://api.groq.com/openai/v1/chat/completions");
  expect(new Headers(init!.headers).get("authorization")).toBe("Bearer test-key");
  expect(JSON.parse(String(init!.body))).toEqual({
    model: "llama-test",
    messages: [
      { role: "system", content: "Reply ALLOW or BLOCK" },
      { role: "user", content: "nice six" },
    ],
    max_completion_tokens: 64,
  });
});

test.each([
  ["a content filter", reply({ role: "assistant", content: null }, "content_filter")],
  ["a refusal message", reply({ role: "assistant", content: null, refusal: "I can't help with that." })],
])("%s counts as a refusal", async (_label, answer) => {
  const fetch = fakeApi(answer);
  expect(await createOpenAiCompatible({ ...options, fetch })(request)).toEqual({ refused: true });
});

test("an HTTP error keeps its status, so the chain can tell a full quota apart", async () => {
  const fetch = fakeApi({ error: { message: "rate limited" } }, 429);
  const failure = createOpenAiCompatible({ ...options, fetch })(request);
  await expect(failure).rejects.toThrow(AiError);
  await expect(failure).rejects.toMatchObject({ status: 429 });
});

test.each([
  ["no text", fakeApi(reply({ role: "assistant", content: null }))],
  ["no choices", fakeApi({ choices: [] })],
  ["a network failure", vi.fn(async () => Promise.reject(new Error("offline")))],
])("%s is reported as a failure", async (_label, fetch) => {
  await expect(createOpenAiCompatible({ ...options, fetch })(request)).rejects.toThrow(AiError);
});

test("a slow reply is abandoned after the timeout", async () => {
  const slow = vi.fn(
    (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)),
      ),
  );
  const generate = createOpenAiCompatible({ ...options, fetch: slow, timeoutMs: 20 });
  await expect(generate(request)).rejects.toThrow(AiError);
});

test("a reasoning model gets its extra fields, and room for its reasoning on top of the answer", async () => {
  const fetch = fakeApi(reply({ role: "assistant", content: "ALLOW" }));
  const generate = createOpenAiCompatible({
    ...options,
    fetch,
    extraBody: { reasoning_effort: "low", include_reasoning: false },
    extraOutputTokens: 400,
  });
  await generate(request);
  const body = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
  expect(body).toMatchObject({ reasoning_effort: "low", include_reasoning: false, max_completion_tokens: 464 });
});

test("the provider's own error message is kept, cut to 200 characters", async () => {
  const message = `The model \`old-model\` does not exist. ${"x".repeat(300)}`;
  const fetch = fakeApi({ error: { message, type: "invalid_request_error" } }, 404);
  const failure = createOpenAiCompatible({ ...options, fetch })(request);
  await expect(failure).rejects.toThrow("Groq answered HTTP 404: The model `old-model` does not exist.");
  await expect(failure).rejects.toSatisfy((error: Error) => error.message.length < 260);
});

test("a provider that names the output limit max_tokens gets it under that name", async () => {
  const fetch = fakeApi(reply({ role: "assistant", content: "ALLOW" }));
  await createOpenAiCompatible({ ...options, fetch, outputLimitField: "max_tokens" })(request);
  const body = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
  expect(body.max_tokens).toBe(64);
  expect(body).not.toHaveProperty("max_completion_tokens");
});
