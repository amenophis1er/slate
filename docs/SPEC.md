# roadboard — Specification

Version: 0.1 (draft)
Date: 2026-10-01
Status: design, pre-implementation

## 1. Overview

roadboard is a local, single-user roadmap board for developers. It serves a web UI
and an MCP server over the same core, so a human and an AI agent (Claude Code or any
MCP client) read and write the same board as equals.

The board answers three questions for every project on the machine:

- What is planned, in what order?
- What is in motion right now, and what needs testing?
- Where is the spec or implementation plan for each item?

### Goals

- Zero-setup: one command starts the server, UI and MCP endpoint.
- Agent-native: every UI action has an MCP tool with the same semantics.
- Global: one store covers every workspace and project on the machine.
- Context-aware: the agent can act without naming a project when run inside one.
- Live: the UI reflects agent changes in real time.

### Non-goals (v1)

- Multi-user, auth, remote access. The server binds to localhost only.
- Comments, activity feed, notifications.
- Time tracking, estimates, burndown charts.
- Sync with Linear, GitHub Projects, Jira.

## 2. Concepts

```
Workspace  (root directory + name, e.g. "personal" -> ~/Projects/personal)
  └── Project  (repo path, inherits workspace statuses, may override)
        └── Item  (feature / task card: status, order, milestone, details, refs)
              └── Ref  (typed link: file, url, commit, pr)
```

| Concept   | Definition |
|-----------|------------|
| Workspace | A named root directory. Owns default workflow statuses and tags. |
| Project   | A codebase, identified by its absolute path. Belongs to one workspace. |
| Item      | A unit of roadmap work. Has a workflow `status` and an optional `milestone`. |
| Ref       | A link from an item to a spec, plan, URL, commit or PR. |
| Status    | A workflow column. Configurable per workspace, overridable per project. |
| Milestone | A free-text phase label on an item ("v1", "Q4", "MVP"). Drives the roadmap view. |

Status answers "where in the workflow". Milestone answers "which phase". Both are
views over the same items. There is no separate Roadmap entity.

## 3. Data model

Storage is a single SQLite database. Default path: `~/.roadboard/roadboard.db`
(override with `ROADBOARD_HOME`). IDs are short, URL-safe strings (nanoid, 10 chars).
Timestamps are ISO-8601 UTC strings.

```sql
CREATE TABLE workspaces (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  root_path   TEXT NOT NULL UNIQUE,         -- absolute, normalized
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  path          TEXT NOT NULL UNIQUE,       -- absolute, normalized; drives cwd resolution
  description   TEXT,
  archived      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, name)
);

-- Workflow columns. scope_type/scope_id point at a workspace or a project.
-- A project with zero rows inherits its workspace's rows.
CREATE TABLE statuses (
  id          TEXT PRIMARY KEY,
  scope_type  TEXT NOT NULL CHECK (scope_type IN ('workspace','project')),
  scope_id    TEXT NOT NULL,
  key         TEXT NOT NULL,                -- stable machine key: 'in_motion'
  label       TEXT NOT NULL,                -- display: 'In motion'
  position    INTEGER NOT NULL,             -- column order
  kind        TEXT NOT NULL CHECK (kind IN ('backlog','active','review','done')),
  UNIQUE (scope_type, scope_id, key)
);

CREATE TABLE items (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  details     TEXT,                         -- markdown
  status      TEXT NOT NULL,                -- status.key
  "order"     TEXT NOT NULL,                -- fractional index, sorts lexicographically
  milestone   TEXT,
  priority    INTEGER NOT NULL DEFAULT 0,   -- 0 none, 1 low, 2 medium, 3 high
  tags        TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX items_board ON items(project_id, status, "order");

CREATE TABLE refs (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('file','url','commit','pr')),
  target      TEXT NOT NULL,                -- file: path relative to project root; url: URL; commit: sha; pr: number or URL
  label       TEXT,
  created_at  TEXT NOT NULL
);

-- Item-to-item dependencies (optional in v1, table reserved).
CREATE TABLE item_links (
  from_id   TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  to_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('blocks','relates')),
  PRIMARY KEY (from_id, to_id, kind)
);
```

### Default statuses

Created for every new workspace:

| key        | label      | kind    |
|------------|------------|---------|
| backlog    | Backlog    | backlog |
| planned    | Planned    | backlog |
| in_motion  | In motion  | active  |
| to_test    | To test    | review  |
| done       | Done       | done    |

`kind` lets the system reason about columns without knowing their names:
`get_next` picks from `active` first then `backlog`; moving into a `done` status
sets `completed_at`.

### Ordering

`items.order` is a fractional index string (as in the `fractional-indexing`
package). Inserting between two items generates a key between their keys and
never touches other rows. The API accepts `after` / `before` item ids, or
`position: 'top' | 'bottom'`, and computes the key server-side.

### Path normalization and resolution

