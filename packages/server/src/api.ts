import { type ErrorCode, type LinkKind, SlateError, type Services, isSlateError, movedBy } from "@slate/core";
import { ARTIFACT_GUIDES, artifactFile, artifactFileName } from "@slate/mcp";
import { type Context, type ErrorHandler, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { eventStream } from "./events.js";
import { inlineFonts } from "./fonts.js";
import { designKitZip } from "./kit.js";
import { artifactPdf, missingNote, printData } from "./print.js";
import { DEFAULT_UI_DIR } from "./static.js";

const STATUS: Partial<Record<ErrorCode, ContentfulStatusCode>> = {
  not_found: 404,
  conflict: 409,
  claimed: 409,
  status_in_use: 409,
  milestone_in_use: 409,
  inbox_full: 409,
  thread_full: 409,
  reviews_full: 409,
  wakes_off: 409,
  link_cycle: 409,
  browser: 503,
};

export function errorStatus(code: ErrorCode): ContentfulStatusCode {
  return STATUS[code] ?? 400;
}

export function errorBody(err: SlateError) {
  return { error: err.toJSON() };
}

export const handleError: ErrorHandler = (err, c) => {
  if (isSlateError(err)) return c.json(errorBody(err), errorStatus(err.code));
  console.error(err);
  return c.json({ error: { code: "internal", message: err.message } }, 500);
};

const BOOLEAN_PARAMS = new Set(["includeDone", "includeArchived", "pinned"]);
const NUMBER_PARAMS = new Set(["recent", "limit"]);

/** Query strings are all text; turn the known boolean and numeric params into values the core schemas accept. */
function query(params: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === "") continue;
    // Not everything else is false here: false is a filter of its own, so the schema refuses what is neither.
    if (key === "pinned" && !["true", "1", "false", "0"].includes(value)) out[key] = value;
    else if (BOOLEAN_PARAMS.has(key)) out[key] = value === "true" || value === "1";
    else if (NUMBER_PARAMS.has(key)) out[key] = Number(value);
    else out[key] = value;
  }
  return out;
}

/** A parsed JSON object; the core schemas inside each service call validate it. */
type Json = any;

async function body(req: { json(): Promise<unknown> }): Promise<Json> {
  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    throw new SlateError("invalid_argument", "request body must be JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SlateError("invalid_argument", "request body must be a JSON object");
  }
  return parsed as Json;
}

/** REST accepts placement either nested or as top-level position/after/before, like the MCP tools. */
function placementOf(b: Json): Json | undefined {
  if (b.placement !== undefined) return b.placement;
  const { position, after, before } = b;
  if (position === undefined && after === undefined && before === undefined) return undefined;
  return { position, after, before };
}

/** A download's file name. A header holds ASCII only, so any other name goes in the form made for it. */
function attachment(name: string, ext: string): string {
  if (/^[\x20-\x7e]*$/.test(name)) return `attachment; filename="${name}.${ext}"`;
  return `attachment; filename="${name.replace(/[^\x20-\x7e]+/g, "-")}.${ext}"; filename*=UTF-8''${encodeURIComponent(name)}.${ext}`;
}

