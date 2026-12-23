/** A provider failed to answer. `status` is the HTTP status, when there was one. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The model's reply, or `refused` when it would not answer for safety reasons. */
export type Generated = { text: string } | { refused: true };

/** One request to a language model. Throws an error if no answer comes back. */
export type Generate = (request: {
  instruction: string;
  input: string;
  maxOutputTokens: number;
}) => Promise<Generated>;

const MAX_ERROR_MESSAGE = 200;

/**
 * An AiError for an HTTP error, with the provider's own message when it sent one, such as which
 * model was not found. These messages describe the request and never include the key.
 */
export async function httpError(name: string, res: Response): Promise<AiError> {
  let message = "";
  try {
    const text = await res.text();
    try {
      message = String(JSON.parse(text)?.error?.message ?? text);
    } catch {
      message = text;
    }
  } catch {
    // No body to read: the status alone will do.
  }
  message = message.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_MESSAGE);
  return new AiError(`${name} answered HTTP ${res.status}${message ? `: ${message}` : ""}`, res.status);
}
