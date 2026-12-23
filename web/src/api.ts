/** An error reply from the API, or no reply at all (status 0). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  method?: "GET" | "POST";
  body?: unknown;
  /** Sent as "Authorization: Bearer <token>". */
  token?: string | null;
}

/** Calls the API and returns its JSON reply. Throws an ApiError carrying the server's message. */
export async function api<T = unknown>(path: string, { method = "GET", body, token }: Options = {}): Promise<T> {
  const headers = new Headers();
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "No connection. Check your internet and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, typeof data?.error === "string" ? data.error : "Something went wrong. Try again.");
  }
  return data as T;
}
