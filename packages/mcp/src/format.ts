import path from "node:path";
import { type ItemIssue, type ItemReviews, type ItemThread, type ProjectNews, SlateError } from "@slate/core";
import { briefNews, briefReviews, briefThread } from "./brief.js";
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

/** A record is one of these when it has their shape. */
const ITEM_KEY = /^([A-Z]{2,5})-\d+$/;
const ARTIFACT_KEY = /^([A-Z]{2,5})-A\d+$/;
const ISSUE_KEY = /^([A-Z]{2,5})-I\d+$/;
const PROJECT_KEY = /^[A-Z]{2,5}$/;

/**
 * The result with a `url` on each project, item, issue and artifact in it, where the UI shows that thing: `/SLT`,
 * `/SLT/board?item=SLT-42`, `/SLT/issues/SLT-I3`, `/SLT/artifacts/SLT-A3`; a focus gets its frame's (`/ME/artifacts/ME-A6/drop-coal`).
 * Records are told apart by their shape. Agents give these to the user rather than build addresses themselves.
 */
export function withLinks(value: unknown, base: string, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => withLinks(v, base, depth + 1));
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) out[k] = withLinks(v, base, depth + 1);
  const key = typeof record.key === "string" ? record.key : null;
  let url: string | null = null;
  if (key && ARTIFACT_KEY.test(key) && "kind" in record) url = `${base}/${ARTIFACT_KEY.exec(key)![1]}/artifacts/${key}`;
  else if (key && ITEM_KEY.test(key) && "status" in record && "title" in record) url = `${base}/${ITEM_KEY.exec(key)![1]}/board?item=${key}`;
  else if (key && ISSUE_KEY.test(key) && "state" in record) url = `${base}/${ISSUE_KEY.exec(key)![1]}/issues/${key}`;
  else if (key && PROJECT_KEY.test(key) && ((("path" in record || "noRepository" in record) && "workspaceId" in record) || "counts" in record)) url = `${base}/${key}`;
  if (url && !("url" in record)) out.url = url;
  // An earlier revision, when the artifact is another kind by now: what the current one is served as has no such pages.
  const past = record.currentKind !== undefined;
  // A site: where its pages are served.
  if (url && record.kind === "site" && key) out.site_url = `${base}/sites/${key}${past ? `@${String(record.revision)}` : ""}/`;
  // A design: a link to each frame, so an agent can point at one without making it up.
  const board = record.board as { frames?: unknown } | undefined;
  if (url && record.kind === "design" && (typeof record.content === "string" || Array.isArray(board?.frames))) {
    try {
      // From the content, or from the board in short that writes return in its place.
      const frames = ((typeof record.content === "string" ? JSON.parse(record.content) : board) as { frames?: { id?: unknown; name?: unknown }[] }).frames ?? [];
      const links = frames.filter((f) => typeof f.id === "string").map((f) => ({ id: f.id as string, name: f.name, url: `${url}/${encodeURIComponent(f.id as string)}` }));
      if (links.length > 0) {
        if (!past) out.frame_urls = links;
        // Its frames as files to hand on: SVG, and PNG at 1x and 2x (?frames=chosen for the chosen ones).
        out.kit_url = `${base}/api/artifacts/${key}/kit${past ? `?revision=${String(record.revision)}` : ""}`;
      }
    } catch {
      // Not readable: no frame links.
    }
  }
  // The focus: its artifact and frame.
  const artifact = out.artifact as { url?: string } | undefined;
  const frame = record.frame as { id?: string } | undefined;
  if (artifact?.url && frame?.id && "since" in record) out.url = `${artifact.url}/${encodeURIComponent(frame.id)}`;
  return out;
}

/** Issues an item shows in a result; it says how many there are. */
const ITEM_ISSUES = 10;

/**
 * The result with each item's `thread` as briefThread gives it, a project's messages as briefNews does, its `reviews` as briefReviews does, and its `issues` in short: the last seen ones, and `issueCount`. Who reported them is a program's
 * own text, which has no place in an item an agent works from; triage_issues has it, marked as such.
 */
export function briefItems(value: unknown, wholeThread = false): unknown {
  if (Array.isArray(value)) return value.map((v) => briefItems(v, wholeThread));
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const read = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, briefItems(v, wholeThread)]));
  const { projectMessages } = value as { projectMessages?: ProjectNews };
  if (projectMessages) read.projectMessages = briefNews(projectMessages);
  if (!("blocked" in read) || !("links" in read)) return read;
  const { thread, reviews } = value as { thread?: ItemThread; reviews?: ItemReviews };
  const out: Record<string, unknown> = { ...read, ...(thread ? { thread: briefThread(thread, wholeThread) } : {}), ...(reviews ? { reviews: briefReviews(reviews) } : {}) };
  if (!Array.isArray(out.issues)) return out;
  const all = out.issues as ItemIssue[];
  const latest = [...all].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, ITEM_ISSUES);
  return { ...out, issueCount: all.length, issues: latest.map(({ reporter: _, ...issue }) => issue) };
}

/** Tool results are snake_case JSON, compact because an agent pays for every character; a string result (a document such as a board file) is returned as is. */
export function ok(value: unknown, image?: Buffer | null): CallToolResult {
  if (typeof value === "string") return { content: [{ type: "text", text: value }] };
  const text = { type: "text" as const, text: JSON.stringify(toSnake(value)) };
  return { content: image ? [text, { type: "image", data: image.toString("base64"), mimeType: "image/png" }] : [text] };
}

/** A tool's result with a picture to show the agent beside it. */
export class Pictured {
  constructor(
    readonly value: unknown,
    readonly image: Buffer | null,
  ) {}
}

export function fail(err: unknown): CallToolResult {
  const error =
    err instanceof SlateError ? toSnake(err.toJSON()) : { code: "internal", message: err instanceof Error ? err.message : String(err) };
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }) }] };
}

/** Resolves a path argument against the caller's cwd; the server's own cwd is meaningless to a remote caller. */
export function callerPath(p: string, cwd: string | undefined): string {
  if (path.isAbsolute(p) || p === "~" || p.startsWith("~/")) return p;
  if (!cwd) throw new SlateError("invalid_argument", `relative path '${p}' needs cwd; pass an absolute path or cwd`);
  return path.resolve(cwd, p);
}
