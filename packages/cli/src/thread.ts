import type { ItemDetail, Message, MessageKind, MessageList, WaitingQuestion, WorkspaceWithCounts } from "@slate/core";
import { LEFT, authorName, briefMessage, said } from "@slate/mcp/brief";
import { byNameOrId, contextProject, itemFor, label } from "./client.js";
import { api } from "./http.js";

const q = encodeURIComponent;

/** The time here, as 2026-12-31 18:05. */
export const time = (at: string) => new Date(at).toLocaleString("sv-SE").slice(0, 16);
const indented = (text: string, by: string) => text.split("\n").map((l) => (l ? `${by}${l}` : ""));

/** One message in lines: who and when, then its words. */
export function messageLines(message: Message, indent = "  "): string[] {
  const { kind, question, handoff } = message;
  const what = kind !== "question" ? kind : `question to ${question!.to === "user" ? "the user" : "an agent"}, ${question!.resolved ? "resolved" : "open"}`;
  const head = [what, authorName(message.author), time(message.createdAt)].filter(Boolean).join(" · ");
  const part = (name: string, text: string | null) => (text === null ? [] : text.includes("\n") ? [`${indent}  ${name}:`, ...indented(text, `${indent}    `)] : [`${indent}  ${name}: ${text}`]);
  const where = handoff && [handoff.branch && `branch ${handoff.branch}`, handoff.commit && `commit ${handoff.commit.slice(0, 7)}`].filter(Boolean).join(" · ");
  return [
    `${indent}${label(message)}  ${head}`,
    ...(message.text === null ? [] : indented(message.text, `${indent}  `)),
    ...(handoff ? [...part("done", handoff.done), ...part("left", handoff.left), ...part("watch out", handoff.watchOut), ...(where ? [`${indent}  ${where}`] : [])] : []),
    ...(question?.resolved?.answer ? part(`answer${authorName(question.resolved.author) ? ` from ${authorName(question.resolved.author)}` : ""}`, question.resolved.answer) : []),
  ];
}

/** What was left on an item, for who takes it up: the last handoff and the open questions. */
export function pickedUp(item: ItemDetail, forProgram = false): string[] {
  const { thread } = item;
  if (!thread) return [];
  const { handoff, questions, openQuestions, count } = thread;
  const shown = [...(handoff ? [handoff] : []), ...questions];
  const more = count - shown.length;
  return [
    "",
    `  thread${openQuestions > questions.length ? `, ${openQuestions} questions open` : ""}`,
    ...(forProgram && shown.length ? [`    ${LEFT}`] : []),
    ...shown.flatMap((m) => messageLines(m, "    ")),
    ...(more > 0 ? [`    ${shown.length ? `${more} more` : `${count} message${count === 1 ? "" : "s"}`}: slate thread ${label(item)}`] : []),
  ];
}

export interface ReadOptions {
  item?: string;
  json?: boolean;
  forProgram?: boolean;
}

/** `slate thread [item]`: all of it, oldest first. */
export async function showThread(port: number, cwd: string, { item: ref, json, forProgram }: ReadOptions): Promise<string[]> {
  const { item } = await itemFor(port, cwd, ref);
  const { messages, openQuestions, wakes } = await api<MessageList>(port, "GET", `/items/${q(item.id)}/messages`);
  if (json) return [JSON.stringify({ item: { key: item.key, title: item.title }, openQuestions, ...(wakes === null ? {} : { wakes }), ...(messages.length ? { note: LEFT } : {}), messages: messages.map(briefMessage) })];
  const waiting = wakes === null ? [] : [wakes === 0 ? "no wake-ups are left: agents may not wait here until you allow more" : `agents may wait here: ${wakes} wake-up${wakes === 1 ? "" : "s"} left`];
  if (messages.length === 0) return [`nothing in the thread of ${label(item)}: ${item.title}`, ...waiting];
  return [...(forProgram ? [LEFT] : []), `${label(item)}  ${item.title}`, ...messages.flatMap((m) => ["", ...messageLines(m)]), ...(waiting.length ? ["", ...waiting] : [])];
}

