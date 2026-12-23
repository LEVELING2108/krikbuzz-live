import { AiError, httpError, type Generate } from "./generate.js";

export interface OpenAiCompatibleOptions {
  /** Used in error messages, such as "Groq". */
  name: string;
  /** The API's base URL, without the trailing /chat/completions. */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Extra request fields this provider or model needs, such as a reasoning setting. */
  extraBody?: Record<string, unknown>;
  /** Added to every output limit, for models whose hidden reasoning counts towards it. */
  extraOutputTokens?: number;
  /** The output limit's field name: OpenAI's current one, or the older one some providers use. */
  outputLimitField?: "max_completion_tokens" | "max_tokens";
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

/**
 * One call to a chat completions endpoint in OpenAI's format, as Groq, OpenRouter and Cloudflare offer.
 * Throws an AiError if no answer comes back.
 */
export function createOpenAiCompatible({
  name,
  baseUrl,
  apiKey,
  model,
  extraBody = {},
  extraOutputTokens = 0,
  outputLimitField = "max_completion_tokens",
  fetch = globalThis.fetch,
  timeoutMs = 3000,
}: OpenAiCompatibleOptions): Generate {
  const url = `${baseUrl}/chat/completions`;

  return async ({ instruction, input, maxOutputTokens }) => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: instruction },
            { role: "user", content: input },
          ],
          [outputLimitField]: maxOutputTokens + extraOutputTokens,
          ...extraBody,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AiError(`${name} could not be reached: ${(error as Error).message}`);
    }
    if (!res.ok) throw await httpError(name, res);

    const choice = (await res.json()).choices?.[0];
    if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) return { refused: true };
    const text = choice?.message?.content;
    if (typeof text !== "string" || !text) throw new AiError(`${name} sent no text`);
    return { text };
  };
}
