import { useSyncExternalStore } from "react";
import type { CardPlace } from "./board";

/** One thing the page has to say about what the user just did; a newer one takes its place. */
export interface Notice {
  text: string;
  itemId: string;
  /** The move it is about, for one that can be undone: where the item was, the column it went to, and its revision there. */
  undo?: { projectId: string; from: CardPlace; to: string; revision: number };
}

let current: Notice | null = null;
const watching = new Set<() => void>();

export function say(notice: Notice | null): void {
  current = notice;
  for (const changed of watching) changed();
}

export const useNotice = () =>
  useSyncExternalStore(
    (changed) => {
      watching.add(changed);
      return () => watching.delete(changed);
    },
    () => current,
  );

/** Something a notice tells, and how often it happened while it was on show. */
export interface Told {
  text: string;
  times: number;
  /** The error it was last told for. */
  cause: unknown;
}

/**
 * `text` told while the notice still says `said`. The same words again would change nothing on the page, and be read out
 * to nobody: they count the times. One error that several saves sent as one share is told once.
 */
export function toldAgain(said: Told | null | undefined, text: string, cause: unknown): Told {
  if (said?.text !== text) return { text, times: 1, cause };
  return said.cause === cause ? said : { text, times: said.times + 1, cause };
}

export const wordsOf = ({ text, times }: Told) => (times === 1 || !text ? text : `${text.replace(/[.\s]*$/, "")}. This happened ${times} times.`);
