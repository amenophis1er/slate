import { baseUrl } from "./local.js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request(port: number, method: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`${baseUrl(port)}/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    let error: { code?: string; message?: string } = {};
    try {
      error = ((await res.json()) as { error?: typeof error }).error ?? {};
    } catch {
      // not JSON
    }
    throw new ApiError(error.message ?? `${method} ${path} answered ${res.status}`, error.code ?? "http", res.status);
  }
  return res;
}

/** A JSON call against the running server's REST API. Errors carry the server's code and message. */
export async function api<T>(port: number, method: string, path: string, body?: unknown): Promise<T> {
  return (await (await request(port, method, path, body)).json()) as T;
}

export async function apiText(port: number, path: string): Promise<string> {
  return (await request(port, "GET", path)).text();
}