function markdown(text: string) {
  return new Response(text, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}

export function createApi(services: Services, uiDir = DEFAULT_UI_DIR): Hono {
  const { workspaces, projects, statuses, items, refs, links } = services;
  const api = new Hono();
  /** The project a /projects/:id route names, by id or by key (SLT), as its id: the services below take ids. */
  const projectId = (c: Context) => projects.get(c.req.param("id")!).id;

  api.onError(handleError);

  // A browser names its page's origin on every write, and app.ts lets in none but slate's own: this is the user. The CLI
  // and other clients name none, and may be the user, an agent or a script, so who moved the item stays unknown.
  api.use("*", (c, next) => (c.req.header("origin") ? movedBy("user", next) : next()));

  api.get("/context", (c) => {
    const cwd = c.req.query("cwd");
    if (!cwd) throw new SlateError("invalid_argument", "cwd is required");
    const context = projects.resolve(cwd);
    if (context.project) return c.json(context);
    try {
      projects.require({ cwd });
    } catch (err) {
      if (isSlateError(err)) return c.json(errorBody(err), 404);
      throw err;
    }
    return c.json(context);
  });

  api.get("/events", (c) => eventStream(c, services));

  api.get("/overview", (c) => c.json(services.overview()));
  api.get("/stats", (c) => {
    const workspace = c.req.query("workspaceId");
    return c.json(services.stats(workspace ? { workspaceId: workspace } : {}));
  });
  api.get("/projects/:id/stats", (c) => c.json(services.stats({ projectId: projectId(c) })));

  api.get("/workspaces", (c) => c.json(workspaces.list()));
  api.post("/workspaces", async (c) => c.json(workspaces.create(await body(c.req)), 201));
  api.get("/workspaces/:id", (c) => c.json(workspaces.get(c.req.param("id"))));
  api.patch("/workspaces/:id", async (c) => c.json(workspaces.update({ ...(await body(c.req)), id: c.req.param("id") })));
  api.delete("/workspaces/:id", (c) => {
    const keptFolders = workspaces.remove(c.req.param("id"));
    return c.json({ ok: true, ...(keptFolders.length > 0 ? { keptFolders } : {}) });
  });
  api.post("/workspaces/:id/scan", (c) => c.json(workspaces.scan(c.req.param("id"))));
  api.get("/workspaces/:id/statuses", (c) => c.json(statuses.forWorkspace(c.req.param("id"))));
  api.put("/workspaces/:id/statuses", async (c) => {
    const b = await body(c.req);
    return c.json(statuses.setForScope({ scope: { type: "workspace", id: c.req.param("id") }, statuses: b.statuses, remap: b.remap }));
  });
  api.get("/workspaces/:id/export.md", (c) => markdown(services.export.workspace(c.req.param("id"))));

  api.get("/projects", (c) => c.json(projects.list(query(c.req.query()))));
  api.post("/projects", async (c) => c.json(projects.create(await body(c.req)), 201));
  api.get("/projects/:id", (c) => c.json(projects.get(projectId(c))));
  api.patch("/projects/:id", async (c) => {
    const id = projectId(c);
    const { archived, ...fields } = await body(c.req);
    let project = Object.keys(fields).length > 0 ? projects.update({ ...fields, id }) : projects.get(id);
    if (archived !== undefined) project = { ...project, ...projects.archive({ id, archived }) };
    // Back in the list only now, it takes the place asked for.
    if (archived === false && typeof fields.pinned === "number") project = { ...project, ...projects.update({ id, pinned: fields.pinned }) };
    return c.json(project);
  });
  api.delete("/projects/:id", (c) => {
    const keptFolder = projects.remove(projectId(c));
    return c.json({ ok: true, ...(keptFolder ? { keptFolder } : {}) });
  });
  api.get("/projects/:id/board", (c) => c.json(items.board({ ...query(c.req.query()), projectId: projectId(c) })));
  api.get("/projects/:id/statuses", (c) => c.json(statuses.forProject(projectId(c))));
  api.put("/projects/:id/statuses", async (c) => {
    const b = await body(c.req);
    return c.json(statuses.setForScope({ scope: { type: "project", id: projectId(c) }, statuses: b.statuses, remap: b.remap }));
  });
  // `?milestone=v1` keeps to one milestone; an empty `?milestone=` asks for items without one.
  api.get("/projects/:id/next", (c) => {
    const milestone = c.req.query("milestone");
    const claimant = c.req.query("claimant");
    return c.json(
      items.next(projectId(c), {
        ...(milestone === undefined ? {} : { milestone: milestone === "" ? null : milestone }),
        ...(claimant ? { claimant } : {}),
      }),
    );
  });
  api.get("/projects/:id/roadmap-file", (c) => c.json(services.roadmapFile.status(projectId(c))));
  api.get("/projects/:id/commits", async (c) => {
    const { limit, recent } = query(c.req.query());
    return c.json(
      await items.projectCommits(projectId(c), {
        ...(limit === undefined ? {} : { limit: limit as number }),
        ...(recent === undefined ? {} : { recent: recent as number }),
      }),
    );
  });
  // The pull requests of the unfinished items, as far as known: GitHub is asked behind the answer, never before it.
  api.get("/projects/:id/prs", async (c) => c.json(await services.prs.forProject(projectId(c))));
  // The Mermaid views `slate arch` writes to docs/architecture; listing one starts the watch that publishes architecture.changed.
  api.get("/projects/:id/architecture", (c) => c.json(services.architecture.list(projectId(c))));
  // Whether components.json follows facts.json; not under /architecture/, where it would shadow a view.
  api.get("/projects/:id/architecture-status", (c) => c.json(services.architecture.status(projectId(c))));
  // Generate the views now (the tab's Generate button): into the repository when they live there, else slate's cache.
  // 202 with the status; 409 when nothing can (not TypeScript or JavaScript, or a server without a generator).
  api.post("/projects/:id/architecture-generate", (c) => {
    const id = projectId(c);
    const queued = services.architecture.request(id);
    return c.json({ queued, ...services.architecture.status(id) }, queued ? 202 : 409);
  });
  // The component touch map: which parts of the architecture model a milestone's commits changed. No `milestone` is every
  // item; an empty one is the items without a milestone. Not under /architecture/, where it would shadow a view named touch.
  api.get("/projects/:id/touch", async (c) => {
    const milestone = c.req.query("milestone");
    return c.json(await services.touch.forMilestone(projectId(c), milestone === undefined ? undefined : milestone === "" ? null : milestone));
  });
  api.get("/projects/:id/architecture/:name", (c) => markdown(services.architecture.read(projectId(c), c.req.param("name")).markdown));
  api.get("/projects/:id/export.md", (c) => markdown(services.export.project(projectId(c))));
  // Lists the project's TODO/FIXME comments; `add: true` creates backlog items for the untracked ones. The body is optional.
  api.post("/projects/:id/scan-todos", async (c) => {
    const b = c.req.header("content-type") ? await body(c.req) : {};
    return c.json(await services.todos.scan({ projectId: projectId(c), add: b.add === true }));
  });
  api.post("/projects/:id/import", async (c) => {
    const b = await body(c.req);
    if (typeof b.markdown !== "string") throw new SlateError("invalid_argument", "markdown is required: the board file's text");
    const flag = (v: unknown) => v === true;
    return c.json(services.import.project(projectId(c), b.markdown, { dryRun: flag(b.dryRun), prune: flag(b.prune), force: flag(b.force) }));
  });

  api.get("/items", (c) => c.json(items.list(query(c.req.query()))));
  api.post("/items", async (c) => {
    const b = await body(c.req);
    if (Array.isArray(b.items)) {
      const list = (b.items as Json[]).map((i) => ({ ...i, placement: placementOf(i) }));
      return c.json(items.createMany({ projectId: b.projectId as string, items: list }), 201);
    }
    return c.json(await items.withCommits(items.create({ ...b, placement: placementOf(b) })), 201);
  });
  // Item detail responses resolve commit refs, so a client caching the result of a write keeps the commit info.
  api.get("/items/:id", async (c) => c.json(await items.getResolved(c.req.param("id"))));
  api.get("/items/:id/commits", async (c) => {
    const { limit } = query(c.req.query());
    return c.json(await items.commits(c.req.param("id"), limit === undefined ? {} : { limit: limit as number }));
  });
  api.get("/items/:id/prs", async (c) => c.json(await services.prs.forItem(c.req.param("id"))));
  api.get("/items/:id/components", async (c) => c.json(await services.touch.forItem(c.req.param("id"))));
  // Every change of column recorded, oldest first; a project's from `since` up to but not including `until`.
  api.get("/items/:id/moves", (c) => c.json(services.moves.forItem(c.req.param("id"))));
  api.get("/projects/:id/moves", (c) => {
    // The + of a zone reads as a space when it was not encoded; put back, it is the time that was meant.
    const time = (name: string) => c.req.query(name)?.replace(/ (?=\d\d:\d\d$)/, "+");
    const [since, until] = [time("since"), time("until")];
    return c.json(services.moves.forProject(projectId(c), { ...(since ? { since } : {}), ...(until ? { until } : {}) }));
  });
  api.patch("/items/:id", async (c) => c.json(await items.withCommits(items.update({ ...(await body(c.req)), id: c.req.param("id") }))));
  // The checklist in the details: its points, and one of them ticked ({ text, under?, done? }) without sending the rest.
  api.get("/items/:id/checklist", (c) => c.json(items.checklist(c.req.param("id"))));
  api.post("/items/:id/checklist", async (c) => c.json(items.tick({ ...(await body(c.req)), id: c.req.param("id") } as Parameters<typeof items.tick>[0])));
  api.delete("/items/:id", (c) => {
    items.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/items/:id/move", async (c) => {
    const b = await body(c.req);
    const moved = await items.move({ id: c.req.param("id"), status: b.status, placement: placementOf(b), expectedRevision: b.expectedRevision, commit: b.commit });
    return c.json(await items.withCommits(moved));
  });

  api.post("/items/:id/claim", async (c) => {
    const b = await body(c.req);
    return c.json(items.claim({ id: c.req.param("id"), by: b.by, minutes: b.minutes, force: b.force }));
  });
  api.post("/items/:id/release", async (c) => {
    const b = await body(c.req);
    return c.json(items.release({ id: c.req.param("id"), by: b.by, force: b.force }));
  });

  // An item's thread: notes, handoffs and questions; `/questions` lists the open ones for the user, in every project.
  api.get("/items/:id/messages", (c) => c.json(services.messages.forItem(c.req.param("id"))));
  api.post("/items/:id/messages", async (c) => c.json(await services.messages.post({ ...(await body(c.req)), itemId: c.req.param("id") }), 201));
  // The same on a project itself, for what concerns all of it.
  api.get("/projects/:id/messages", (c) => c.json(services.messages.forProject(c.req.param("id"))));
  api.post("/projects/:id/messages", async (c) => c.json(await services.messages.post({ ...(await body(c.req)), projectId: c.req.param("id") }), 201));
  // Held open until something arrives or its seconds are up. A POST: what it finds takes a wake-up.
  api.post("/items/:id/wait", async (c) => c.json(await services.waits.wait({ ...(await body(c.req)), itemId: c.req.param("id") }, c.req.raw.signal)));
  api.put("/items/:id/wakes", async (c) => c.json(services.waits.allow({ wakes: Number.NaN, ...(await body(c.req)), itemId: c.req.param("id") })));
  api.get("/messages/:id", (c) => c.json(services.messages.get(c.req.param("id"))));
  api.post("/messages/:id/resolve", async (c) => c.json(services.messages.resolve({ ...(await body(c.req)), id: c.req.param("id") })));
  api.delete("/messages/:id", (c) => {
    services.messages.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  // Reviews of an item's work. What is held back between reviewers shows with ?all=true, which the page asks for.
  const reader = (c: Context) => {
    const { as, all } = c.req.query();
    return { as, all: all === "true" ? true : undefined };
  };
  api.get("/items/:id/reviews", (c) => c.json(services.reviews.list({ ...reader(c), itemId: c.req.param("id") })));
  api.post("/reviews", async (c) => {
    const given = await body(c.req);
    return c.json(await ("verdict" in given ? services.reviews.create(given) : services.reviews.start(given)), 201);
  });
  api.get("/reviews/:id", (c) => c.json(services.reviews.get({ ...reader(c), id: c.req.param("id") })));
  api.post("/reviews/:id/file", async (c) => c.json(services.reviews.file({ ...(await body(c.req)), id: c.req.param("id") })));
  api.delete("/reviews/:id", (c) => {
    services.reviews.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/findings/settle", async (c) => c.json({ findings: await services.reviews.settle((await body(c.req))) }));
  api.get("/questions", (c) => c.json(services.messages.waiting(query(c.req.query()))));

  /** A ref is addressed under its item; one that belongs to another item is as missing as one that does not exist. */
  function ownedRef(itemId: string, refId: string): void {
    if (!items.get(itemId).refs.some((r) => r.id === refId)) {
      throw new SlateError("not_found", `ref ${refId} not found on item ${itemId}`, { id: refId });
    }
  }

  api.post("/items/:id/refs", async (c) => c.json(refs.add({ ...(await body(c.req)), itemId: c.req.param("id") }), 201));
  api.delete("/items/:id/refs/:refId", (c) => {
    ownedRef(c.req.param("id"), c.req.param("refId"));
    refs.remove(c.req.param("refId"));
    return c.json({ ok: true });
  });
  // A ref with a line range returns only those lines; `?full=true` returns the whole file with the range (the UI's viewer).
  api.get("/items/:id/refs/:refId/content", (c) => {
    ownedRef(c.req.param("id"), c.req.param("refId"));
    const full = c.req.query("full");
    return c.json(refs.read(c.req.param("refId"), { full: full === "true" || full === "1" }));
  });

  api.post("/items/:id/links", async (c) => {
    const b = await body(c.req);
    return c.json(links.add({ fromId: c.req.param("id"), toId: b.toId, kind: b.kind }), 201);
  });
  api.delete("/items/:id/links/:toId/:kind", (c) => {
    links.remove({ fromId: c.req.param("id"), toId: c.req.param("toId"), kind: c.req.param("kind") as LinkKind });
    return c.json({ ok: true });
  });

  // The personal space: artifacts that belong to no repository. GET says whether it is there; POST makes it if not.
  api.get("/projects/:id/issues", (c) => c.json(services.issues.list({ ...query(c.req.query()), projectId: projectId(c) })));
  // 201 for a new issue; one that was there already, now counted once more, is a 200.
  api.post("/projects/:id/issues", async (c) => {
    const issue = services.issues.file({ ...(await body(c.req)), projectId: projectId(c) });
    return c.json(issue, issue.outcome === "filed" ? 201 : 200);
  });
  api.post("/projects/:id/issues/triage", async (c) => c.json(services.issues.triageMany({ ...(await body(c.req)), projectId: projectId(c) })));
  api.get("/issues/:id", (c) => c.json(services.issues.get(c.req.param("id"))));
  api.post("/issues/:id/triage", async (c) => {
    const b = await body(c.req);
    const { position: _, after: __, before: ___, ...rest } = b;
    return c.json(services.issues.triage({ ...rest, placement: placementOf(b), id: c.req.param("id") }));
  });

  api.get("/personal", (c) => c.json({ project: services.personal.find() }));
  api.post("/personal", (c) => c.json({ project: services.personal.ensure() }));

  // Artifacts: documents made in a project, by agents over MCP or here. Writes from this API are the user's unless they say otherwise.
  api.get("/projects/:id/artifacts", (c) => c.json(services.artifacts.list({ projectId: projectId(c), itemId: c.req.query("itemId") || undefined })));
  api.post("/projects/:id/artifacts", async (c) => c.json(services.artifacts.create({ author: "user", ...(await body(c.req)), projectId: projectId(c) }), 201));
  api.get("/artifacts/:id", (c) => {
    const revision = c.req.query("revision");
    return c.json(services.artifacts.get(c.req.param("id"), revision ? Number(revision) : undefined));
  });
  api.patch("/artifacts/:id", async (c) => c.json(services.artifacts.update({ author: "user", ...(await body(c.req)), id: c.req.param("id") })));
  api.delete("/artifacts/:id", (c) => {
    services.artifacts.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  // The design frame open on its own in the page; agents read it with get_focus.
  api.post("/artifacts/:id/focus", async (c) => {
    const b = await body(c.req);
    const selection = b.selection && typeof b.selection === "object" && typeof b.selection.path === "string" ? b.selection : null;
    services.artifacts.setFocus(c.req.param("id"), typeof b.frame === "string" ? b.frame : null, selection);
    return c.json({ focus: services.artifacts.focused() });
  });
  // How to write an artifact of a kind: what get_artifact_guide and `slate artifact guide` say.
  api.get("/artifact-guides/:kind", (c) => {
    const kind = c.req.param("kind");
    if (!Object.hasOwn(ARTIFACT_GUIDES, kind)) throw new SlateError("not_found", `no artifact kind '${kind}'; there are ${Object.keys(ARTIFACT_GUIDES).join(", ")}`);
    return markdown(ARTIFACT_GUIDES[kind as keyof typeof ARTIFACT_GUIDES]);
  });
  api.get("/focus", (c) => c.json({ focus: services.artifacts.focused() }));
  // An SVG of this design with its Google Fonts inlined, for a PNG drawn in the page; as it was when the project loads nothing from CDNs.
  api.post("/artifacts/:id/fonts", async (c) => {
    const artifact = services.artifacts.get(c.req.param("id"));
    const b = await body(c.req);
    if (typeof b.svg !== "string") throw new SlateError("invalid_argument", "svg is required");
    const cdns = services.projects.get(artifact.projectId).artifactCdns;
    return c.json({ svg: cdns ? await inlineFonts(b.svg) : b.svg });
  });
  // An artifact as one file to hand on: a site's files as "<title>.zip", a design or a sheet as a page of its own,
  // a web page, a document or a canvas as they are. /zip is the address sites had first.
  const download = (c: Context) => {
    const revision = c.req.query("revision");
    const file = artifactFile(services.artifacts.get(c.req.param("id")!, revision ? Number(revision) : undefined));
    return new Response(file.body, { headers: { "Content-Type": file.type, "Content-Disposition": attachment(file.name, file.ext), "Cache-Control": "no-store" } });
  };
  api.get("/artifacts/:id/download", download);
  api.get("/artifacts/:id/zip", (c) => {
    const revision = c.req.query("revision");
    const artifact = services.artifacts.get(c.req.param("id"), revision ? Number(revision) : undefined);
    if (artifact.kind !== "site") throw new SlateError("invalid_argument", `${artifact.key ?? artifact.id} is a ${artifact.kind}; only a site downloads as a zip`);
    return download(c);
  });
  // An artifact as a PDF, laid out for paper by /print.html; `?frames=chosen` for a design's chosen frames. /print is
  // what that page lays out, for a reader's own browser to print where slate has none.
  const printed = (c: Context) => {
    const revision = c.req.query("revision");
    const artifact = services.artifacts.get(c.req.param("id")!, revision ? Number(revision) : undefined);
    return { artifact, options: { cdns: services.projects.get(artifact.projectId).artifactCdns, chosen: c.req.query("frames") === "chosen" } };
  };
  api.get("/artifacts/:id/print", async (c) => {
    const { artifact, options } = printed(c);
    return c.json((await printData(artifact, options)).data, 200, { "Cache-Control": "no-store" });
  });
  api.get("/artifacts/:id/pdf", async (c) => {
    const { artifact, options } = printed(c);
    const { body, missing } = await artifactPdf(artifact, options, uiDir);
    const note = missingNote(missing);
    return new Response(new Uint8Array(body), {
      // Through Buffer: half a character in a name cannot be encoded.
      headers: { ...(note ? { "Slate-Note": encodeURIComponent(Buffer.from(note).toString()) } : {}), "Content-Type": "application/pdf", "Content-Disposition": attachment(artifactFileName(artifact), "pdf"), "Cache-Control": "no-store" },
    });
  });
  // A design as a kit: every frame (or the chosen ones, with ?frames=chosen) as SVG and PNG at 1× and 2×, in a zip.
  api.get("/artifacts/:id/kit", async (c) => {
    const revision = c.req.query("revision");
    const artifact = services.artifacts.get(c.req.param("id"), revision ? Number(revision) : undefined);
    if (artifact.kind !== "design") throw new SlateError("invalid_argument", `${artifact.key ?? artifact.id} is a ${artifact.kind}; only a design downloads as a kit`);
    const cdns = services.projects.get(artifact.projectId).artifactCdns;
    const kit = await designKitZip(artifact, { cdns, chosen: c.req.query("frames") === "chosen" || c.req.query("chosen") === "1" });
    return new Response(new Uint8Array(kit), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": attachment(`${artifactFileName(artifact)}-kit`, "zip"), "Cache-Control": "no-store" },
    });
  });
  api.post("/artifacts/:id/move", async (c) => c.json(services.artifacts.move({ ...(await body(c.req)), id: c.req.param("id") })));
  api.get("/artifacts/:id/revisions", (c) => c.json(services.artifacts.revisions(c.req.param("id"))));
  api.post("/artifacts/:id/restore", async (c) => c.json(services.artifacts.restore({ author: "user", ...(await body(c.req)), id: c.req.param("id") })));

  api.all("*", (c) => c.json({ error: { code: "not_found", message: `no route for ${c.req.method} ${c.req.path}` } }, 404));
  return api;
}
