export type EventType =
  | "item.created"
  | "item.updated"
  | "item.moved"
  | "item.deleted"
  /** Its thread changed: a message was written, settled or deleted. The id is the item's, whose revision stays. */
  | "item.messages"
  /** Its reviews changed: one was started, filed or deleted, or findings were settled. Likewise. */
  | "item.reviews"
  /** How many more times it may wake who waits on it changed. Likewise. */
  | "item.wakes"
  | "ref.added"
  | "ref.removed"
  | "link.added"
  | "link.removed"
  | "statuses.changed"
  | "project.created"
  | "project.updated"
  | "project.deleted"
  /** The messages on the project itself changed: one was written, settled or deleted. */
  | "project.messages"
  | "workspace.created"
  | "workspace.updated"
  | "workspace.deleted"
  | "artifact.created"
  | "artifact.updated"
  | "artifact.deleted"
  | "issue.created"
  | "issue.updated"
  /** A file in the project's docs/architecture changed on disk (published by the directory's watch, not a transaction). */
  | "architecture.changed";

export interface SlateEvent {
  type: EventType;
  workspaceId: string;
  projectId?: string;
  id: string;
  revision?: number;
  at: string;
}

export type EventListener = (event: SlateEvent) => void;

export class EventBus {
  private listeners = new Set<EventListener>();

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: SlateEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a failing subscriber must not affect the writer or other subscribers
      }
    }
  }
}
