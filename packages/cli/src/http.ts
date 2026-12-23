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

async function request(port: number, method: string, path: string, body?: unknown, ms = 30_000): Promise<Response> {
  const res = await fetch(`${baseUrl(port)}/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(ms),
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

/** A file the server makes, with the name it gives it, and what it says of it, if anything. */
export async function apiFile(port: number, path: string, ms?: number): Promise<{ name: string; body: Buffer; note: string | null }> {
  const res = await request(port, "GET", path, undefined, ms);
  const header = res.headers.get("content-disposition") ?? "";
  const name = /filename\*=UTF-8''(\S+)/.exec(header)?.[1] ?? /filename="([^"]+)"/.exec(header)?.[1];
  return { name: name ? decodeURIComponent(name) : "artifact", body: Buffer.from(await res.arrayBuffer()), note: decodeURIComponent(res.headers.get("slate-note") ?? "") || null };
}
