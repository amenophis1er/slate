// What the stdio proxy and the daemon agree on. Imports nothing and has its own entry (@slate/core/client-name), so that
// `slate mcp` does not load the rest of core, with the database.

/** The field of a tool call's `_meta` in which the stdio proxy tells the daemon its client's name. */
export const CLIENT_META = "slateboard/client";

const MAX_CLIENT_NAME = 100;

/** A name another program gives itself, fit to send, keep and show: printable, on one line, short. Null when nothing is left. */
export function clientName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  // Cut first: the name may be megabytes, and is read again for each call.
  const clean = name.slice(0, MAX_CLIENT_NAME * 10).replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim();
  return [...clean].slice(0, MAX_CLIENT_NAME).join("").trim() || null;
}
