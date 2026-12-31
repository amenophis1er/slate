import type { MessageKind } from "../schemas.js";
import { messageKey } from "../keys.js";
import type { Store } from "../store.js";
import type { ItemThread, Message, ProjectNews, ShortMessage } from "../types.js";

/** Open questions an item shows with it; its thread has them all. */
export const MAX_THREAD_QUESTIONS = 10;
/** A project's own notes are current for so many days. */
export const NEWS_DAYS = 14;
/** Notes, and questions, of a project that are given to who starts work there, and how much of each. */
export const MAX_NEWS = 5;
export const NEWS_CHARS = 600;

export interface MessageRow {
  id: string;
  number: number;
  project_key: string | null;
  project_id: string;
  item_id: string | null;
  kind: MessageKind;
  text: string;
  todo: string | null;
  watch_out: string | null;
  branch: string | null;
  commit_sha: string | null;
  written_by: "user" | "agent" | null;
  name: string | null;
  client: string | null;
  for_user: number | null;
  answer: string | null;
  answered_by: "user" | "agent" | null;
  answer_name: string | null;
  answer_client: string | null;
  resolved_at: string | null;
  created_at: string;
}

/** Message rows with their project's key, for `toMessage`: `${MESSAGE_SELECT} WHERE …`. */
export const MESSAGE_SELECT = "SELECT m.*, p.key AS project_key FROM messages m JOIN projects p ON p.id = m.project_id";
const OPEN = "m.kind = 'question' AND m.resolved_at IS NULL";

export function toMessage(row: MessageRow): Message {
  const handoff = row.kind === "handoff";
  return {
    id: row.id,
    key: messageKey(row.project_key, row.number),
    projectId: row.project_id,
    itemId: row.item_id,
    kind: row.kind,
    text: handoff ? null : row.text,
    handoff: handoff ? { done: row.text, left: row.todo!, watchOut: row.watch_out, branch: row.branch, commit: row.commit_sha } : null,
    question:
      row.kind === "question"
        ? {
            to: row.for_user === 1 ? "user" : "agent",
            resolved: row.resolved_at === null ? null : { at: row.resolved_at, answer: row.answer, author: { by: row.answered_by, name: row.answer_name, client: row.answer_client } },
          }
        : null,
    author: { by: row.written_by, name: row.name, client: row.client },
    createdAt: row.created_at,
  };
}

/** What an item's detail carries of its thread, or null when it is empty. */
export function itemThread(store: Store, itemId: string): ItemThread | null {
  const { n, open } = store.db.prepare(`SELECT count(*) AS n, coalesce(sum(${OPEN}), 0) AS open FROM messages m WHERE m.item_id = ?`).get(itemId) as { n: number; open: number };
  if (n === 0) return null;
  const handoff = store.db.prepare(`${MESSAGE_SELECT} WHERE m.item_id = ? AND m.kind = 'handoff' ORDER BY m.number DESC LIMIT 1`).get(itemId) as MessageRow | undefined;
  const questions = open === 0 ? [] : (store.db.prepare(`${MESSAGE_SELECT} WHERE m.item_id = ? AND ${OPEN} ORDER BY m.number LIMIT ?`).all(itemId, MAX_THREAD_QUESTIONS) as unknown as MessageRow[]);
  return { count: n, openQuestions: open, handoff: handoff ? toMessage(handoff) : null, questions: questions.map(toMessage) };
}

/** How many questions are open on each item of a project that has some, in one query. */
export function openQuestions(store: Store, projectId: string): Map<string, number> {
  const rows = store.db.prepare(`SELECT m.item_id AS id, count(*) AS n FROM messages m WHERE m.project_id = ? AND m.item_id IS NOT NULL AND ${OPEN} GROUP BY m.item_id`).all(projectId) as { id: string; n: number }[];
  return new Map(rows.map((r) => [r.id, r.n]));
}

function short(row: MessageRow): ShortMessage {
  const message = toMessage(row);
  if (message.text === null || message.text.length <= NEWS_CHARS) return message;
  // Not in the middle of a character of two halves.
  return { ...message, text: `${message.text.slice(0, NEWS_CHARS).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`, cut: true };
}

/** What is current of a project's own messages, or null when nothing is. */
export function projectNews(store: Store, projectId: string, now: string): ProjectNews | null {
  const own = "m.project_id = ? AND m.item_id IS NULL";
  const since = new Date(Date.parse(now) - NEWS_DAYS * 86_400_000).toISOString();
  const notes = store.db.prepare(`${MESSAGE_SELECT} WHERE ${own} AND m.kind = 'note' AND m.created_at >= ? ORDER BY m.number DESC LIMIT ?`).all(projectId, since, MAX_NEWS) as unknown as MessageRow[];
  const questions = store.db.prepare(`${MESSAGE_SELECT} WHERE ${own} AND ${OPEN} AND m.for_user = 0 ORDER BY m.number LIMIT ?`).all(projectId, MAX_NEWS) as unknown as MessageRow[];
  if (notes.length + questions.length === 0) return null;
  const { n, open } = store.db.prepare(`SELECT count(*) AS n, coalesce(sum(${OPEN} AND m.for_user = 0), 0) AS open FROM messages m WHERE ${own}`).get(projectId) as { n: number; open: number };
  return { count: n, notes: notes.reverse().map(short), questions: questions.map(short), openQuestions: open };
}
