import { SlateError, invalid } from "../errors.js";
import { itemKey, resolveMessageId, takeMessageNumber } from "../keys.js";
import { idSchema, messagePostSchema, messageResolveSchema, messagesWaitingSchema } from "../schemas.js";
import type { MessagePostInput, MessageResolveInput, MessagesWaitingInput } from "../schemas.js";
import type { Author, Message, MessageList, ProjectMessageList, WaitingQuestion } from "../types.js";
import { arrive, waitFrom } from "./arrivals.js";
import { absolute, checkedOut } from "./checkout.js";
import { type Ctx, parse } from "./context.js";
import { caller } from "./moves.js";
import type { ProjectService } from "./projects.js";
import { type ItemRow, type ProjectRow, itemRow, projectRow, workspaceRow } from "./rows.js";
import { MESSAGE_SELECT, type MessageRow, toMessage } from "./thread.js";

/** Messages a thread takes, an item's or a project's own: past it a new one is refused, so a program gone wrong cannot fill the database. */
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

  /** Of the item it is on, or of the project itself. */
  function changed({ projectId, itemId }: Pick<Message, "projectId" | "itemId">): void {
    const { workspace_id: workspaceId } = projectRow(store, projectId);
    if (itemId === null) ctx.emit("project.messages", { workspaceId, projectId, id: projectId });
    else ctx.emit("item.messages", { workspaceId, projectId, id: itemId });
  }

  /** The project a message on no item is of. The personal space has none: it holds documents, and no work to talk about. */
  function projectOf(ref: string): ProjectRow {
    const project = projectRow(store, ref);
    if (project.personal === 1) throw invalid("the personal space takes no messages; name a project");
    return project;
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
      wakes: (db.prepare("SELECT wakes_left AS n FROM items WHERE id = ?").get(item.id) as { n: number | null }).n,
      messages,
    };
  }

  /** What is on the project itself, oldest first. */
  function forProject(ref: string): ProjectMessageList {
    const project = projectRow(store, parse(idSchema, ref));
    const messages = (db.prepare(`${MESSAGE_SELECT} WHERE m.project_id = ? AND m.item_id IS NULL ORDER BY m.number`).all(project.id) as unknown as MessageRow[]).map(toMessage);
    return { project: { id: project.id, key: project.key, name: project.name }, openQuestions: messages.filter((m) => m.question && !m.question.resolved).length, messages };
  }

  async function post(input: MessagePostInput): Promise<Message & { after?: number }> {
    const { itemId, projectId, kind = "note", text, handoff: given, to, name, cwd } = parse(messagePostSchema, input);
    absolute(cwd);
    // Where the work is: named in part, the rest is not guessed, since it may be of another branch.
    const handoff = given && cwd !== undefined && given.branch === undefined && given.commit === undefined ? { ...given, ...(await checkedOut(projects, cwd, itemRow(store, itemId!).project_id)) } : given;
    return store.tx(() => {
      const item = itemId === undefined ? null : itemRow(store, itemId);
      const project = item ? null : projectOf(projectId!);
      const on = item?.project_id ?? project!.id;
      const { n } = (item ? db.prepare("SELECT count(*) AS n FROM messages WHERE item_id = ?").get(item.id) : db.prepare("SELECT count(*) AS n FROM messages WHERE project_id = ? AND item_id IS NULL").get(on)) as { n: number };
      if (n >= MAX_MESSAGES) {
        throw new SlateError("thread_full", `${item ? `the thread of ${nameOf(item)}` : `the project ${project!.name}`} has ${MAX_MESSAGES} messages, the most it takes; this one was not kept. The user can delete some.`, { limit: MAX_MESSAGES });
      }
      const who = author(name);
      const id = ctx.newId();
      db.prepare(
        `INSERT INTO messages (id, number, project_id, item_id, kind, text, todo, watch_out, branch, commit_sha, written_by, name, client, for_user, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        takeMessageNumber(store, on),
        on,
        item?.id ?? null,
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
      const message = get(id);
      changed(message);
      // Nobody waits on a project.
      if (!item) return message;
      if (kind === "handoff" || message.question?.to === "agent") arrive(store, item.id, kind === "handoff" ? "handoff" : "question", { messageId: id }, who.name);
      return { ...message, ...waitFrom(store, item.id) };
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
      if (message.itemId !== null) arrive(store, message.itemId, "answer", { messageId: message.id }, who.name);
      changed(message);
      return get(message.id);
    });
  }

  function remove(ref: string): void {
    store.tx(() => {
      const message = get(ref);
      db.prepare("DELETE FROM messages WHERE id = ?").run(message.id);
      changed(message);
    });
  }

  /** The open questions to the user in every project that is not archived, or in those of one workspace, or in one project, archived or not; the oldest first. */
  function waiting(input: MessagesWaitingInput = {}): { count: number; questions: WaitingQuestion[] } {
    const { workspaceId = null, projectId: ref } = parse(messagesWaitingSchema, input);
    if (workspaceId !== null) workspaceRow(store, workspaceId);
    const projectId = ref === undefined ? null : projectRow(store, ref).id;
    const from = `FROM messages m JOIN projects p ON p.id = m.project_id LEFT JOIN items i ON i.id = m.item_id
      WHERE m.kind = 'question' AND m.resolved_at IS NULL AND m.for_user = 1 AND (p.archived = 0 OR p.id = ?2) AND (?1 IS NULL OR p.workspace_id = ?1) AND (?2 IS NULL OR p.id = ?2)`;
    const { n } = db.prepare(`SELECT count(*) AS n ${from}`).get(workspaceId, projectId) as { n: number };
    const rows = db
      .prepare(`SELECT m.*, p.key AS project_key, p.name AS project_name, i.number AS item_number, i.title AS item_title ${from} ORDER BY m.created_at, m.rowid LIMIT ?3`)
      .all(workspaceId, projectId, MAX_WAITING) as unknown as (MessageRow & { project_name: string; item_number: number | null; item_title: string | null })[];
    return {
      count: n,
      questions: rows.map((r) => ({
        ...toMessage(r),
        item: r.item_id === null ? null : { id: r.item_id, key: itemKey(r.project_key, r.item_number), title: r.item_title! },
        project: { id: r.project_id, key: r.project_key, name: r.project_name },
      })),
    };
  }

  return { forItem, forProject, get, post, resolve, remove, waiting };
}

export type MessageService = ReturnType<typeof createMessageService>;
