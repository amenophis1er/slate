import { EventBus } from "../events.js";
import type { Store } from "../store.js";
import { createArchAutoService } from "./arch-auto.js";
import { createArchitectureService } from "./architecture.js";
import { createArtifactService } from "./artifacts.js";
import { type ServiceOptions, createCtx } from "./context.js";
import { createExportService } from "./export.js";
import { createRoadmapFileService } from "./roadmap-file.js";
import { createImportService } from "./import.js";
import { createItemService } from "./items.js";
import { createLinkService } from "./links.js";
import { createMoveService } from "./moves.js";
import { createOverviewService } from "./overview.js";
import { createPersonalService } from "./personal.js";
import { createPrService } from "./prs.js";
import { createProjectService } from "./projects.js";
import { createRefService } from "./refs.js";
import { createStatusService } from "./statuses.js";
import { createTodoService } from "./todos.js";
import { createTouchService } from "./touch.js";
import { createWorkspaceService } from "./workspaces.js";

export function createServices(store: Store, options: ServiceOptions = {}) {
  const ctx = createCtx(store, options);
  const events = new EventBus();
  store.attachBus(events);
  const workspaces = createWorkspaceService(ctx);
  const projects = createProjectService(ctx);
  const statuses = createStatusService(ctx);
  const refs = createRefService(ctx);
  const prs = createPrService(ctx);
  const links = createLinkService(ctx);
  const items = createItemService(ctx, refs, links);
  const moves = createMoveService(ctx);
  const exporter = createExportService(workspaces, projects, items);
  const roadmapFile = createRoadmapFileService(ctx, exporter);
  const importer = createImportService(ctx, projects, statuses, items, refs, links, roadmapFile);
  const overview = createOverviewService(ctx);
  const todos = createTodoService(ctx, items, statuses);
  const architecture = createArchitectureService(ctx, events);
  const touch = createTouchService(ctx, items);
  const archAuto = createArchAutoService(ctx);
  const artifacts = createArtifactService(ctx);
  const personal = createPersonalService(ctx, projects, options.personalRoot);
  return { store, events, workspaces, projects, statuses, items, moves, refs, prs, links, export: exporter, import: importer, overview, todos, roadmapFile, architecture, archAuto, touch, artifacts, personal };
}

export type Services = ReturnType<typeof createServices>;
export type { ServiceOptions } from "./context.js";
