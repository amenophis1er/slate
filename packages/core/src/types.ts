import type { LinkKind, RefType, StatusKind } from "./schemas.js";

export interface Workspace {
  id: string;
  name: string;
  rootPath: string;
  createdAt: string;
  updatedAt: string;
  missing: boolean;
}

export interface WorkspaceWithCounts extends Workspace {
  projectCount: number;
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  path: string;
  description: string | null;
  milestones: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  missing: boolean;
}

export interface ProjectDetail extends Project {
  statuses: Status[];
  inheritsStatuses: boolean;
}

export interface Status {
  key: string;
  label: string;
  position: number;
  kind: StatusKind;
  isDefault: boolean;
}

export interface Item {
  id: string;
  projectId: string;
  title: string;
  details: string | null;
  status: string;
  sortKey: string;
  milestone: string | null;
  priority: number;
  tags: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface Ref {
  id: string;
  itemId: string;
  type: RefType;
  target: string;
  label: string | null;
  createdAt: string;
}

export interface Link {
  fromId: string;
  toId: string;
  kind: LinkKind;
  createdAt: string;
}

export interface LinkedItem {
  id: string;
  projectId: string;
  title: string;
  status: string;
  done: boolean;
}

export interface ItemLinks {
  blockedBy: LinkedItem[];
  blocks: LinkedItem[];
  relates: LinkedItem[];
}

export interface ItemDetail extends Item {
  refs: Ref[];
  links: ItemLinks;
  blocked: boolean;
}

export interface ItemSummary {
  id: string;
  title: string;
  status: string;
  milestone: string | null;
  priority: number;
  tags: string[];
  refCount: number;
  blocked: boolean;
  revision: number;
}

export interface BoardColumn extends Status {
  count: number;
  items: ItemSummary[];
}

export interface Board {
  project: Project;
  columns: BoardColumn[];
}

export interface Context {
  workspace: Workspace | null;
  project: Project | null;
}

export interface ScanCandidate {
  path: string;
  name: string;
  registered: boolean;
}

export interface NextResult {
  item: ItemDetail | null;
  skippedBlocked: number;
}

export interface OverviewProject extends Project {
  /** Items per status kind. */
  counts: Record<StatusKind, number>;
  /** Items not in a done column that have an open blocker. */
  blocked: number;
  /** What get_next would return for this project, or null. */
  next: { id: string; title: string } | null;
}

export interface OverviewWorkspace extends Workspace {
  /** All projects, archived included (see `archived`), by name. */
  projects: OverviewProject[];
}

export interface Overview {
  workspaces: OverviewWorkspace[];
}

export type RefContent =
  | { ref: Ref; path: string; state: "ok"; size: number; content: string }
  | { ref: Ref; path: string; state: "binary"; size: number }
  | { ref: Ref; path: string; state: "missing" };
