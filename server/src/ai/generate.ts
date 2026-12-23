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
