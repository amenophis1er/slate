import type { ArrivalKind, Waited } from "@slate/core";
import { itemFor, label } from "./client.js";
import { ApiError, api } from "./http.js";

const q = encodeURIComponent;

/** What `slate wait` ends with when nothing arrived in its time: not an error, and not something to read either. */
export const NOTHING_ARRIVED = 3;
/** One call of a wait, which goes on until its time is up. */
const CALL_SECONDS = 25;
const RETRY_MS = 2_000;

export interface WaitOptions {
  item?: string;
  kinds?: ArrivalKind[];
  after?: number;
  as?: string;
  minutes?: number;
}

/** `slate wait [item]`: until something arrives on it. Says which, by key; what it says is read with the commands it names. */
export async function waitFor(port: number, cwd: string, { item: ref, kinds, after, as, minutes = 60, json }: WaitOptions & { json?: boolean }, ms = minutes * 60_000): Promise<{ lines: string[]; code: number }> {
  const { item } = await itemFor(port, cwd, ref);
  const until = Date.now() + ms;
  const call = (from: number | undefined, seconds: number) => api<Waited>(port, "POST", `/items/${q(item.id)}/wait`, { ...(from === undefined ? {} : { after: from }), ...(kinds ? { kinds } : {}), ...(as ? { as } : {}), seconds });
  // Where it starts is known before it waits, so that a server that goes away meanwhile makes it miss nothing.
  let found = await call(after, 0);
  while (found.arrived.length === 0 && Date.now() < until) {
    try {
      found = await call(found.after, Math.min(CALL_SECONDS, Math.max(0, (until - Date.now()) / 1000)));
    } catch (err) {
      // It answered, and refuses. Otherwise it is being restarted or upgraded.
      if (err instanceof ApiError) throw err;
      if (Date.now() + RETRY_MS >= until) throw err;
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
  const { arrived, wakes, after: at } = found;
  const code = arrived.length > 0 ? 0 : NOTHING_ARRIVED;
  if (json) return { lines: [JSON.stringify({ item: item.key ?? item.id, arrived, after: at, wakes })], code };
  const again = ["slate wait", label(item), ...(kinds ? [`--for ${kinds.join(",")}`] : []), ...(as ? [`--as ${JSON.stringify(as)}`] : []), `--after ${at}`].join(" ");
  const read = [...new Set(arrived.map((a) => (a.kind === "review" ? "slate review" : "slate thread")))].map((c) => `${c} ${label(item)}`);
  return {
    lines: [
      ...(arrived.length > 0 ? [`arrived on ${label(item)}: ${arrived.map((a) => `${a.kind} ${a.key}`).join(", ")}`, `read it: ${read.join("; ")}`] : [`nothing arrived on ${label(item)}`]),
      wakes > 0 ? `to go on: ${again}  (${wakes} wake-up${wakes === 1 ? "" : "s"} left)` : `no wake-ups are left on ${label(item)}: the user decides whether this goes on`,
    ],
    code,
  };
}

/** `slate wait allow|off [item]`: for the user. */
export async function allowWakes(port: number, cwd: string, { item: ref, wakes }: { item?: string; wakes: number }): Promise<string[]> {
  const { item } = await itemFor(port, cwd, ref);
  await api(port, "PUT", `/items/${q(item.id)}/wakes`, { wakes });
  return [wakes === 0 ? `agents may not wait on ${label(item)}` : `agents may wait on ${label(item)}: ${wakes} wake-up${wakes === 1 ? "" : "s"}, then you are asked again`];
}
