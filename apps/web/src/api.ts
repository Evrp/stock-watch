type ApiOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message = `Request failed with HTTP ${status}`,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T = unknown>(
  path: `/${string}`,
  { method = "GET", body, signal, headers }: ApiOptions = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers:
      body === undefined
        ? headers
        : { ...headers, "Content-Type": "application/json" },
    cache: "no-store",
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
    signal,
  });

  if (!response.ok) {
    let message = `Request failed with HTTP ${response.status}`;
    if (response.status < 500) {
      try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body.message === "string") message = body.message;
      } catch {
        // Keep the status fallback when the response has no JSON body.
      }
    }
    throw new ApiError(response.status, message);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
