import path from "node:path";
import { SlateError } from "@slate/core";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

function snakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

/** Agent-facing output uses snake_case keys, matching the tool inputs. */
export function toSnake(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toSnake);
  if (value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [snakeKey(k), toSnake(v)]));
  }
  return value;
}

/** Tool results are snake_case JSON; a string result (a document such as a board file) is returned as is. */
export function ok(value: unknown): CallToolResult {
  if (typeof value === "string") return { content: [{ type: "text", text: value }] };
  return { content: [{ type: "text", text: JSON.stringify(toSnake(value), null, 2) }] };
}

export function fail(err: unknown): CallToolResult {
  const error =
    err instanceof SlateError ? toSnake(err.toJSON()) : { code: "internal", message: err instanceof Error ? err.message : String(err) };
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }, null, 2) }] };
}

/** Resolves a path argument against the caller's cwd; the server's own cwd is meaningless to a remote caller. */
export function callerPath(p: string, cwd: string | undefined): string {
  if (path.isAbsolute(p) || p === "~" || p.startsWith("~/")) return p;
  if (!cwd) throw new SlateError("invalid_argument", `relative path '${p}' needs cwd; pass an absolute path or cwd`);
  return path.resolve(cwd, p);
}
