import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  type Artifact,
  type ArtifactUpdateInput,
  MAX_SITE_BYTES,
  expandHome,
  siteFileContent,
  type DesignFrame,
  type Placement,
  parseDesign,
  parseSite,
  artifactKindSchema,
  commitShaSchema,
  SlateError,
  type Services,
  detailsSchema,
  idSchema,
  linkKindSchema,
  milestoneSchema,
  positionSchema,
  prioritySchema,
  refTypeSchema,
  artifactOpSchema,
  statusKeySchema,
  statusKindSchema,
  tagsSchema,
  titleSchema,
} from "@slate/core";
import { z } from "zod";
import { briefItem, briefOverview, briefProject } from "./brief.js";
import { artifactFile } from "./export.js";
import { Pictured, callerPath, fail, ok, withLinks } from "./format.js";
import { MAX_SHEET_FRAMES, renderFrames, touchedFrames } from "./render.js";

const cwd = z
  .string()
  .optional()
  .describe("Absolute working directory of the caller, used to resolve the current project when project_id is omitted.");
const projectId = idSchema.optional().describe("Project id. Optional when cwd is inside a registered project.");
const confirm = z.literal(true).describe("Must be true. Acknowledges that this deletion is irreversible.");
const expectedRevision = z
  .int()
  .min(1)
  .optional()
  .describe("If set and the item has changed since this revision, the call fails with 'conflict' and returns the current item.");
const placementShape = {
  position: positionSchema.optional().describe("'top' or 'bottom' of the destination column."),
  after: idSchema.optional().describe("Place directly after this item, which must already be in the destination column."),
  before: idSchema.optional().describe("Place directly before this item, which must already be in the destination column."),
};
const refShape = z.object({
  type: refTypeSchema.describe("file (path relative to the project root, optionally with lines: path#L40 or path#L40-80), url, commit (sha), pr (number or URL) or artifact (its key, SLT-A3, or A3 in the item's own project)."),
  target: z.string().min(1),
  label: z.string().optional(),
});
const addItemShape = {
  title: titleSchema,
  details: detailsSchema.optional().describe("Markdown body: acceptance criteria, notes, context."),
  status: statusKeySchema.optional().describe("Status key of the destination column. Defaults to the project's default column."),
  milestone: milestoneSchema.optional().describe("Phase label. Unknown names are appended to the project's milestone list."),
  priority: prioritySchema.optional().describe("0 none, 1 low, 2 medium, 3 high. Display only; does not affect get_next."),
  tags: tagsSchema.optional(),
  ...placementShape,
  refs: z.array(refShape).optional().describe("Links to specs, plans, URLs, commits, PRs or artifacts (SLT-A3), attached atomically."),
  blocked_by: z.array(idSchema).optional().describe("Ids of existing items that block this one."),
};

type AddItemArgs = z.output<z.ZodObject<typeof addItemShape>>;

function placement(args: { position?: "top" | "bottom" | undefined; after?: string | undefined; before?: string | undefined }): Placement {
  return { position: args.position, after: args.after, before: args.before };
}

function itemFields(args: AddItemArgs) {
  return {
    title: args.title,
    details: args.details,
    status: args.status,
    milestone: args.milestone,
    priority: args.priority,
    tags: args.tags,
    placement: placement(args),
    refs: args.refs,
    blockedBy: args.blocked_by,
  };
}

/** Tool arguments that name an item: each takes an id, a key (SLT-42), or a bare number with cwd. */
const ITEM_ARGS = ["item_id", "from_id", "to_id", "after", "before", "blocked_by"];
const itemId = idSchema.describe("The item: its id, its key (SLT-42), or its number (42) when cwd is inside its project.");

const CONVENTION =
  "Put the item key in commit messages (a trailing `slate: SLT-42` line, the item's `key`) so the board discovers the commits automatically; the item id works too. A commit that is only one step of a longer item says `slate: SLT-42 (part)`, so it does not finish the item; one that belongs to no item says `slate: none`.";

/** Rows search_items returns unless asked for more. */
const SEARCH_LIMIT = 50;

const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DESTROY: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

