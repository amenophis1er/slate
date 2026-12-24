import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { savesNow } from "./saves";

/** Forms with something typed in them that only their own button saves. */
const drafts = new Set<object>();
/** What saves by itself after a moment, asked to do it now. */
const flushes = new Set<() => void>();

/** Tells that a form holds something not saved, as long as `unsaved`: the page is not reloaded from under it. */
export function useUnsaved(unsaved: boolean): void {
  useEffect(() => {
    if (!unsaved) return;
    const form = {};
    drafts.add(form);
    return () => void drafts.delete(form);
  }, [unsaved]);
}

/** `flush` is run before the page waits for its saves. Gives back how to stop that. */
export function beforeSettled(flush: () => void): () => void {
  flushes.add(flush);
  return () => void flushes.delete(flush);
}

/** `draft`: a form holds something the user has not saved. `lost`: something could not be saved. `slow`: it is still being saved. */
export type Settled = "saved" | "draft" | "lost" | "slow";

const LIMIT_MS = 15_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Saves what is being edited, and waits until the server has all of it: then the page can go without losing anything. */
export async function settled(qc: QueryClient, limit = LIMIT_MS): Promise<Settled> {
  const since = Date.now();
  // A field that saves when it is left does so now; so does the text being edited in a web page, a frame of its own.
  (document.activeElement as HTMLElement | null)?.blur?.();
  for (const flush of [...flushes]) flush();
  for (;;) {
    // Also before the first look: what was just asked for has to be on its way.
    await pause(50);
    if (drafts.size > 0) return "draft";
    const saves = savesNow();
    const mutations = qc.getMutationCache().getAll();
    if (saves === "lost" || mutations.some((m) => m.state.status === "error" && m.state.submittedAt >= since)) return "lost";
    if (saves === "saved" && qc.isMutating() === 0) return "saved";
    if (Date.now() - since > limit) return "slow";
  }
}
