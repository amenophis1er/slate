import type { MessageKind } from "../schemas.js";
import { messageKey } from "../keys.js";
import type { Store } from "../store.js";
import type { ItemThread, Message } from "../types.js";

/** Open questions an item shows with it; its thread has them all. */
export const MAX_THREAD_QUESTIONS = 10;

export interface MessageRow {
  id: string;
  number: number;
  project_key: string | null;
  item_id: string;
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
  const rows = store.db.prepare(`SELECT m.item_id AS id, count(*) AS n FROM messages m WHERE m.project_id = ? AND ${OPEN} GROUP BY m.item_id`).all(projectId) as { id: string; n: number }[];
  return new Map(rows.map((r) => [r.id, r.n]));
}
