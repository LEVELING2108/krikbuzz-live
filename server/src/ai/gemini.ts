import { AiError, type Generate } from "./generate.js";

export interface GeminiOptions {
  apiKey: string;
  model: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

/** One call to Gemini's generateContent. Throws an AiError if no answer comes back. */
export function createGemini({
  apiKey,
  model,
  fetch = globalThis.fetch,
  timeoutMs = 3000,
}: GeminiOptions): Generate {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  return async ({ instruction, input, maxOutputTokens }) => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        // In a header rather than the URL, so the key never shows up in logged URLs.
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: "user", parts: [{ text: input }] }],
          generationConfig: { maxOutputTokens },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AiError(`Gemini could not be reached: ${(error as Error).message}`);
    }
    if (!res.ok) throw new AiError(`Gemini answered HTTP ${res.status}`, res.status);

    const body = await res.json();
    const candidate = body.candidates?.[0];
    if (body.promptFeedback?.blockReason || candidate?.finishReason === "SAFETY") return { refused: true };
    const text = candidate?.content?.parts?.[0]?.text;
    if (typeof text !== "string") throw new AiError("Gemini sent no text");
    return { text };
  };
}
