import type { Finding, FindingState, SettledFinding, Item, ItemDetail, Review, ReviewList, ReviewWithOthers } from "@slate/core";
import { REVIEWED, authorName, briefReview, said } from "@slate/mcp/brief";
import { contextProject, itemFor, label } from "./client.js";
import { ApiError, api } from "./http.js";
import { toWait } from "./thread.js";

const q = encodeURIComponent;
const time = (at: string) => new Date(at).toLocaleString("sv-SE").slice(0, 16);
const indented = (text: string, by: string) => text.split("\n").map((l) => (l ? `${by}${l}` : ""));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One finding in lines: how bad, where and what became of it, then its words. */
function findingLines(finding: Finding, indent: string): string[] {
  const { key, severity, file, line, text, state, settled } = finding;
  const where = file && `${file}${line === null ? "" : `:${line}`}`;
  const how = settled && [state === "duplicate" ? `duplicate of ${settled.duplicateOf}` : state, settled.commit && `in ${settled.commit.slice(0, 7)}`, authorName(settled.author) && `by ${authorName(settled.author)}`].filter(Boolean).join(" ");
  return [
    `${indent}${key}  ${[severity, where, how ?? "open"].filter(Boolean).join(" · ")}`,
    ...indented(text, `${indent}  `),
    ...(settled?.reason ? indented(`why: ${settled.reason}`, `${indent}  `) : []),
  ];
}

const VERDICT = { clear: "clear", changes: "asks for changes" };

function reviewLines(review: Review, all: boolean): string[] {
  const { verdict, state, author, commit, round, current, withheld, findings, summary } = review;
  const shown = all ? findings : findings.filter((f) => f.state === "open");
  const settled = findings.length - shown.length;
  const said = withheld ? "filed, held back while others review the same commit" : verdict ? VERDICT[verdict] : state === "writing" ? "being written" : "never filed";
  return [
    `  ${label(review)}  ${[said, authorName(author), `commit ${commit.slice(0, 7)}${current ? "" : ", out of date"}`, `round ${round}`, time(review.filedAt ?? review.createdAt)].filter(Boolean).join(" · ")}`,
    ...(summary ? indented(summary, "    ") : []),
    ...shown.flatMap((f) => findingLines(f, "    ")),
    ...(settled > 0 ? [`    ${plural(settled, "finding")} settled`] : []),
  ];
}

/** What an item's reviews come to, on one line, or none without reviews. */
export function reviewsLine(item: ItemDetail): string[] {
  const { reviews } = item;
  if (!reviews) return [];
  const { current, latest, openFindings } = reviews;
  const each = current.map((r) => `${r.verdict ?? (r.state === "writing" ? "being written" : "held back")} from ${authorName(r.author)}`);
  return [`  reviews  ${plural(openFindings, "open finding")}; commit ${latest.commit.slice(0, 7)}: ${each.join(", ") || "not reviewed"} (slate review ${label(item)})`];
}

export interface ReadReviews {
  item?: string;
  /** Settled findings too, and what is held back. */
  all?: boolean;
  as?: string;
  json?: boolean;
  forProgram?: boolean;
}

/** `slate review [item]`: every review, with the findings still open. */
export async function listReviews(port: number, cwd: string, { item: ref, all = false, as, json, forProgram }: ReadReviews): Promise<string[]> {
  const { item } = await itemFor(port, cwd, ref);
  const { latest, openFindings, reviews } = await api<ReviewList>(port, "GET", `/items/${q(item.id)}/reviews${await reading(port, cwd, { all, as })}`);
  if (json) return [JSON.stringify({ item: { key: item.key, title: item.title }, ...said({ latest: latest && said(latest) }), openFindings, ...(reviews.length ? { note: REVIEWED } : {}), reviews: reviews.map((r) => briefReview(r, !all)) })];
  if (reviews.length === 0) return [`no reviews of ${label(item)}: ${item.title}`];
  return [
    ...(forProgram ? [REVIEWED] : []),
    `${label(item)}  ${item.title}`,
    `  ${plural(openFindings, "open finding")}; latest commit ${latest!.commit.slice(0, 7)}${latest!.branch && latest!.fromBranch ? ` of ${latest!.branch}` : ""}`,
    ...reviews.flatMap((r) => ["", ...reviewLines(r, all)]),
  ];
}

async function reading(port: number, cwd: string, { all, as }: { all?: boolean; as?: string | undefined }): Promise<string> {
  const params = new URLSearchParams({ ...(all ? { all: "true" } : {}), ...(as === undefined ? {} : { as: await reviewKey(port, cwd, as) }) });
  return params.size ? `?${params}` : "";
}

/** `slate review show <review>`: one with all its findings. */
export async function showReview(port: number, cwd: string, { review: ref, all, as, json, forProgram }: Omit<ReadReviews, "item"> & { review: string }): Promise<string[]> {
  const review = await api<Review>(port, "GET", `/reviews/${q(await reviewKey(port, cwd, ref))}${await reading(port, cwd, { ...(all ? { all } : {}), as })}`);
  if (json) return [JSON.stringify({ note: REVIEWED, ...briefReview(review) })];
  return [...(forProgram ? [REVIEWED] : []), ...reviewLines(review, true)];
}

