import { expect, test } from "vitest";
import { providersFor, type Job } from "../src/ai/shares.js";

const ALL = ["Gemini", "Groq", "OpenRouter", "Cloudflare"];
const share = (job: Job, keys: string[]) =>
  providersFor(job, keys.map((name) => ({ name, generate: async () => ({ text: "" }) }))).map((provider) => provider.name);

test("Ask and chat can use every provider, and are the only ones that use Groq", () => {
  expect(share("fan", ALL)).toEqual(["Gemini", "Groq", "OpenRouter", "Cloudflare"]);
  expect(share("live", ALL)).not.toContain("Groq");
  expect(share("background", ALL)).not.toContain("Groq");
});

test("commentary on watched balls starts with Cloudflare, which work nobody is waiting for never uses", () => {
  expect(share("live", ALL)).toEqual(["Cloudflare", "Gemini", "OpenRouter"]);
  expect(share("background", ALL)).toEqual(["Gemini", "OpenRouter"]);
});

test("balls a fan has just opened may use Cloudflare too, but only after the others", () => {
  expect(share("catch-up", ALL)).toEqual(["Gemini", "OpenRouter", "Cloudflare"]);
});

test("the summary of an innings a fan is watching may use Cloudflare too, but only after the others", () => {
  expect(share("watched-summary", ALL)).toEqual(["Gemini", "OpenRouter", "Cloudflare"]);
});

test("a job whose own providers have no key uses the ones that do", () => {
  expect(share("live", ["Groq"])).toEqual(["Groq"]);
  expect(share("background", ["Groq", "Cloudflare"])).toEqual(["Groq", "Cloudflare"]);
  expect(share("background", [])).toEqual([]);
});
