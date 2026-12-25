import path from "node:path";
import { SlateError, invalid } from "../errors.js";
import { headCommit } from "../git.js";
import { itemKey, resolveMessageId, takeMessageNumber } from "../keys.js";
import { idSchema, messagePostSchema, messageResolveSchema, messagesWaitingSchema } from "../schemas.js";
import type { MessagePostInput, MessageResolveInput, MessagesWaitingInput } from "../schemas.js";
import type { Author, Message, MessageList, WaitingQuestion } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { caller } from "./moves.js";
import type { ProjectService } from "./projects.js";
import { type ItemRow, itemRow, projectRow, workspaceRow } from "./rows.js";
import { MESSAGE_SELECT, type MessageRow, toMessage } from "./thread.js";

/** Messages a thread takes: past it a new one is refused, so a program gone wrong cannot fill the database. */
export const MAX_MESSAGES = 500;
/** Questions listed as waiting for the user, the oldest first. */
export const MAX_WAITING = 200;

export function createMessageService(ctx: Ctx, projects: ProjectService) {
  const { store } = ctx;
  const db = store.db;
  const nameOf = (row: ItemRow) => itemKey(row.project_key ?? null, row.number) ?? row.id;

  function get(ref: string): Message {
    return toMessage(db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(resolveMessageId(store, parse(idSchema, ref))) as unknown as MessageRow);
  }

  function changed(item: ItemRow): void {
    ctx.emit("item.messages", { workspaceId: projectRow(store, item.project_id).workspace_id, projectId: item.project_id, id: item.id });
  }

  function author(name: string | undefined): Author {
    const who = caller();
    return { by: who?.by === "user" || who?.by === "agent" ? who.by : null, name: name ?? null, client: who?.client ?? null };
  }

  /** The whole thread of an item, oldest first. */
  function forItem(id: string): MessageList {
    const item = itemRow(store, parse(idSchema, id));
    const messages = (db.prepare(`${MESSAGE_SELECT} WHERE m.item_id = ? ORDER BY m.number`).all(item.id) as unknown as MessageRow[]).map(toMessage);
    return {
      item: { id: item.id, key: itemKey(item.project_key ?? null, item.number), title: item.title },
      openQuestions: messages.filter((m) => m.question && !m.question.resolved).length,
      messages,
    };
  }

  /** The branch and commit checked out at `cwd`, when it is in the item's project: nothing elsewhere, or where it cannot be read. */
  async function checkedOut(cwd: string, itemId: string): Promise<{ branch?: string; commit?: string }> {
    try {
      const { project, branch } = projects.resolve(cwd);
      if (project?.id !== itemRow(store, itemId).project_id) return {};
      const commit = await headCommit(cwd);
      return { ...(branch ? { branch } : {}), ...(commit ? { commit } : {}) };
    } catch {
      return {};
    }
  }

  async function post(input: MessagePostInput): Promise<Message> {
    const { itemId, kind = "note", text, handoff: given, to, name, cwd } = parse(messagePostSchema, input);
    // Read against the server's own directory, a relative one would name another project.
    if (cwd !== undefined && !path.isAbsolute(cwd)) throw invalid("cwd must be an absolute path");
    // Where the work is: named in part, the rest is not guessed, since it may be of another branch.
    const handoff = given && cwd !== undefined && given.branch === undefined && given.commit === undefined ? { ...given, ...(await checkedOut(cwd, itemId)) } : given;
    return store.tx(() => {
      const item = itemRow(store, itemId);
      const { n } = db.prepare("SELECT count(*) AS n FROM messages WHERE item_id = ?").get(item.id) as { n: number };
      if (n >= MAX_MESSAGES) {
        throw new SlateError("thread_full", `the thread of ${nameOf(item)} has ${MAX_MESSAGES} messages, the most it takes; this one was not kept. The user can delete some.`, { limit: MAX_MESSAGES });
      }
      const who = author(name);
      const id = ctx.newId();
      db.prepare(
        `INSERT INTO messages (id, number, project_id, item_id, kind, text, todo, watch_out, branch, commit_sha, written_by, name, client, for_user, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        takeMessageNumber(store, item.project_id),
        item.project_id,
        item.id,
        kind,
        handoff ? handoff.done : text!,
        handoff?.left ?? null,
        handoff?.watchOut ?? null,
        handoff?.branch ?? null,
        handoff?.commit ?? null,
        who.by,
        who.name,
        who.client,
        kind === "question" ? Number((to ?? (who.by === "user" ? "agent" : "user")) === "user") : null,
        ctx.now(),
      );
      changed(item);
      return get(id);
    });
  }

  /** Settles a question, with its answer when there is one. The same twice is made once; another answer to a settled one is refused. */
  function resolve(input: MessageResolveInput): Message {
    const { id, answer, name } = parse(messageResolveSchema, input);
    return store.tx(() => {
      const message = get(id);
      const called = message.key ?? message.id;
      if (!message.question) throw invalid(`${called} is a ${message.kind}; only a question is resolved`);
      const was = message.question.resolved;
      if (was) {
        if (answer === undefined || answer === was.answer) return message;
        throw new SlateError("conflict", `${called} was resolved already${was.answer === null ? ", without an answer" : ""}; write a note, or ask again`, { message });
      }
      const who = author(name);
      db.prepare("UPDATE messages SET resolved_at = ?, answer = ?, answered_by = ?, answer_name = ?, answer_client = ? WHERE id = ?").run(ctx.now(), answer ?? null, who.by, who.name, who.client, message.id);
      changed(itemRow(store, message.itemId));
      return get(message.id);
    });
  }

  function remove(ref: string): void {
    store.tx(() => {
      const message = get(ref);
      db.prepare("DELETE FROM messages WHERE id = ?").run(message.id);
      changed(itemRow(store, message.itemId));
    });
  }

  /** The open questions to the user in every project that is not archived, or in those of one workspace, the oldest first. */
  function waiting(input: MessagesWaitingInput = {}): { count: number; questions: WaitingQuestion[] } {
    const workspaceId = parse(messagesWaitingSchema, input).workspaceId ?? null;
    if (workspaceId !== null) workspaceRow(store, workspaceId);
    const from = `FROM messages m JOIN projects p ON p.id = m.project_id JOIN items i ON i.id = m.item_id
      WHERE m.kind = 'question' AND m.resolved_at IS NULL AND m.for_user = 1 AND p.archived = 0 AND (?1 IS NULL OR p.workspace_id = ?1)`;
    const { n } = db.prepare(`SELECT count(*) AS n ${from}`).get(workspaceId) as { n: number };
    const rows = db
      .prepare(`SELECT m.*, p.key AS project_key, p.name AS project_name, i.number AS item_number, i.title AS item_title ${from} ORDER BY m.created_at, m.rowid LIMIT ?2`)
      .all(workspaceId, MAX_WAITING) as unknown as (MessageRow & { project_id: string; project_name: string; item_number: number | null; item_title: string })[];
    return {
      count: n,
      questions: rows.map((r) => ({
        ...toMessage(r),
        item: { id: r.item_id, key: itemKey(r.project_key, r.item_number), title: r.item_title },
        project: { id: r.project_id, key: r.project_key, name: r.project_name },
      })),
    };
  }

  return { forItem, get, post, resolve, remove, waiting };
}

export type MessageService = ReturnType<typeof createMessageService>;