/** The review or finding `ref` names: a key or an id from anywhere, `R12` or `R12.3` in the cwd's project. */
async function reviewKey(port: number, cwd: string, ref: string): Promise<string> {
  const name = ref.trim();
  if (!name) throw new Error("no review given; pass a key, like SLT-R12");
  if (!/^r\d{1,9}(\.\d+)?$/i.test(name)) return name;
  return `${(await contextProject(port, cwd, undefined, `; give the whole key, like SLT-${name.toUpperCase()}`)).key}-${name.toUpperCase()}`;
}

export interface About {
  item?: string;
  pr?: string;
  commit?: string;
  branch?: string;
}
export interface Report {
  verdict: "clear" | "changes";
  summary?: string;
  findings?: unknown[];
}

/** What a review is of. Without an item, the pull request's or the branch's. */
async function about(port: number, cwd: string, { item, ...rest }: About) {
  return { cwd, ...(item === undefined ? {} : { itemId: (await itemFor(port, cwd, item)).item.id }), ...rest };
}

const others = (review: ReviewWithOthers) => (review.others.length ? [`  also reviewing it: ${review.others.map((o) => `${o.key} ${authorName(o.author)} (${o.state})`).join(", ")}`] : []);
const itemOf = (port: number, review: Review) => api<Item>(port, "GET", `/items/${q(review.itemId)}`);

/** `slate review start [item]`. */
export async function startReview(port: number, cwd: string, { by, ...what }: About & { by: string }): Promise<string[]> {
  const review = await api<ReviewWithOthers>(port, "POST", "/reviews", { ...(await about(port, cwd, what)), reviewer: by });
  const item = await itemOf(port, review);
  return [`started ${label(review)} of ${label(item)} at ${review.commit.slice(0, 7)}, round ${review.round}: ${item.title}`, ...others(review), `  file it with slate review file ${label(review)} --clear | --changes`];
}

/** What is given as the item may be a review's id, which reads like an item's. */
async function startedAs(port: number, { item, ...rest }: About, named: boolean): Promise<string | undefined> {
  if (item === undefined || !/^[\w-]{10}$/.test(item)) return undefined;
  const found = await api<Review>(port, "GET", `/reviews/${q(item)}`).catch((err: unknown) => {
    if (err instanceof ApiError && err.code === "not_found") return undefined;
    throw err;
  });
  const extra = [...Object.keys(rest), ...(named ? ["by"] : [])];
  if (found && extra.length > 0) throw new Error(`${label(found)} was started and has its commit and reviewer; leave out ${extra.map((k) => `--${k}`).join(", ")}`);
  return found?.id;
}

/** `slate review file <review>`, or a whole one at once for an item. `named`: who reviews was said, not taken from the terminal. */
export async function fileReview(port: number, cwd: string, { review: ref, by, named = false, report, ...what }: About & { review?: string; by: string; named?: boolean; report: Report }): Promise<string[]> {
  const started = ref ?? (await startedAs(port, what, named));
  const review =
    started === undefined
      ? await api<ReviewWithOthers>(port, "POST", "/reviews", { ...(await about(port, cwd, what)), reviewer: by, ...report })
      : await api<ReviewWithOthers>(port, "POST", `/reviews/${q(await reviewKey(port, cwd, started))}/file`, report);
  const item = await itemOf(port, review);
  return [`filed ${label(review)} of ${label(item)} at ${review.commit.slice(0, 7)}: ${VERDICT[review.verdict!]}, ${plural(review.findings.length, "finding")}`, ...others(review), ...toWait(item, review)];
}

/** `slate review fixed|declined|duplicate|reopen <finding>…`. */
export async function settleFindings(port: number, cwd: string, options: { findings: string[]; state: FindingState; commit?: string; reason?: string; of?: string; by: string }): Promise<string[]> {
  const { findings: refs, by, of, ...how } = options;
  const same = of === undefined ? {} : { of: await reviewKey(port, cwd, of) };
  const { findings } = await api<{ findings: SettledFinding[] }>(port, "POST", "/findings/settle", {
    name: by,
    findings: await Promise.all(refs.map(async (ref) => ({ finding: await reviewKey(port, cwd, ref), ...how, ...same }))),
  });
  return findings.map((f) => `${f.key} is ${f.state === "duplicate" ? `a duplicate of ${f.settled!.duplicateOf}` : f.state}${f.settled?.commit ? ` in ${f.settled.commit.slice(0, 7)}` : ""}`);
}

/** `slate review rm <review>`: gone for good. */
export async function removeReview(port: number, cwd: string, ref: string): Promise<string[]> {
  const review = await api<Review>(port, "GET", `/reviews/${q(await reviewKey(port, cwd, ref))}?all=true`);
  const item = await itemOf(port, review);
  await api(port, "DELETE", `/reviews/${q(review.id)}`);
  return [`deleted ${label(review)} of ${label(item)}, with ${plural(review.findings.length, "finding")}`];
}

/** Findings as JSON, one array of { severity, text, file?, line? }: what the server refuses in them, it says. */
export function findingsOf(text: string): unknown[] {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    read = null;
  }
  const list = Array.isArray(read) ? read : (read as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(list)) throw new Error('findings are a JSON array: [{ "severity": "high", "file": "src/a.ts", "line": 12, "text": "…" }]; nothing was filed');
  return list as unknown[];
}