export function registerTools(server: McpServer, services: Services, baseUrl?: string): void {
  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    annotations: ToolAnnotations,
    handler: (args: z.output<z.ZodObject<S & { cwd: typeof cwd }>>) => unknown,
  ): void {
    server.registerTool(name, { description, inputSchema: { ...shape, cwd }, annotations }, (async (args: never) => {
      try {
        const out = await handler(withKeys(args));
        const [result, image] = out instanceof Pictured ? [out.value, out.image] : [out, null];
        return ok(baseUrl && typeof result !== "string" ? withLinks(result, baseUrl) : result, image);
      } catch (err) {
        return fail(err);
      }
    }) as never);
  }

  const project = (args: { project_id?: string | undefined; cwd?: string | undefined }) =>
    services.projects.require({ projectId: args.project_id, cwd: args.cwd });

  /** A bare item number (`42`) in an item argument names an item of the cwd's project: it becomes `SLT-42`. */
  function withKeys<A>(args: A): A {
    const a = args as Record<string, unknown>;
    const bare = (v: unknown) => typeof v === "string" && /^\d{1,9}$/.test(v.trim());
    const fields = ITEM_ARGS.filter((f) => bare(a[f]) || (Array.isArray(a[f]) && (a[f] as unknown[]).some(bare)));
    if (fields.length === 0) return args;
    const key = project(a as { project_id?: string; cwd?: string }).key;
    if (!key) return args;
    const toKey = (v: unknown) => (bare(v) ? `${key}-${String(v).trim()}` : v);
    const out = { ...a };
    for (const f of fields) out[f] = Array.isArray(a[f]) ? (a[f] as unknown[]).map(toKey) : toKey(a[f]);
    return out as A;
  }

  tool(
    "list_workspaces",
    "List every workspace (a named root directory grouping projects) with its project count. Read-only. Use to discover ids before other calls.",
    {},
    READ,
    () => services.workspaces.list(),
  );

  tool(
    "create_workspace",
    "Create a workspace for a root directory such as ~/Projects/personal. Gets the default statuses (backlog, planned, in_motion, to_test, done). Workspaces may not nest. Relative root_path resolves against cwd.",
    { name: z.string().min(1), root_path: z.string().min(1).describe("Directory that contains the workspace's repositories.") },
    WRITE,
    (a) => services.workspaces.create({ name: a.name, rootPath: callerPath(a.root_path, a.cwd) }),
  );

  tool(
    "update_workspace",
    "Rename a workspace, or point it at the folder it moved to (root_path): its projects move with it, keeping their place inside it.",
    {
      workspace_id: idSchema,
      name: z.string().min(1).optional(),
      root_path: z
        .string()
        .optional()
        .describe("The folder the workspace moved to (absolute, ~ or relative to cwd). It must exist and not overlap another workspace."),
    },
    WRITE,
    (a) =>
      services.workspaces.update({
        id: a.workspace_id,
        name: a.name,
        rootPath: a.root_path === undefined ? undefined : path.resolve(expandHome(callerPath(a.root_path, a.cwd))),
      }),
  );

  tool(
    "delete_workspace",
    "Permanently delete a workspace with all of its projects, items, refs, links and statuses. Irreversible. Files on disk are not touched. Only use when the user explicitly asks.",
    { workspace_id: idSchema, confirm },
    DESTROY,
    (a) => {
      services.workspaces.remove(a.workspace_id);
      return { ok: true };
    },
  );

  tool(
    "scan_workspace",
    "Find git repositories (directories with a .git dir or file) up to 3 levels under the workspace root. Read-only: nothing is registered. Each candidate has registered=true if it is already a project; register others with create_project.",
    { workspace_id: idSchema },
    READ,
    (a) => services.workspaces.scan(a.workspace_id),
  );

  tool(
    "get_overview",
    "Summarize everything at once: every workspace with all of its projects (id, key, name; archived ones flagged archived=true), each with item counts by status kind (backlog, active, review, done), the number of open blocked items, and next, the item get_next would pick ({id, title} or null). Project paths and settings are in list_projects. Read-only. Use it to answer 'what is going on across my projects' or to choose a project before get_board.",
    {},
    READ,
    () => briefOverview(services.overview()),
  );

  tool(
    "list_projects",
    "List projects, optionally within one workspace. Archived projects are hidden unless include_archived is true. A setting that is off or empty is left out, and arch_run is there only when the last run failed or was skipped. Read-only.",
    { workspace_id: idSchema.optional(), include_archived: z.boolean().optional() },
    READ,
    (a) => services.projects.list({ workspaceId: a.workspace_id, includeArchived: a.include_archived }).map(briefProject),
  );

  tool(
    "create_project",
    "Register a codebase directory as a project. The path must be inside a workspace root; workspace_id is inferred when omitted. Idempotent on path: registering an existing path returns the existing project. A relative path (e.g. '.') resolves against cwd.",
    { name: z.string().min(1), path: z.string().min(1), workspace_id: idSchema.optional(), description: z.string().optional() },
    WRITE,
    (a) => services.projects.create({ name: a.name, path: callerPath(a.path, a.cwd), workspaceId: a.workspace_id, description: a.description }),
  );

  tool(
    "update_project",
    "Rename a project, point it at the folder its repository moved to (path), change its key or description, turn git-driven moves, the roadmap file or self-updating architecture views on or off, reorder or replace its milestone list, or archive/unarchive it. Removing a milestone that items still use fails with milestone_in_use unless remap maps it to another milestone (or null for unscheduled).",
    {
      project_id: projectId,
      name: z.string().min(1).optional(),
      path: z
        .string()
        .optional()
        .describe(
          "The folder the project's repository moved to (absolute, ~ or relative to cwd). It must exist, be inside the project's workspace, be the top of its git repository if in one, and be no other project's path. Pass project_id: the old folder is gone, so cwd no longer finds the project.",
        ),
      description: z.string().nullable().optional(),
      milestones: z.array(milestoneSchema).optional().describe("Full ordered milestone list for the roadmap view."),
      remap: z.record(z.string(), milestoneSchema.nullable()).optional().describe("{ removedMilestone: newMilestone | null }"),
      archived: z.boolean().optional(),
      key: z.string().optional().describe("The project key, 2 to 5 letters: the prefix of item keys (SLT in SLT-42). Old keys keep resolving."),
      roadmap_file: z
        .string()
        .nullable()
        .optional()
        .describe("Keep the board as a markdown file in the project (e.g. docs/ROADMAP.md), rewritten after each change but never over a hand edit; null stops it."),
      arch_auto: z
        .boolean()
        .optional()
        .describe(
          "Keep the architecture views in the repository's docs/architecture: the server regenerates facts.json and the views (as `slate arch generate`) when HEAD moves, and once now; it never commits or touches components.json. Off, they are kept in slate's own copy outside the repository.",
        ),
      artifact_cdns: z
        .boolean()
        .optional()
        .describe(
          "Let this project's web pages and designs load libraries, styles and fonts from public CDNs (cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com, fonts.googleapis.com and fonts.gstatic.com). Off by default; change it only when the user asks.",
        ),
      git_transitions: z
        .boolean()
        .optional()
        .describe("Move items from git activity: a related commit moves a not-started item to the first active column; on the default branch, an active item to the first review column."),
    },
    WRITE,
    (a) => {
      const { id } = project(a);
      let result = services.projects.update({ id, name: a.name, path: a.path === undefined ? undefined : path.resolve(expandHome(callerPath(a.path, a.cwd))), key: a.key, description: a.description, milestones: a.milestones, remap: a.remap, gitTransitions: a.git_transitions, artifactCdns: a.artifact_cdns, roadmapFile: a.roadmap_file, archAuto: a.arch_auto });
      if (a.archived !== undefined) result = services.projects.archive({ id, archived: a.archived });
      return result;
    },
  );

  tool(
    "delete_project",
    "Permanently delete a project and all of its items, refs and links. Irreversible. The directory on disk is not touched. Only use when the user explicitly asks; prefer update_project with archived=true.",
    { project_id: idSchema, confirm },
    DESTROY,
    (a) => {
      services.projects.remove(a.project_id);
      return { ok: true };
    },
  );

  tool(
    "resolve_context",
    "Find the workspace and project for a directory (cwd, its ancestors, or a git worktree's main repo), the git branch checked out there, and the item that branch names (a `slate/SLT-42-…` branch from `slate start`, else null). Returns nulls when nothing matches. Use first when unsure which project or item you are on.",
    {},
    READ,
    (a) => {
      if (!a.cwd) throw new SlateError("no_context", "pass cwd to resolve the current workspace and project");
      return services.projects.resolve(a.cwd);
    },
  );

  tool(
    "get_board",
    "Show the project's board: columns in workflow order, each with its ordered items (id, title, milestone, priority, tags, ref_count, blocked, and blocked_by: the open blockers as {id, title}). Done columns list only a count unless include_done is true. Read-only.",
    { project_id: projectId, include_done: z.boolean().optional() },
    READ,
    (a) => services.items.board({ projectId: project(a).id, includeDone: a.include_done }),
  );

  tool(
    "export_board",
    "Return the project's board as a board file: markdown with YAML frontmatter for the columns and milestones, one '## Column' section per column, and one '- [ ] Title' checklist line per item carrying its metadata, refs and details. The same text `slate export` writes. Edit it and pass it to import_board to apply changes in bulk. Read-only.",
    { project_id: projectId },
    READ,
    (a) => services.export.project(project(a).id),
  );

  tool(
    "import_board",
    "Apply a board file (the export_board format) to the project in one transaction. Items with an id comment are updated, moved and reordered to match; lines without one ('- [ ] New title') create items; ticking a box moves the item to the first done column. Items the file lacks are kept unless prune is true. An item changed on the board since the file was exported is reported under conflicts and skipped unless force is true. Use dry_run first to see the plan.",
    {
      project_id: projectId,
      markdown: z.string().min(1).describe("The board file's full text."),
      dry_run: z.boolean().optional().describe("Report what would change without changing anything."),
      prune: z.boolean().optional().describe("Delete items, columns and milestones the file does not have. Deleted items are gone for good."),
      force: z.boolean().optional().describe("Apply items that changed on the board since the export instead of reporting conflicts."),
    },
    WRITE,
    (a) => services.import.project(project(a).id, a.markdown, { dryRun: a.dry_run, prune: a.prune, force: a.force }),
  );

  tool(
    "scan_todos",
    "List the TODO and FIXME comments in the project's files (git-ignored, binary, node_modules and .git files skipped), each with path, line, kind, text, its file ref target (path#L<line>) and the item that already tracks it (same file ref, or same title and path), or null. Read-only unless add is true: then each untracked comment becomes a backlog item titled from the comment, tagged todo or fixme, with that file ref. Running it again creates no duplicates.",
    { project_id: projectId, add: z.boolean().optional().describe("Create backlog items for the comments no item tracks yet.") },
    WRITE,
    async (a) => services.todos.scan({ projectId: project(a).id, add: a.add }),
  );

  tool(
    "add_item",
    `Add one roadmap item (feature or task) to a project. Lands at the bottom of its column unless position/after/before is given (pass at most one). Use refs to attach its spec or plan and blocked_by to record dependencies. To add several related items, prefer add_items. ${CONVENTION}`,
    { project_id: projectId, ...addItemShape },
    WRITE,
    (a) => services.items.create({ projectId: project(a).id, ...itemFields(a) }),
  );

  tool(
    "add_items",
    "Add several items to one project in a single transaction: all are created or none. They are appended in the given order. Link them afterwards with link_items when they depend on each other.",
    { project_id: projectId, items: z.array(z.object(addItemShape)).min(1) },
    WRITE,
    (a) => services.items.createMany({ projectId: project(a).id, items: a.items.map(itemFields) }),
  );

  tool(
    "get_item",
    "Get one item with its details, refs, links (blocked_by, blocks, relates) and derived blocked flag. Commit refs carry commit ({sha, short_sha, subject, author, date, project_id, project_name, project_path}, or null when no repository of the workspace has the sha). discovered_commits lists commits whose message mentions the item id but are not attached yet, from every project repository in the workspace. Read-only.",
    { item_id: itemId },
    READ,
    async (a) => {
      const [item, commits] = await Promise.all([services.items.getResolved(a.item_id), services.items.commits(a.item_id)]);
      return { ...item, discoveredCommits: commits.filter((c) => c.source === "discovered").map(({ refId: _, ...c }) => c) };
    },
  );

  tool(
    "get_item_commits",
    `List the commits related to an item, newest first: attached commit refs that exist in a git repository of the workspace (source 'ref', with ref_id) and commits reachable from HEAD whose message mentions the item id (source 'discovered'), searched in every project repository of the workspace, so a planning board finds commits made in sibling repositories. Each has sha, short_sha, subject, author, date and the project it came from (project_id, project_name, project_path). Walks at most limit commits back from each repository's HEAD (default 500). Read-only; git is read in-process, nothing is run. ${CONVENTION}`,
    { item_id: itemId, limit: z.int().min(1).max(5000).optional().describe("How many commits to walk back from HEAD, per repository. Default 500.") },
    READ,
    (a) => services.items.commits(a.item_id, a.limit === undefined ? {} : { limit: a.limit }),
  );

  tool(
    "get_touched_components",
    "Map commits to the architecture model in the project's docs/architecture: components.json components (by file glob) when it has them, else the packages of facts.json (longest directory prefix); files neither claims count as Other. With item_id, the components the item's commits changed, each with files, commits and up to 20 paths. Without it, the aggregate for the project's items in milestone (null: items without one; omitted: every item), each component with items, files and commits. model is null when the project has no architecture model (run `slate arch`). Only commits in the project's own repository count; diffs are against the first parent. Read-only.",
    {
      item_id: itemId.optional(),
      project_id: projectId,
      milestone: milestoneSchema.nullable().optional().describe("Without item_id: only items in this milestone; null for items without one. Omit for every item."),
    },
    READ,
    (a) => (a.item_id ? services.touch.forItem(a.item_id) : services.touch.forMilestone(project(a).id, a.milestone)),
  );

  tool(
    "update_item",
    "Edit an item's title, details, milestone, priority or tags. Omitted fields are unchanged; null clears details or milestone. Does not change status or order; use move_item for that.",
    {
      item_id: itemId,
      title: titleSchema.optional(),
      details: detailsSchema.nullable().optional(),
      milestone: milestoneSchema.nullable().optional(),
      priority: prioritySchema.optional(),
      tags: tagsSchema.optional(),
      expected_revision: expectedRevision,
    },
    WRITE,
    (a) =>
      services.items.update({
        id: a.item_id,
        title: a.title,
        details: a.details,
        milestone: a.milestone,
        priority: a.priority,
        tags: a.tags,
        expectedRevision: a.expected_revision,
      }),
  );

  tool(
    "move_item",
    "Move an item to another column (status) and/or reorder it. Changing status without placement puts it at the bottom of the new column. Moving into a done column marks the item complete (sets completed_at) and unblocks items it blocks; moving out of done clears completion. Use this when you start work (an active column), finish it (review or done), or reprioritize. When moving into a done column, pass the commit sha that completed the item as commit (any other column rejects it): it is looked up in the item's project repository, then the other project repositories of the workspace, and attached as a commit ref in the same step.",
    {
      item_id: itemId,
      status: statusKeySchema.optional(),
      ...placementShape,
      expected_revision: expectedRevision,
      commit: commitShaSchema
        .optional()
        .describe(
          "When moving to done, the commit sha that completed the item (full or abbreviated). Only accepted when the destination is a done column; fails with invalid_argument if no repository of the workspace has the sha. Attaching the same commit twice is a no-op.",
        ),
    },
    WRITE,
    (a) =>
      services.items.move({ id: a.item_id, status: a.status, placement: placement(a), expectedRevision: a.expected_revision, commit: a.commit }),
  );

  tool(
    "delete_item",
    "Permanently delete an item with its refs and links. Irreversible. Requires confirm: true. To finish an item, move it to a done column instead; only delete when the user explicitly asks.",
    { item_id: itemId, confirm },
    DESTROY,
    (a) => {
      services.items.remove(a.item_id);
      return { ok: true };
    },
  );

  tool(
    "get_next",
    `Pick what to work on next: the first unblocked item walking active columns in order, then backlog columns, each by board order. Priority is ignored. Pass milestone to stay inside one phase (null: only items without a milestone). Items another agent has claimed (claim_item) are skipped too; your own claims (claimant, default: cwd) are not. Returns the item with its refs and blockers (or null), skipped_blocked and skipped_claimed, so you can explain what was passed over. Read-only. ${CONVENTION}`,
    {
      project_id: projectId,
      claimant: z.string().optional().describe("Whose claims count as yours (a worktree path or session id). Default: cwd."),
      milestone: milestoneSchema
        .nullable()
        .optional()
        .describe("Only consider items in this milestone; null for items without one. An unknown milestone returns item null, not an error."),
    },
    READ,
    (a) => {
      const claimant = a.claimant ?? a.cwd;
      return services.items.next(project(a).id, { ...(a.milestone === undefined ? {} : { milestone: a.milestone }), ...(claimant ? { claimant } : {}) });
    },
  );

  tool(
    "claim_item",
    "Claim an item while you work on it, so other agents running in parallel (get_next) skip it. The claim names you (by, default: cwd, which identifies your worktree) and expires after minutes (default 120); claiming again renews it. Fails with code claimed when someone else holds a live claim, unless force.",
    {
      item_id: itemId,
      by: z.string().optional().describe("Who claims: a worktree path or session id. Default: cwd."),
      minutes: z.int().min(1).max(10080).optional().describe("How long the claim lasts. Default 120."),
      force: z.boolean().optional().describe("Take the item over from another claimant."),
    },
    WRITE,
    (a) => {
      const by = a.by ?? a.cwd;
      if (!by) throw new SlateError("invalid_argument", "pass by or cwd to say who claims the item");
      return services.items.claim({ id: a.item_id, by, minutes: a.minutes, force: a.force });
    },
  );

  tool(
    "release_item",
    "Drop your claim on an item (when you stop working on it or hand it over). Only the holder (by, default: cwd) may, unless force. Moving an item to done does not release it; it no longer matters there.",
    { item_id: itemId, by: z.string().optional().describe("Default: cwd."), force: z.boolean().optional() },
    WRITE,
    (a) => services.items.release({ id: a.item_id, by: a.by ?? a.cwd, force: a.force }),
  );

  tool(
    "attach_ref",
    "Attach a reference to an item: file (path relative to the project root, must stay inside it; add #L40 or #L40-80 to point at lines), url, commit sha, pr number/URL, or artifact (its key, SLT-A3, or A3 in the item's own project). Use it to link the spec, the design or the implementation plan. An artifact can be pointed to from any number of cards, unlike the one item it is attached to; get_item returns it with its key, kind and title, and read_artifact reads it.",
    { item_id: itemId, type: refTypeSchema, target: z.string().min(1), label: z.string().optional() },
    WRITE,
    (a) => services.refs.add({ itemId: a.item_id, type: a.type, target: a.target, label: a.label }),
  );

  tool("remove_ref", "Detach a reference from its item. The referenced file, URL or commit is not touched.", { ref_id: idSchema }, WRITE, (a) => {
    services.refs.remove(a.ref_id);
    return { ok: true };
  });

  tool(
    "read_ref",
    "Read the content of a file ref, sandboxed to the project root and capped at 256 KB. state is 'ok' (with content), 'missing' or 'binary'; files over the cap fail with too_large. A ref with a line range (path#L40 or path#L40-80) returns only those lines, and lines: {start, end, total} says which (total is the file's line count). Read-only.",
    { ref_id: idSchema },
    READ,
    (a) => services.refs.read(a.ref_id),
  );

  tool(
    "link_items",
    "Link two items in the same workspace. kind 'blocks': from_id blocks to_id until from_id is done; blocked items are skipped by get_next; cycles are rejected. kind 'relates': informational, symmetric.",
    { from_id: itemId, to_id: itemId, kind: linkKindSchema },
    WRITE,
    (a) => services.links.add({ fromId: a.from_id, toId: a.to_id, kind: a.kind }),
  );

  tool("unlink_items", "Remove a link between two items. Removing the last unfinished blocks link unblocks the target item.", { from_id: itemId, to_id: itemId, kind: linkKindSchema }, WRITE, (a) => {
    services.links.remove({ fromId: a.from_id, toId: a.to_id, kind: a.kind });
    return { ok: true };
  });

  /**
   * The project an artifact tool works in: the user's personal space with `personal`, else the given or cwd's project.
   * With neither, the error says the personal space is there. `make`: create the personal space if it is not yet.
   */
  const personal = z.boolean().optional().describe("The user's personal space, for artifacts that belong to no repository (their key is ME-A1). Use it when the user asks for one there, or when cwd is in no project.");
  function artifactProject(a: { personal?: boolean | undefined; project_id?: string | undefined; cwd?: string | undefined }, make: boolean) {
    if (a.personal) return make ? services.personal.ensure() : services.personal.find();
    try {
      return project(a);
    } catch (err) {
      if (err instanceof SlateError && (err.code === "no_project" || err.code === "no_context")) {
        throw new SlateError(err.code, `${err.message}. For an artifact that belongs to no repository, pass personal: true: it goes in the user's personal space.`, err.data);
      }
      throw err;
    }
  }

  const picture = z.boolean().optional().describe("Designs: false to leave out the picture of the frames. Default true.");
  /**
   * A design's result with a picture of these frames, and which they are, so the agent sees what slate shows. Other
   * kinds, or no frames, as they are.
   */
  async function pictured(artifact: Artifact, frames: DesignFrame[] | null, wanted: boolean | undefined): Promise<unknown> {
    const value = summarized(artifact) as Record<string, unknown>;
    if (artifact.kind !== "design" || wanted === false || !frames || frames.length === 0) return value;
    const cdns = services.projects.get(artifact.projectId).artifactCdns;
    const image = await renderFrames(frames, cdns);
    if (!image) return value;
    const drawn = frames.slice(0, MAX_SHEET_FRAMES);
    return new Pictured(
      {
        ...value,
        picture: {
          frames: drawn.map((f) => f.id),
          ...(frames.length > drawn.length ? { not_drawn: frames.slice(drawn.length).map((f) => f.id) } : {}),
          note: "The image shows these frames as slate draws them (HTML frames are not drawn). Look at it before saying a frame is done.",
        },
      },
      image,
    );
  }
  /**
   * What a write returns of a site or a design: what it holds rather than all of it, which can run to megabytes (a
   * site's every file, a board's every SVG). read_artifact gives the content.
   */
  function summarized(artifact: Artifact): unknown {
    const { content, ...rest } = artifact;
    if (artifact.kind === "site") {
      try {
        const site = parseSite(content);
        const paths = Object.keys(site.files);
        return { ...rest, site: { entry: site.entry, fileCount: paths.length, files: paths.slice(0, 200), ...(paths.length > 200 ? { more: paths.length - 200 } : {}) } };
      } catch {
        return artifact;
      }
    }
    const design = designOf(artifact);
    if (!design) return artifact;
    return {
      ...rest,
      board: {
        note: design.note,
        sections: design.sections.map((s) => s.name),
        frames: design.frames.map((f) => ({ id: f.id, name: f.name, kind: f.kind, width: f.width, height: f.height, section: f.section, parent: f.parent, chosen: f.chosen, iterations: f.iterations.length, change: f.change, note: f.note })),
      },
    };
  }
  const designOf = (a: Artifact) => {
    try {
      return a.kind === "design" ? parseDesign(a.content) : null;
    } catch {
      return null;
    }
  };

  /**
   * A file on the caller's disk, read here (the daemon runs on the same machine): an agent that built a frame or a
   * page as a file points at it rather than pasting it. Text, or for a site's binary file a data: URI.
   */
  const contentFile = z
    .string()
    .min(1)
    .describe("A file on this machine to take the content from (absolute, or relative to cwd), instead of pasting it: an SVG or HTML page you wrote to disk.");
  function readContent(file: string, cwd: string | undefined, asSite = false): string {
    const at = expandHome(callerPath(file, cwd));
    let size: number;
    try {
      const stat = statSync(at);
      if (!stat.isFile()) throw new SlateError("invalid_argument", `content_file '${file}' is not a file`);
      size = stat.size;
    } catch (err) {
      if (err instanceof SlateError) throw err;
      throw new SlateError("not_found", `content_file '${file}' cannot be read (${at})`);
    }
    if (size > MAX_SITE_BYTES) throw new SlateError("too_large", `content_file '${file}' is ${size} bytes; at most ${MAX_SITE_BYTES}`);
    const bytes = readFileSync(at);
    return asSite ? siteFileContent(path.basename(at), bytes) : bytes.toString("utf8");
  }
  type ArtifactOp = NonNullable<ArtifactUpdateInput["ops"]>[number];
  /** An op that takes its content from a file: add_frame, update_frame or put_file with content_file. */
  const fileOp = z.looseObject({ op: z.enum(["add_frame", "update_frame", "put_file"]), content_file: contentFile });
  const opInput = z.union([fileOp, artifactOpSchema]);
  function withFiles(ops: z.output<typeof opInput>[] | undefined, cwd: string | undefined): ArtifactOp[] | undefined {
    return ops?.map((op) => {
      if (!("content_file" in op) || typeof op.content_file !== "string") return op as ArtifactOp;
      const { content_file, ...rest } = op as { content_file: string; op: string };
      return { ...rest, content: readContent(content_file, cwd, rest.op === "put_file") } as ArtifactOp;
    });
  }
  function oneContent(a: { content?: string | undefined; content_file?: string | undefined; cwd?: string | undefined }): string | undefined {
    if (a.content !== undefined && a.content_file !== undefined) throw new SlateError("invalid_argument", "pass content or content_file, not both");
    return a.content_file !== undefined ? readContent(a.content_file, a.cwd) : a.content;
  }

  /** Tool arguments that name an artifact take its id or its key. */
  const artifactId = idSchema.describe("The artifact: its id, or its key (SLT-A3), which is how the user names it.");

  tool(
    "create_artifact",
    "Make an artifact (its key, such as SLT-A3, is the name to give the user): a document the user sees in the project's Artifacts tab the moment it is written, and again each time you update it. Use it for what is worth reading on its own page (a plan, a report, a comparison, research notes) rather than an item's details. kind is 'markdown' (GitHub-flavored; raw HTML is shown as text), 'html', 'site', 'sheet', 'canvas' or 'design'. 'site' is a static web site of several files (a built app, pages with their scripts, styles and images), for what does not fit one HTML file: its content is JSON, {\"entry\": \"index.html\", \"files\": {\"index.html\": \"...\", \"assets/app.js\": \"...\", \"logo.png\": \"data:image/png;base64,...\"}} (text files as text, binary ones as base64 data: URIs), up to 5 MB; slate serves it at /sites/<key>/ in a sandbox that may load and fetch only its own files (and the CDNs when artifact_cdns is on). Link between its files with relative paths (a Vite build needs --base ./; src=\"/assets/...\" breaks). Change it with ops {op:'put_file', path, content}, {op:'remove_file', path}, {op:'set_entry', path}. put_file takes content_file to send one file from disk; to upload a folder, run `slate site push <dir>` (with --to <key> to replace a site, --personal for the personal space). 'design' is a board of frames for logos, icons, cards and page mockups: its content is JSON, {\"frames\": [{\"name\": \"Roaster's seal\", \"content\": \"<svg ...>...</svg>\", \"note\": \"the idea in one line\"}]}, where a frame's content is an SVG (its size taken from width/height or viewBox) or a self-contained HTML page with width and height (a desktop page 1280x900); the user views a page at desktop, tablet and phone widths (1280, 820, 390), so make one page that adapts to all three with media queries, its menu collapsing on a phone, rather than a separate frame per screen; an HTML frame opens as a working page, so make it a prototype the user can use, not a picture of one: its navigation switches between views in the page, menus and dialogs open, tabs, toggles and forms respond (scripts and styles inline); write the text people see into the HTML itself and let scripts only show, hide and toggle it, not build it from data, so the user can edit every word in place; frames render in a sandbox with no network, so fonts are system ones, unless the project has artifact_cdns on: then an SVG may load a Google Font with <style>@import url('https://fonts.googleapis.com/css2?family=...');</style> (give a system fallback in font-family, which PNG downloads use). Make one frame per idea, so the user can open one, iterate on it and branch from it. Build a board of more than a few frames step by step rather than in one call: create it with the first frame or two, then add each next one with update_artifact's add_frame op (and the result shows you each as it lands). Rather than pasting a long SVG, write it to a file and pass content_file: add_frame and update_frame take it in place of content. The result carries a picture of the frames as slate draws them (SVG frames, with the fonts slate has), and update_artifact's a picture of the frames it drew anew: look at it to check your work, rather than rendering the SVGs yourself first, and fix what looks wrong. In an SVG frame, give the shapes a person would change a data-name (or id): it names them in the user's layers panel, where they can also reorder, rename and hide them. The content may also carry \"note\" (a line on the whole board) and \"sections\": [{\"name\": \"Round 1\", \"note\": \"...\"}], with each frame's \"section\" naming one. 'canvas' is a drawing the user can edit (Excalidraw): its content is JSON, {\"elements\": [...]}, where an element may be Excalidraw's short form, for example {\"id\": \"api\", \"type\": \"rectangle\", \"x\": 0, \"y\": 0, \"width\": 180, \"height\": 70, \"label\": {\"text\": \"API\"}}, {\"type\": \"text\", \"x\": 0, \"y\": -40, \"text\": \"Title\"}, or an arrow between two elements by id, {\"type\": \"arrow\", \"x\": 180, \"y\": 35, \"start\": {\"id\": \"api\"}, \"end\": {\"id\": \"db\"}, \"label\": {\"text\": \"reads\"}}; types are rectangle, ellipse, diamond, arrow, line, text, and optional strokeColor and backgroundColor are CSS colors. Give every element an id and lay elements out on a grid with room between them (x and y are pixels). Once the user has edited it the elements come back in Excalidraw's full form. 'html' is a web page shown in a sandboxed frame: it must be self-contained, with its CSS and JavaScript inline and its images as data: URIs, because the frame has no network access (no fetch, no storage, no way to reach slate), unless the project has artifact_cdns on (see list_projects): then <script src>, stylesheets, images and fonts may come from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com and Google Fonts, and nothing else (no fetch still). With it off, inline what the page needs, or ask the user to turn on 'load from public CDNs' for the project; give it a light background of its own. 'sheet' is a table the user can edit: its content is JSON, {\"columns\": [\"Name\", {\"name\": \"Price\", \"type\": \"number\"}], \"rows\": [[\"Tea\", 4.5]]}, where a column type is text, number or checkbox (inferred when left out) and a cell is text, a number, true, false or null. Pass item_id to attach it to the item it belongs to. Instead of content, content_file reads it from a file on this machine. Content is at most 1 MB (a site's 5 MB). For a site or a design the result says what it holds rather than echoing the content.",
    {
      project_id: projectId,
      personal,
      item_id: itemId.optional(),
      kind: artifactKindSchema.optional().describe("Default: markdown."),
      title: titleSchema,
      content: z.string().optional().describe("The content; or content_file."),
      content_file: contentFile.optional(),
      note: z.string().optional().describe("One line on this revision, shown in its history."),
      picture,
    },
    WRITE,
    (a) => {
      const content = oneContent(a);
      if (content === undefined) throw new SlateError("invalid_argument", "pass content, or content_file to take it from a file");
      const made = services.artifacts.create({ projectId: artifactProject(a, true)!.id, itemId: a.item_id, kind: a.kind, title: a.title, content, note: a.note, author: "agent" });
      return pictured(made, designOf(made)?.frames ?? null, a.picture);
    },
  );

  tool(
    "update_artifact",
    "Change an artifact; the open page updates at once. Pass edits to change parts of a long document: each replaces one exact piece of the current text (old must occur once; include enough of its surroundings), applied in order, and nothing is written if one fails. Or pass content to replace everything. For a design, pass ops on one frame at a time: {op:'add_frame', name, content, kind?, width?, height?, parent?, note?} (parent makes it a variant of that frame), {op:'update_frame', frame, content?, change?, name?, width?, height?, note?, section?, quiet?} (the old content is kept as an iteration the user can step back to; change says in a few words what this change does, and note replaces the frame's one-line idea), {op:'duplicate_frame', frame, name?, iteration?}, {op:'remove_frame', frame}, {op:'choose_frame', frame}, {op:'restore_iteration', frame, iteration}, {op:'set_section', name, note?, rename?, at?}, {op:'describe_board', note}; a frame is named by its id or its name. Present the work as a designer would: a board note, sections for each round ('Round 1: six directions', 'Round 2: B and F, refined', 'Chosen: B2, tuned') each with a line on what it is, frames of one round at the same size, and a section (add_frame's section) for each new round rather than appending to the first. When the user says 'this one', 'it' or 'make it rounder' about a design, call get_focus first. For a site, pass ops on its files: {op:'put_file', path, content}, {op:'remove_file', path}, {op:'set_entry', path}. For a sheet, pass ops to change cells, rows and columns without resending it (rows and columns are numbered from 1; a column may be given by name): {op:'set', row, column, value}, {op:'append', rows}, {op:'insert', at, rows}, {op:'remove_rows', rows:[n]}, {op:'add_column', name, type?, at?}, {op:'remove_column', column}, {op:'rename_column', column, name?, type?}. Ops land beside the user's own cell edits, so prefer them to replacing the content. Every change of title or content is kept as a revision. For a site or a design the result says what it now holds (its files; its frames in short) rather than echoing the content; read_artifact gives that. The user can edit artifacts too: read it first when it may have changed, and pass expected_revision to fail with 'conflict' (which returns the current artifact) rather than overwrite their edit.",
    {
      artifact_id: artifactId,
      title: titleSchema.optional(),
      content: z.string().optional().describe("The whole new content. Not with edits."),
      content_file: contentFile.optional().describe("A file on this machine whose text replaces the whole content (absolute, or relative to cwd)."),
      edits: z.array(z.object({ old: z.string().min(1), new: z.string() })).optional().describe("Exact replacements, applied in order."),
      ops: z
        .array(opInput)
        .optional()
        .describe("Sheets: changes to cells, rows and columns. Designs: changes to frames. Sites: changes to files. Applied in order; nothing is written if one fails. add_frame, update_frame and put_file may take content_file (a path on this machine) in place of content."),
      item_id: itemId.nullable().optional().describe("Attach it to this item (id, key, or number with cwd), or null to detach it."),
      expected_revision: z.int().min(1).optional(),
      note: z.string().optional().describe("One line on this revision, shown in its history."),
      picture,
    },
    WRITE,
    (a) => {
      const content = oneContent(a);
      const ops = withFiles(a.ops, a.cwd);
      const draws = a.picture !== false && (ops !== undefined || content !== undefined || a.edits !== undefined);
      const before = draws ? designOf(services.artifacts.get(a.artifact_id)) : null;
      const after = services.artifacts.update({ id: a.artifact_id, title: a.title, content, edits: a.edits, ops, itemId: a.item_id, expectedRevision: a.expected_revision, note: a.note, author: "agent" });
      const design = draws && before ? designOf(after) : null;
      return pictured(after, design ? touchedFrames(before, design, ops as { op: string; frame?: unknown }[] | undefined) : null, a.picture);
    },
  );

  tool(
    "read_artifact",
    "Read an artifact with its content, as it is now or as it was at an earlier revision. For a design, draw gives a picture of frames as slate draws them. author is who wrote that revision ('agent' or 'user'). With include_revisions, also the kept revisions (number, author, note, size, time), newest first. With draw, the result is the picture and those frames in short (ids, names, sizes), without the SVGs. Read-only.",
    {
      artifact_id: artifactId,
      revision: z.int().min(1).optional(),
      include_revisions: z.boolean().optional(),
      draw: z
        .array(z.string())
        .optional()
        .describe(`Designs: a picture of these frames (ids or names) as slate draws them, up to ${MAX_SHEET_FRAMES}; [] for the whole board.`),
    },
    READ,
    async (a) => {
      const found = services.artifacts.get(a.artifact_id, a.revision);
      const read = { ...found, ...(a.include_revisions ? { revisions: services.artifacts.revisions(a.artifact_id) } : {}) };
      const design = a.draw ? designOf(found) : null;
      if (!design) return read;
      const names = a.draw!;
      const frames = names.length === 0 ? design.frames : [...new Set(names.flatMap((n) => design.frames.filter((f) => f.id === n || f.name === n)))];
      if (names.length > 0 && frames.length === 0) throw new SlateError("not_found", `the board has no frame ${names.map((n) => `'${n}'`).join(", ")}; its frames are ${design.frames.map((f) => `'${f.id}'`).join(", ")}`);
      // A picture is what was asked for: the frames asked for in short, not the board's every SVG.
      const out = await pictured(read as Artifact, frames, true);
      if (names.length === 0) return out;
      const only = (v: { board?: { frames: { id: string }[] } }) => {
        if (v.board) v.board.frames = v.board.frames.filter((f) => frames.some((g) => g.id === f.id));
        return v;
      };
      return out instanceof Pictured ? new Pictured(only(out.value as never), out.image) : only(out as never);
    },
  );

  tool(
    "export_artifact",
    "Save an artifact to a file on this machine, the file the user's Download button gives: a document as Markdown (.md), a web page as .html, a sheet or a design as a page of its own (.html), a canvas as an Excalidraw file (.excalidraw), a site's files as a .zip. slate writes the file itself, so the content does not pass through you: use it when the user asks to save, export or download an artifact, rather than read_artifact and writing the content out. path is the file to write, or a folder (an existing one, or ending in /) to write <title>.<ext> into; without an extension the artifact's is added. A relative path resolves against cwd; missing folders are made. It refuses to replace a file that exists unless overwrite is true. revision exports an earlier revision. Returns the path written, the format and the size in bytes.",
    {
      artifact_id: artifactId,
      path: z.string().min(1).describe("The file to write, or a folder to write <title>.<ext> into."),
      revision: z.int().min(1).optional(),
      overwrite: z.boolean().optional().describe("Replace the file if it exists. Default false."),
    },
    WRITE,
    (a) => {
      const artifact = services.artifacts.get(a.artifact_id, a.revision);
      const file = artifactFile(artifact);
      const asked = path.resolve(expandHome(callerPath(a.path, a.cwd)));
      const folder = /[\\/]$/.test(a.path) || (existsSync(asked) && statSync(asked).isDirectory());
      const target = folder ? path.join(asked, `${file.name}.${file.ext}`) : path.extname(asked) ? asked : `${asked}.${file.ext}`;
      if (existsSync(target) && !a.overwrite) {
        throw new SlateError("conflict", `${target} exists; pass overwrite: true to replace it, or another path`, { path: target });
      }
      mkdirSync(path.dirname(target), { recursive: true });
      const body = typeof file.body === "string" ? Buffer.from(file.body, "utf8") : file.body;
      writeFileSync(target, body);
      return { path: target, key: artifact.key, kind: artifact.kind, revision: artifact.revision, format: file.ext, bytes: body.byteLength };
    },
  );

  tool(
    "list_artifacts",
    "List a project's artifacts, or one item's with item_id, most recently changed first: id, key, title, kind, item, revision, author of the last change, size. Without content; use read_artifact for that. Read-only.",
    { project_id: projectId, personal, item_id: itemId.optional() },
    READ,
    (a) => {
      const where = artifactProject(a, false);
      return where ? services.artifacts.list({ projectId: where.id, itemId: a.item_id }) : [];
    },
  );

  tool(
    "get_focus",
    "The design frame the user has open on its own in slate right now, if any: the artifact (key, title), the frame (id, name, kind, size, how many earlier iterations it has), the shape or element selected in it if any (selection: its path, the indices of element children from the root <svg> in an SVG frame, from <body> in an HTML frame, such as /1/1; its name, its element and its markup) and since when. With nothing selected now, last_selection is the shape last selected in that frame and when (it is let go by a click elsewhere or Esc): take it as 'the selected shape', and say which one you changed. Call it when the user refers to 'this', 'it', 'this shape' or 'the one I'm looking at' about a design. With a selection, change that shape only: read the frame's content, edit that element, and write it back with update_frame. Null when no frame is open. Read-only.",
    {},
    READ,
    () => ({ focus: services.artifacts.focused() }),
  );

  tool(
    "move_artifact",
    "Move an artifact to another project, with all its revisions: work begun in the personal space (ME-A2) that now belongs to a repository's project. It takes that project's next key (SLT-A7); the old key still opens it, but give the user the new key and url. The target is project_id, or the project cwd is in. item_id attaches it to an item of that project. Within its own project, item_id alone attaches it (null detaches).",
    {
      artifact_id: artifactId,
      project_id: idSchema.optional().describe("The project to move it to. Optional when cwd is inside it."),
      item_id: itemId.nullable().optional().describe("Attach it to this item of the target project (id, key, or number), or null for none."),
    },
    WRITE,
    (a) => {
      const to = project(a);
      return summarized(services.artifacts.move({ id: a.artifact_id, projectId: to.id, itemId: a.item_id }));
    },
  );

  tool("delete_artifact", "Permanently delete an artifact and its revisions. Irreversible. Requires confirm: true. Only when the user explicitly asks.", { artifact_id: artifactId, confirm }, DESTROY, (a) => {
    services.artifacts.remove(a.artifact_id);
    return { ok: true };
  });

  tool(
    "search_items",
    "Search items by text in title and details (case-insensitive). Searches the project cwd is in; pass project_id or workspace_id for another, or all_projects for every one (also what happens when cwd is in no project, or the query is an item key). Returns { items, more }: short rows, most recently updated first, and whether limit cut some off. A row has key, title, status and what else is set, with a snippet when the match is in the details; get_item has the full item. Done items are excluded unless include_done is true or status is given. Read-only.",
    {
      query: z.string().min(1),
      workspace_id: idSchema.optional(),
      project_id: idSchema.optional(),
      status: statusKeySchema.optional(),
      milestone: milestoneSchema.optional(),
      tag: z.string().optional(),
      include_done: z.boolean().optional(),
      all_projects: z.boolean().optional().describe("Search every project, whatever cwd is. Not with project_id or workspace_id."),
      limit: z.int().min(1).max(500).optional().describe(`At most this many rows. Default ${SEARCH_LIMIT}.`),
    },
    READ,
    (a) => {
      const scoped = a.project_id !== undefined || a.workspace_id !== undefined;
      if (a.all_projects && scoped) throw new SlateError("invalid_argument", "pass all_projects, or project_id / workspace_id, not both");
      // A key names one item wherever it is, so cwd does not narrow it.
      const anywhere = scoped || a.all_projects || /^[a-z]{2,5}-\d+$/i.test(a.query.trim());
      const limit = a.limit ?? SEARCH_LIMIT;
      const here = !anywhere && a.cwd ? services.projects.resolve(a.cwd).project?.id : undefined;
      const hits = services.items.list({
        q: a.query,
        workspaceId: a.workspace_id,
        projectId: a.project_id === undefined ? here : services.projects.get(a.project_id).id,
        status: a.status,
        milestone: a.milestone,
        tag: a.tag,
        includeDone: a.include_done,
        // One more than asked for, to know whether there are more.
        limit: Math.min(limit + 1, 1000),
      });
      return { items: hits.slice(0, limit).map((item) => briefItem(item, a.query)), more: hits.length > limit };
    },
  );

  tool(
    "set_statuses",
    "Replace the workflow columns of a workspace (workspace_id) or one project (project_id or cwd). The list order is the column order; exactly one entry needs is_default=true. Items in a removed status must be moved with remap { oldKey: newKey } or the call fails with status_in_use. An empty list for a project means inherit the workspace's columns.",
    {
      project_id: projectId,
      workspace_id: idSchema.optional(),
      statuses: z.array(z.object({ key: statusKeySchema, label: z.string().min(1), kind: statusKindSchema, is_default: z.boolean().optional() })),
      remap: z.record(z.string(), statusKeySchema).optional(),
    },
    WRITE,
    (a) =>
      services.statuses.setForScope({
        scope: a.workspace_id && !a.project_id ? { type: "workspace", id: a.workspace_id } : { type: "project", id: project(a).id },
        statuses: a.statuses.map((s) => ({ key: s.key, label: s.label, kind: s.kind, isDefault: s.is_default })),
        remap: a.remap,
      }),
  );
}
