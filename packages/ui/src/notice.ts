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
