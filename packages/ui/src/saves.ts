import { useEffect, useSyncExternalStore } from "react";
import type { Artifact, Sheet } from "./api";
import { SaveQueue } from "./inOrder";

/** What an artifact's page shows of its saves. */
interface Shown {
  /** A sheet with the user's edits the server has not answered yet, so a cell shows what was typed at once. */
  sheet: Sheet | null;
  /**
   * A web page, a document whose tasks are ticked, or a drawing, as the user has it while a save of it is not answered
   * yet: the answers to earlier saves, and reads begun before the last, still tell of it as it was. When the last save
   * failed it stays, for the next to save too, as long as the artifact is at the revision it was `unsavedAt`.
   */
  text: { kind: Artifact["kind"]; content: string; unsavedAt?: number } | null;
  /** The content of a design's frames edited here, by frame, while a change to the board is not answered yet. */
  frames: Record<string, string>;
  /** What went wrong, for the user. */
  error: string | null;
}

/**
 * The changes an artifact's page saves: one queue whatever the change, so that nothing passes another, and what to show
 * meanwhile. Kept by artifact rather than by page on show: a user who leaves the artifact and comes back while its saves
 * wait goes on with the same queue, and sees what they had made.
 */
class ArtifactSaves {
  readonly queue = new SaveQueue(() => this.prune());
  /** The edits not answered yet, by what they are made to. */
  sheetRun = { unanswered: 0, refused: false };
  frameRun = { unanswered: 0, unsaved: {} as Record<string, string> };
  /**
   * With the revision the last answered save made, whether the last one failed, and the texts sent of which it is not
   * known whether they were saved.
   */
  textRun = { unanswered: 0, revision: 0, failed: false, unsure: [] as string[] };
  /** How many saves were refused because of what the artifact had become: each takes those waiting behind it along. */
  refusals = 0;
  /** The error on show is of a save that a later one can make good. */
  saveFailed = false;

  shown: Shown = { sheet: null, text: null, frames: {}, error: null };
  private listeners = new Set<() => void>();
  constructor(private readonly id: string) {}
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly current = () => this.shown;
  set(change: Partial<Shown>): void {
    if ("error" in change) this.saveFailed = false;
    this.shown = { ...this.shown, ...change };
    for (const listener of this.listeners) listener();
    this.prune();
  }

  /** Something is still to be saved, or to be told. */
  get open(): boolean {
    return this.queue.busy || this.sheetRun.unanswered + this.frameRun.unanswered + this.textRun.unanswered > 0 || this.shown.text !== null;
  }

  /** Forgotten once no page shows it and nothing is left to do or tell. */
  private prune(): void {
    if (this.listeners.size === 0 && !this.open && this.shown.error === null && byArtifact.get(this.id) === this) byArtifact.delete(this.id);
  }
}

const byArtifact = new Map<string, ArtifactSaves>();

/** The saves of an artifact, read by its page. */
export function useSaves(id: string): ArtifactSaves {
  let found = byArtifact.get(id);
  if (!found) byArtifact.set(id, (found = new ArtifactSaves(id)));
  const saves = found;
  useSyncExternalStore(saves.subscribe, saves.current);
  useEffect(() => {
    byArtifact.set(id, saves);
    return () => {
      // An error the user has seen goes with the page; that of a change still to be saved is there when they are back.
      if (!saves.open) saves.set({ error: null });
    };
  }, [id, saves]);
  return saves;
}

/**
 * A write against a revision, sent as the page is left behind one that may or may not have been saved: once for each.
 * Only one of the two can be taken, or the second changes nothing.
 */
export async function eitherRevision(revision: number, write: (revision: number) => Promise<Artifact>): Promise<Artifact> {
  const [after, before] = await Promise.allSettled([write(revision + 1), write(revision)]);
  const taken = [after, before].flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (taken.length === 0) throw (before as PromiseRejectedResult).reason;
  return taken.reduce((a, b) => (b.revision > a.revision ? b : a));
}
