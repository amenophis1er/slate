import type { Author, Message } from "./api";

/**
 * Who wrote it, for the user: "You" is only what came from the page. A name is what the writer calls itself, so what
 * slate knows of it goes beside: an agent's answer must not read as yours.
 */
export function authorOf({ by, name, client }: Author): string {
  if (by === "user") return "You";
  if (by === "agent") return name ? `${name} (${client && client !== name ? `${client} ` : ""}agent)` : client ? `${client} (agent)` : "An agent";
  return name ? `${name} (terminal or script)` : "A terminal or script";
}

/** The same within a sentence: "answered by you". Only what slate says is lowered, never a name. */
export const byWhom = (author: Author) => {
  const said = authorOf(author);
  return author.by === "user" || !(author.name ?? author.client) ? said.charAt(0).toLowerCase() + said.slice(1) : said;
};

/** Messages a thread shows at first. */
export const SHOWN = 6;

/** The newest ones, and before them those that still matter: the last handoff, the open questions, and those in `keep`, which the user is at. */
export function shownOf(messages: Message[], keep: ReadonlySet<string> = new Set()): Message[] {
  const from = messages.length - SHOWN;
  const handoff = messages.findLast((m) => m.kind === "handoff");
  return messages.filter((m, i) => i >= from || m === handoff || keep.has(m.id) || (m.question !== null && m.question.resolved === null));
}

/** How many wake-ups the page allows at a time, as `slate wait allow` does. */
export const DEFAULT_WAKES = 6;

/** How a card stands with agents that wait on it. */
export function wakesLine(wakes: number | null): string {
  if (wakes === null) return "Agents may not wait on this card for each other.";
  if (wakes === 0) return "Agents waited on this card for each other. No wake-ups are left.";
  return `Agents may wait on this card for each other: ${wakes} wake-up${wakes === 1 ? "" : "s"} left.`;
}