All paths are stored absolute, with `~` expanded and symlinks resolved.

Resolution of "current project" from a working directory:

1. Walk up from `cwd`. The first ancestor (or `cwd` itself) that equals a
   `projects.path` wins.
2. Otherwise, the first ancestor equal to a `workspaces.root_path` yields a
   workspace with no project. Tools that need a project then return an error
   that lists the workspace's projects and suggests `create_project`.
3. Otherwise, no context. Tools require explicit ids.

## 4. Architecture

```
packages/
  core/      domain: store (SQLite), services, validation (zod), events
  server/    Hono app: REST API + SSE + static UI + MCP streamable HTTP
  mcp/       MCP server definition (tools, resources, prompts) over core; stdio entry
  ui/        React + Vite board UI
  cli/       `roadboard` binary: start server, add workspace, scan, export
```

Rule: `server` and `mcp` contain no business logic. Both call `core` services.
Every mutation in `core` emits a typed event on an in-process bus. The SSE
endpoint and any future integrations subscribe to that bus.

### Service layer (core)

```ts
workspaces: list, get, create({name, rootPath}), update, remove, scan(id)  // scan registers git repos under root
projects:   list({workspaceId?}), get, create({workspaceId, name, path}), update, archive, resolve(cwd)
statuses:   forProject(projectId), setForScope(scope, statuses[])
items:      list(filter), get, create, update, move({id, status?, after?, before?, position?}), remove, next(projectId)
refs:       add({itemId, type, target, label}), remove, read(refId)        // read: file type only, sandboxed
export:     projectMarkdown(projectId), workspaceMarkdown(workspaceId)
```

`refs.read` resolves `project.path + target`, rejects anything that escapes the
project's workspace root, and returns at most 256 KB.

## 5. HTTP API

Base: `http://127.0.0.1:4848/api`. JSON in, JSON out. Errors: `{ error: { code, message } }`.

```
GET    /workspaces                    list
POST   /workspaces                    { name, rootPath }
GET    /workspaces/:id
PATCH  /workspaces/:id
DELETE /workspaces/:id
POST   /workspaces/:id/scan           discover git repos, returns candidates (no side effects)
GET    /workspaces/:id/statuses
PUT    /workspaces/:id/statuses       replace list

GET    /projects?workspaceId=         list
POST   /projects                      { workspaceId, name, path, description? }
GET    /projects/:id
PATCH  /projects/:id
DELETE /projects/:id
GET    /projects/:id/board            statuses + items grouped by status, ordered
GET    /projects/:id/statuses
PUT    /projects/:id/statuses         override (empty list = inherit)
GET    /projects/:id/export.md
GET    /projects/resolve?cwd=         -> { workspace, project } | 404

GET    /items?projectId=&status=&milestone=&tag=&q=
POST   /items                         { projectId, title, details?, status?, milestone?, priority?, tags?, position?|after?|before? }
GET    /items/:id                     includes refs
PATCH  /items/:id
DELETE /items/:id
POST   /items/:id/move                { status?, after?, before?, position? }
POST   /items/:id/refs                { type, target, label? }
DELETE /items/:id/refs/:refId
GET    /items/:id/refs/:refId/content file refs only

GET    /events?workspaceId=|projectId=   SSE stream of core events
GET    /health
```

Event payloads: `{ type: 'item.created' | 'item.updated' | 'item.moved' | 'item.deleted' | 'project.*' | 'workspace.*', id, projectId, workspaceId, data }`.

## 6. MCP server

Transports:

- Streamable HTTP at `http://127.0.0.1:4848/mcp` (served by the running server).
- stdio via `roadboard mcp`, which connects to the running server or, if none,
  opens the database directly. Claude Code config:

```json
{ "mcpServers": { "roadboard": { "command": "npx", "args": ["roadboard", "mcp"] } } }
```

Every tool accepts an optional `cwd`. When omitted, the stdio transport uses the
process cwd; HTTP clients should pass it. `project_id` is optional wherever
context can resolve it.

### Tools

| Tool | Input | Returns |
|------|-------|---------|
| `list_workspaces` | — | workspaces with project counts |
| `create_workspace` | name, root_path | workspace |
| `scan_workspace` | workspace_id, register?: boolean | discovered repos; registers them when `register` is true |
| `list_projects` | workspace_id? | projects |
| `create_project` | name, path, workspace_id? (inferred from path when omitted), description? | project |
| `resolve_context` | cwd? | { workspace, project } |
| `get_board` | project_id?, cwd?, include_done?: boolean | columns in order, each with ordered items (id, title, milestone, priority, tags, ref count) |
| `add_item` | project_id?, title, details?, status?, milestone?, priority?, tags?, position?/after?/before?, refs?: Ref[] | item |
| `add_items` | project_id?, items: AddItem[] | items, inserted in given order at the end of their column |
| `get_item` | item_id | item with details and refs |
| `update_item` | item_id, title?, details?, milestone?, priority?, tags? | item |
| `move_item` | item_id, status?, after?/before?/position? | item |
| `delete_item` | item_id | ok |
| `get_next` | project_id?, cwd? | the top item in the first `active` column, else top of first `backlog` column, with refs; null if empty |
| `attach_ref` | item_id, type, target, label? | ref |
| `read_ref` | ref_id | file content (file refs only) |
| `search_items` | query, workspace_id?, project_id?, status?, milestone?, tag? | items |
| `set_statuses` | project_id? or workspace_id, statuses: {key,label,kind}[] | statuses |

