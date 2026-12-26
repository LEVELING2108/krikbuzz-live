import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createChain, withoutReserved } from "../src/ai/chain.js";
import { AiError, type Generate, type Generated } from "../src/ai/generate.js";

const request = { instruction: "Say hi", input: "{}", maxOutputTokens: 50 };

/** A stand-in provider that records how often it was asked. */
function provider(name: string, reply: Generated | Error) {
  const generate = vi.fn<Generate>(async () => {
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return { name, generate };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

test("the first provider's answer is used, and the others are not asked", async () => {
  const first = provider("first", { text: "from first" });
  const second = provider("second", { text: "from second" });
  expect(await createChain([first, second])(request)).toEqual({ text: "from first" });
  expect(first.generate).toHaveBeenCalledWith(request);
  expect(second.generate).not.toHaveBeenCalled();
});

test("when a provider fails, the next one answers", async () => {
  const first = provider("first", new AiError("down", 503));
  const second = provider("second", new Error("offline"));
  const third = provider("third", { text: "from third" });
  expect(await createChain([first, second, third])(request)).toEqual({ text: "from third" });
});

test("a refusal is an answer, so the next provider is not asked", async () => {
  const first = provider("first", { refused: true });
  const second = provider("second", { text: "from second" });
  expect(await createChain([first, second])(request)).toEqual({ refused: true });
  expect(second.generate).not.toHaveBeenCalled();
});

test("when every provider fails, the chain fails", async () => {
  const chain = createChain([provider("first", new Error("a")), provider("second", new Error("b"))]);
  await expect(chain(request)).rejects.toThrow(AiError);
  await expect(createChain([])(request)).rejects.toThrow(AiError);
});

test("a provider out of quota is skipped for 10 minutes, and the others are not", async () => {
  let now = 0;
  const first = provider("first", new AiError("quota", 429));
  const second = provider("second", { text: "from second" });
  const chain = createChain([first, second], { now: () => now });

  await chain(request);
  now += 9 * 60_000;
  expect(await chain(request)).toEqual({ text: "from second" });
  expect(first.generate).toHaveBeenCalledTimes(1);
  expect(second.generate).toHaveBeenCalledTimes(2);

  now += 60_000;
  await chain(request);
  expect(first.generate).toHaveBeenCalledTimes(2);
});

test("other failures do not pause a provider", async () => {
  const first = provider("first", new AiError("down", 503));
  const chain = createChain([first, provider("second", { text: "ok" })]);
  await chain(request);
  await chain(request);
  expect(first.generate).toHaveBeenCalledTimes(2);
});

test("a failure is logged with how long the provider took", async () => {
  const log = vi.mocked(console.error);
  await createChain([provider("slowpoke", new Error("timed out")), provider("second", { text: "ok" })])(request);
  expect(log).toHaveBeenCalledWith(expect.stringMatching(/^slowpoke did not answer after \d+ ms/), "timed out");
});

test("commentary leaves the reserved provider for Ask and chat, unless it is the only one", () => {
  const named = (...names: string[]) => names.map((name) => ({ name, generate: async () => ({ text: "" }) }));
  const left = (...names: string[]) => withoutReserved(named(...names)).map((provider) => provider.name);
  expect(left("Gemini", "Groq", "OpenRouter", "Cloudflare")).toEqual(["Gemini", "OpenRouter", "Cloudflare"]);
  expect(left("Groq")).toEqual(["Groq"]);
  expect(left()).toEqual([]);
});
