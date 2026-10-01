export type EventType =
  | "item.created"
  | "item.updated"
  | "item.moved"
  | "item.deleted"
  | "ref.added"
  | "ref.removed"
  | "link.added"
  | "link.removed"
  | "statuses.changed"
  | "project.created"
  | "project.updated"
  | "project.deleted"
  | "workspace.created"
  | "workspace.updated"
  | "workspace.deleted";

export interface RoadboardEvent {
  type: EventType;
  workspaceId: string;
  projectId?: string;
  id: string;
  revision?: number;
  at: string;
}

export type EventListener = (event: RoadboardEvent) => void;

export class EventBus {
  private listeners = new Set<EventListener>();

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: RoadboardEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a failing subscriber must not affect the writer or other subscribers
      }
    }
  }
}