Tool descriptions are written for an agent: each states when to use it, what the
side effects are, and that `move_item` to a `done` column marks completion.

### Resources

```
roadboard://workspaces                        markdown index of workspaces and projects
roadboard://project/{id}                      markdown board: columns, items, milestones, refs
roadboard://project/{id}/item/{itemId}        markdown item: details + refs
```

The project resource is the "load the whole picture" entry point and mirrors
the `export.md` endpoint.

### Prompts

- `plan_phase` (project_id, milestone): asks the agent to review backlog and
  propose an ordered set of items for the milestone, then add them with `add_items`.
- `status_report` (workspace_id?): summarizes what is in motion, to test, and done
  since a given date across projects.

## 7. UI

Single-page app at `http://127.0.0.1:4848`.

- **Workspace switcher** in the header. Remembers last choice.
- **Project list** sidebar per workspace, with counts of active items.
- **Board view** (default): one column per status, drag and drop between and
  within columns. Card shows title, milestone chip, priority, tags, ref count.
- **Roadmap view**: same items grouped by milestone, ordered by status kind then order.
- **Workspace view**: all `active` and `review` items across the workspace's projects.
- **Item drawer**: title, details (markdown editor with preview), status, milestone,
  priority, tags, refs list. File refs open in a read-only viewer via `read_ref`.
- **Live**: subscribes to `/events`; a card moved by an agent animates into place.
- **Keyboard**: `n` new item, `/` search, `j`/`k` navigate, `e` edit, `1..5` move to column.

No login, no settings page beyond statuses and workspace management.

## 8. CLI

```
roadboard                      start server + UI (default port 4848), opens browser
roadboard mcp                  stdio MCP server
roadboard ws add <name> <path> create workspace
roadboard ws scan <name>       discover and register repos
roadboard add "title" [--status planned] [--milestone v1]   add item to project resolved from cwd
roadboard next                 print next item
roadboard export [project]     markdown to stdout
```

The CLI is a thin client over the HTTP API, falling back to direct core access
when the server is not running.

## 9. Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Language | TypeScript, Node 20+ | MCP SDK and ecosystem are strongest here |
| MCP | `@modelcontextprotocol/sdk` | official, supports stdio + streamable HTTP |
| HTTP | Hono | small, fast, serves static + SSE easily |
| DB | better-sqlite3 + Drizzle | sync, single file, typed schema and migrations |
| Validation | zod | shared schemas between REST, MCP tool inputs and UI |
| Ordering | fractional-indexing | proven keys for reorder without renumber |
| UI | React 18, Vite, @dnd-kit, Tailwind | drag and drop, fast dev loop |
| Monorepo | pnpm workspaces + turborepo | package boundaries enforce the core rule |
| Tests | vitest | core services get the bulk of tests |

## 10. Security

- Server binds to `127.0.0.1` only. A `--host` flag exists but warns.
- `read_ref` and file refs are sandboxed to the project's workspace root; path
  traversal and symlink escapes are rejected after `realpath`.
- No shell execution. `scan_workspace` only reads directories looking for `.git`.
- Database file is created with mode 0600.

## 11. Milestones

### M0 — Skeleton
Monorepo, core schema + migrations, workspace/project/item services with tests,
fractional ordering, cwd resolution.

### M1 — MCP first
All tools, resources and prompts over core. stdio transport. Manual test from
Claude Code: create workspace, scan, add items, move, get_next, read_ref.

### M2 — Server + UI
Hono API, SSE, board view with drag and drop, item drawer, workspace switcher.
MCP over streamable HTTP on the same port.

### M3 — Polish
Roadmap and workspace views, keyboard shortcuts, markdown export, CLI commands,
`npx roadboard` packaging.

Done means: open a terminal in any registered project, run Claude Code, ask
"what is next on the board", watch it pick the item, read the linked plan,
and move the card, with the browser updating live.

## 12. Open questions

- Should `details` support front-matter style fields the agent can parse, or is
  structured columns plus markdown enough? (Leaning: enough.)
- Export format: one `ROADMAP.md` per project checked into the repo, regenerated on
  change, or export-on-demand only? (Leaning: on-demand in v1, auto-write opt-in later.)
- Item dependencies (`item_links`): expose in v1 or reserve the table and skip the UI?
  (Leaning: reserve, skip.)