/** `slate questions`: the open ones for the user, in every project, one workspace's or one project. */
export async function listQuestions(port: number, cwd: string, { workspace, project, json, forProgram }: Omit<ReadOptions, "item"> & { workspace?: string; project?: string }): Promise<string[]> {
  const within = [
    ...(workspace === undefined ? [] : [`workspaceId=${q(byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), workspace, "workspace").id)}`]),
    ...(project === undefined ? [] : [`projectId=${q((await contextProject(port, cwd, project)).id)}`]),
  ];
  const { count, questions } = await api<{ count: number; questions: WaitingQuestion[] }>(port, "GET", `/questions${within.length ? `?${within.join("&")}` : ""}`);
  if (json) return [JSON.stringify({ count, ...(count ? { note: LEFT } : {}), questions: questions.map((m) => ({ ...briefMessage(m), item: said({ key: m.item.key, title: m.item.title }), project: m.project.name })) })];
  if (count === 0) return ["no questions are waiting for you"];
  return [
    ...(forProgram ? [LEFT] : []),
    `${count} question${count === 1 ? "" : "s"} waiting for you; answer with slate thread resolve <question> "<answer>"`,
    ...questions.flatMap((m) => ["", `  ${m.project.name} · ${label(m.item)}  ${m.item.title}`, ...messageLines(m, "    ")]),
    ...(count > questions.length ? ["", `  and ${count - questions.length} more`] : []),
  ];
}

export interface PostOptions {
  item?: string;
  kind: MessageKind;
  text?: string;
  done?: string;
  left?: string;
  watchOut?: string;
  branch?: string;
  commit?: string;
  to?: "user" | "agent";
  by: string;
}

/** `slate thread note|ask|handoff`: a message on the item, else on the branch's. */
export async function postMessage(port: number, cwd: string, { item: ref, kind, text, to, by, ...handoff }: PostOptions): Promise<string[]> {
  const { item } = await itemFor(port, cwd, ref);
  const message = await api<Message & { after?: number }>(port, "POST", `/items/${q(item.id)}/messages`, { kind, name: by, cwd, ...(text === undefined ? {} : { text }), ...(to ? { to } : {}), ...(kind === "handoff" ? { handoff } : {}) });
  const { branch, commit } = message.handoff ?? {};
  const at = [branch && `branch ${branch}`, commit && `commit ${commit.slice(0, 7)}`].filter(Boolean).join(", ");
  const what = kind === "question" ? `asked ${message.question!.to === "user" ? "the user" : "an agent"}` : kind === "handoff" ? "handed off" : "noted";
  return [`${what} as ${label(message)} on ${label(item)}${at ? ` (${at})` : ""}: ${item.title}`, ...toWait(item, message)];
}

/** On an item where agents may wait: from where, so that what comes meanwhile is not missed. */
export const toWait = (item: { key: string | null; id: string }, { after }: { after?: number }): string[] => (after === undefined ? [] : [`  to wait for the next word on it: slate wait ${label(item)} --after ${after}`]);

/** The message `ref` names: a key or an id from anywhere, `M3` in the cwd's project. */
async function messageKey(port: number, cwd: string, ref: string): Promise<string> {
  const name = ref.trim();
  if (!name) throw new Error("no message given; pass a key, like SLT-M3");
  if (!/^m\d{1,9}$/i.test(name)) return name;
  return `${(await contextProject(port, cwd, undefined, `; give the whole key, like SLT-${name.toUpperCase()}`)).key}-${name.toUpperCase()}`;
}

/** `slate thread resolve <question> [<answer>]`. */
export async function resolveQuestion(port: number, cwd: string, options: { message: string; answer?: string; by: string }): Promise<string[]> {
  const message = await api<Message>(port, "POST", `/messages/${q(await messageKey(port, cwd, options.message))}/resolve`, { name: options.by, ...(options.answer === undefined ? {} : { answer: options.answer }) });
  return [`resolved ${label(message)}${message.question?.resolved?.answer ? "" : " without an answer"}`];
}

/** `slate thread rm <message>`: gone for good. */
export async function removeMessage(port: number, cwd: string, ref: string): Promise<string[]> {
  const message = await api<Message>(port, "GET", `/messages/${q(await messageKey(port, cwd, ref))}`);
  const item = await api<ItemDetail>(port, "GET", `/items/${q(message.itemId)}`);
  await api(port, "DELETE", `/messages/${q(message.id)}`);
  return [`deleted ${label(message)} (${message.kind}) from the thread of ${label(item)}`];
}

