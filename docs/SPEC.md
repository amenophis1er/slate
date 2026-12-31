# slate — Specification

Version: 0.2 (draft)
Date: 2026-10-01
Status: implemented; kept up to date with the code

Changes from 0.1: server is the sole database writer; status replacement rules;
`get_next` and completion rules; ordering rules; item links promoted to v1;
optimistic concurrency via `revision`; ordered milestones; service install,
stop, restart, upgrade; tighter local-access security; operation matrix as the
single contract for REST, MCP and CLI.

## 1. Overview

slate is a local, single-user roadmap board for developers. It serves a web UI
and an MCP server over the same core, so a human and an AI agent (Claude Code or any
MCP client) read and write the same board as equals.

The board answers four questions for every project on the machine:

- What is planned, in what order?
- What is in motion right now, and what needs testing?
- What is blocked, and by what?
- Where is the spec or implementation plan for each item?

### Goals

- Zero-setup: one command starts the server, UI and MCP endpoint.
- Always on: installs as a user service, survives reboots, upgrades in one command.
- Agent-native: every UI action has an MCP tool with the same semantics.
- Global: one store covers every workspace and project on the machine.
- Context-aware: the agent can act without naming a project when run inside one.
- Live: the UI reflects agent changes in real time.

### Non-goals (v1)

- Multi-user, auth, remote access. The server binds to localhost only.
- Activity feed, notifications, a chat between agents. (An item has a thread for handoffs and questions: section 3, "Threads".)
- Time tracking, estimates, burndown charts.
- Sync with Linear, GitHub Projects, Jira.
- Windows service install (the server runs on Windows; `service install` is macOS and Linux only).

## 2. Concepts

```
Workspace  (root directory + name, e.g. "personal" -> ~/Projects/personal)
  └── Project  (repo path, inherits workspace statuses, may override; ordered milestones)
        └── Item  (feature / task card: status, sort key, milestone, details, refs, links)
              ├── Ref   (typed link out: file, url, commit, pr, artifact)
              └── Link  (typed link to another item: blocks, relates)
```

| Concept   | Definition |
|-----------|------------|
| Workspace | A named root directory. Owns default workflow statuses and tags. |
| Project   | A codebase, identified by its absolute path, or something with no repository (a trip, hiring). Belongs to one workspace. Owns an ordered milestone list. |
| Item      | A unit of roadmap work. Has a workflow `status` and an optional `milestone`. |
| Ref       | A link from an item to a spec, plan, URL, commit or PR. |
| Link      | A directed relation between two items: `blocks` or `relates`. |
| Status    | A workflow column. Configurable per workspace, overridable per project. |
| Issue     | A report an agent or a local program filed into a project. Not an item until someone accepts it. |
| Milestone | A phase label on an item ("v1", "Q4", "MVP"). Ordered per project. Drives the roadmap view. |

Status answers "where in the workflow". Milestone answers "which phase". Both are
views over the same items. There is no separate Roadmap entity.

## 3. Data model

Storage is a single SQLite database. Default path: `~/.slate/slate.db`
(override with `SLATE_HOME`, which also relocates logs, backups and the pid
file). WAL mode, `foreign_keys = ON`, `busy_timeout = 5000`. IDs are short,
URL-safe strings (nanoid, 10 chars). Timestamps are ISO-8601 UTC strings.

```sql
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,                   -- 'schema_version', 'created_by_version'
  value TEXT NOT NULL
);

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
  path          TEXT NOT NULL UNIQUE,       -- absolute, normalized; inside workspace.root_path, or slate's own folder when no_repository
  description   TEXT,
  milestones    TEXT NOT NULL DEFAULT '[]', -- JSON array of strings, ordered; roadmap view order
  archived      INTEGER NOT NULL DEFAULT 0,
  pinned        INTEGER,                    -- place in the user's list of pinned projects, from 1; null: not pinned (schema 23)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, name)
);

-- Workflow columns. scope_type/scope_id point at a workspace or a project.
-- A project with zero rows inherits its workspace's rows.
-- Exactly one row per scope has is_default = 1.
CREATE TABLE statuses (
  id          TEXT PRIMARY KEY,
  scope_type  TEXT NOT NULL CHECK (scope_type IN ('workspace','project')),
  scope_id    TEXT NOT NULL,
  key         TEXT NOT NULL,                -- stable machine key: 'in_motion'
  label       TEXT NOT NULL,                -- display: 'In motion'
  position    INTEGER NOT NULL,             -- column order
  kind        TEXT NOT NULL CHECK (kind IN ('backlog','active','review','done')),
  is_default  INTEGER NOT NULL DEFAULT 0,   -- where new items land when status is omitted
  UNIQUE (scope_type, scope_id, key),
  UNIQUE (scope_type, scope_id, position)
);

CREATE TABLE items (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  details      TEXT,                        -- markdown
  status       TEXT NOT NULL,               -- status.key of the project's effective statuses
  sort_key     TEXT NOT NULL,               -- fractional index, sorts lexicographically within (project, status)
  milestone    TEXT,
  priority     INTEGER NOT NULL DEFAULT 0,  -- 0 none, 1 low, 2 medium, 3 high
  tags         TEXT NOT NULL DEFAULT '[]',  -- JSON array of strings
  revision     INTEGER NOT NULL DEFAULT 1,  -- incremented on every write to this row
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (project_id, status, sort_key)
);

CREATE TABLE refs (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('file','url','commit','pr','artifact')),
  target      TEXT NOT NULL,                -- file: path relative to project root, optionally #L40 or #L40-80; url: URL; commit: sha; pr: number or URL; artifact: the artifact's id
  label       TEXT,
  created_at  TEXT NOT NULL
);

-- Directed item-to-item links. Both items must belong to the same workspace.
CREATE TABLE item_links (
  from_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  to_id       TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('blocks','relates')),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, kind),
  CHECK (from_id <> to_id)
);
CREATE INDEX item_links_to ON item_links(to_id, kind);

-- Every change of an item's column (section 3, "Moves").
CREATE TABLE item_moves (
  id          INTEGER PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_key    TEXT,                         -- null: the item was made in the column it is `to`
  from_label  TEXT,
  from_kind   TEXT,
  to_key      TEXT NOT NULL,
  to_label    TEXT NOT NULL,                -- label and kind as they were then
  to_kind     TEXT NOT NULL,
  moved_by    TEXT,                         -- 'user', 'agent', 'slate' (following git), or null: not known
  client      TEXT,                         -- the program an agent used, as it names itself, or null
  at          TEXT NOT NULL
);
CREATE INDEX item_moves_item ON item_moves(item_id);
CREATE INDEX item_moves_project ON item_moves(project_id, at);

-- Artifacts: documents made in a project, optionally attached to one of its items.
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  number INTEGER,                     -- per project, never reused: its key is <project key>-A<number>, SLT-A3
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,                 -- 'markdown', 'sheet', 'html', 'canvas' or 'design'; validated in code
  title TEXT NOT NULL,
  content TEXT NOT NULL,              -- the current revision's, at most 1 MB
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE artifact_revisions (     -- every change of kind, title or content; the last 50 are kept
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'markdown', -- what its content is: the artifact's kind may have changed since
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  author TEXT NOT NULL,               -- 'agent' (MCP) or 'user' (the UI and the HTTP API by default)
  note TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (artifact_id, revision)
);
CREATE TABLE sheet_changes (          -- a row per write of a sheet, the last 500 of each (schema 21)
  seq INTEGER PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,          -- the one it made, or came to when it changed nothing
  made INTEGER NOT NULL,              -- 0 when it changed nothing: kept for its op_ids
  author TEXT NOT NULL,
  moves TEXT NOT NULL,                -- JSON: where it took the rows and columns there were, and the cells it changed
  op_ids TEXT NOT NULL                -- JSON: the ids of the edits it made, so that one sent again is made once
);

-- Issues: reports in a project's inbox, apart from its items (section 3, "Issues").
CREATE TABLE issues (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL,            -- per project (projects.next_issue_number), never reused: SLT-I3
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  details TEXT,                       -- markdown
  reporter TEXT NOT NULL,             -- the agent's or app's name, as it gave it
  from_cwd TEXT,                      -- where it was filed from, and the project that was in
  from_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  fingerprint TEXT,
  same TEXT NOT NULL,                 -- what makes two reports one: the fingerprint, else reporter and title
  count INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','accepted','duplicate','dismissed')),
  item_id TEXT REFERENCES items(id) ON DELETE SET NULL, -- the item it became, or repeats
  created_at TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (project_id, number),
  UNIQUE (project_id, same)
);

-- Notes, handoffs and questions on an item or a project (section 3, "Threads", "Messages on a project"; schema 24, 27).
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL,            -- per project (projects.next_message_number), never reused: SLT-M3
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id TEXT REFERENCES items(id) ON DELETE CASCADE, -- null: on the project itself, never a handoff
  kind TEXT NOT NULL CHECK (kind IN ('note','handoff','question')),
  text TEXT NOT NULL,                 -- a note's or a question's words; what is done, for a handoff
  todo TEXT, watch_out TEXT, branch TEXT, commit_sha TEXT, -- a handoff's
  written_by TEXT, name TEXT, client TEXT, -- as slate was told: user, agent or null; the name given; the MCP client
  for_user INTEGER,                   -- a question's: 1 for the user, 0 for an agent
  answer TEXT, answered_by TEXT, answer_name TEXT, answer_client TEXT,
  resolved_at TEXT,                   -- null while a question is open
  created_at TEXT NOT NULL,
  UNIQUE (project_id, number)
);

-- What agents may wait for on an item, in order (section 3, "Waiting"; schema 26, with items.wakes_left).
CREATE TABLE arrivals (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, -- what a wait goes on from
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('handoff','question','answer','review')),
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  review_id TEXT REFERENCES reviews(id) ON DELETE CASCADE,
  name TEXT,                          -- who wrote it
  UNIQUE (message_id, kind), UNIQUE (review_id)
);

-- Reviews of an item's work, and what they found (section 3, "Reviews"; schema 25).
CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL,            -- per project (projects.next_review_number), never reused: SLT-R12
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,           -- the commit read
  round INTEGER NOT NULL,             -- the item's reviews of one commit are a round
  branch TEXT,
  verdict TEXT CHECK (verdict IN ('clear','changes')), summary TEXT,
  written_by TEXT, name TEXT NOT NULL, client TEXT, -- as for messages
  created_at TEXT NOT NULL,
  filed_at TEXT,                      -- null while it is being written
  UNIQUE (project_id, number)
);
CREATE TABLE findings (
  review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,            -- within its review: SLT-R12.3
  severity TEXT NOT NULL CHECK (severity IN ('high','medium','low')),
  file TEXT, line INTEGER, text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','fixed','declined','duplicate')),
  commit_sha TEXT, reason TEXT, same_review TEXT, same_number INTEGER, -- the fix, why, the finding it repeats
  settled_by TEXT, settled_name TEXT, settled_client TEXT, settled_at TEXT,
  PRIMARY KEY (review_id, number)
);
```

Statuses have no foreign key from `items.status` because a project may inherit
its workspace's rows. The service layer enforces that every item's status exists
in its project's effective status list (section 3, "Status replacement").

### Default statuses

Created for every new workspace:

| key        | label      | kind    | default |
|------------|------------|---------|---------|
| backlog    | Backlog    | backlog | yes     |
| planned    | Planned    | backlog |         |
| in_motion  | In motion  | active  |         |
| to_test    | To test    | review  |         |
| done       | Done       | done    |         |

`kind` lets the system reason about columns without knowing their names. A scope
must have at least one status and exactly one default. Kinds may repeat (two
`active` columns is fine). A scope with no `done` kind simply never completes items.

### Status replacement

`statuses.setForScope(scope, statuses[], remap?)` replaces the full list in one
transaction:

1. Validate: non-empty, unique keys, unique positions, exactly one default.
2. Compute the set of projects affected (the project itself, or every
   non-overriding project in the workspace).
3. For every item in those projects whose status key is not in the new list,
   require an entry in `remap: { [oldKey]: newKey }`. Missing entries fail the
   whole call with `status_in_use` and the list of stranded keys and counts.
4. Remapped items keep their relative order and are appended to the bottom of
   the new column. Moving into a `done` kind sets `completed_at`; moving out
   clears it.

Setting a project's list to empty means "inherit" and runs the same remap
check against the workspace list. Deleting a workspace or project cascades to
its status rows.

### Completion

- Moving an item into a `done` kind sets `completed_at = now` if it is null.
- Moving between two `done` columns preserves `completed_at`.
- Moving out of a `done` kind clears `completed_at`.
- Creating an item directly in a `done` column sets `completed_at = now`.

### Moves

Each change of an item's column is recorded in `item_moves`, in the transaction that
makes it, whatever asks for it: a move from the page, MCP, the CLI or the HTTP API, an
import, `slate shipped`, git transitions, and columns replaced with a `remap`. Making an
item records the column it starts in, with no `from`. An open item shows its time in
each column, and the statistics count with them.

- Reordering inside a column records nothing, nor does a column that gets another label,
  position or kind and keeps its key: the item did not leave it. An import that changes
  nothing or is a dry run records nothing.
- A record holds the label and kind its columns had then, so it reads the same after the
  column is renamed or removed. Items a `remap` moves are recorded as moved, by whoever
  changed the columns.
- `by` is what slate is told, never a guess: `user` for the page (its requests carry its
  origin), `agent` for MCP, `slate` for git transitions. The CLI and other HTTP clients
  do not say, so theirs is null. A claim's holder need not be who moves the item, so it
  is not taken for it.
- `client` is the program an agent moved it with (`claude-code`), by the name it gave
  `slate mcp` when it connected; the proxy passes it on in each tool call's `_meta`
  (`slateboard/client`), kept printable and to 100 characters. It names a program, not a
  session, and is what the caller claims, not proof. Null for a client that posts to
  `/mcp` directly, whose requests do not repeat its name, and for an older proxy.
- Items made before moves were recorded have no record until they next move, whose
  `from` shows that they existed before. None is made up from `created_at` or `completed_at`.
- Records last as long as the item and go with it (or its project). Deleting is final, so
  an item that an import brings back under its old id starts a new history: the column it
  was imported in, at the time of the import. Board files carry no moves.

`moves.forItem` and `moves.forProject` read them, oldest first:
`{ itemId, projectId, from: { key, label, kind } | null, to: { key, label, kind }, by, client, at }`.

### Statistics

`services.stats` says how a project is going, or several together: a workspace's, or every
one, without the archived ones and the personal space. The Statistics page, `slate stats`
and the HTTP API show the same answer. There is no MCP tool: tool definitions are near
their size limit, and an agent asks for the next item, not for how it went.

Each figure is the list of the items behind it. `cards` holds each of those once.

- **Stale** is an open item not touched for 14 days: no edit, move, message or
  answer in its thread, review, settled finding or attached reference. A link or a claim is
  not one. **Stuck** is one of those in an active column. **Blocked** is an open item
  with an open blocker, in any project.
- `waitedFor` names up to five items that the most blocked ones wait for, directly or
  through others.
- `weeks` are the last twelve, from each Monday in the time zone of the machine slate
  runs on, none from before the first item; the last is not over. They count the items
  there are: a deleted one is in none, and one reopened counts as open all along.
- `createdToDone` and `startedToDone` are of the items finished in those weeks: the median
  and what nine in ten stay within. An item that was done when it was put on the board
  is left out. The start is the first move to an active column, and counts only for an
  item whose every move is recorded.
- `stays` is the time in each column, summed per item, over the stays that ended in those
  weeks and of which both ends were recorded.
- Of several projects, `columns` are what the columns are for (not started, in motion,
  ready to check), and `milestones` and `stays` are null: each project has its own.
- What is not known is null or left out, never estimated. No figure says who did what.

### Ordering

`items.sort_key` is a fractional index string (as in the `fractional-indexing`
package), scoped to `(project_id, status)`. Placement is expressed as exactly one of:

| Argument    | Meaning |
|-------------|---------|
| `position`  | `'top'` or `'bottom'` of the destination column |
| `after`     | an item that must already be in the destination column |
| `before`    | an item that must already be in the destination column |

`after` and `before` take an id, a key, or a bare number of the destination project,
when an item is created as when it is moved.

Rules:

- Passing more than one placement argument is `invalid_argument`.
- An anchor outside the destination project or column is `invalid_anchor`.
- A move that changes status without a placement argument lands at the bottom.
- A move that keeps the status and has no placement argument is a no-op for ordering.
- Placement computation and the write happen in one transaction. The unique
  index on `(project_id, status, sort_key)` turns a race into a constraint
  error, which the service retries once with a fresh key.

### Milestones

`projects.milestones` is the ordered list of milestone names for the roadmap
view. Setting `item.milestone` to a name not in the list appends it. Removing a
name from the list is allowed only when no item uses it, unless `remap` is given.
Items with no milestone appear last under "Unscheduled".

### Links

| kind      | Direction | Semantics |
|-----------|-----------|-----------|
| `blocks`  | `from` blocks `to` | `to` is blocked while `from` is not in a `done` kind. |
| `relates` | symmetric | Informational. Stored once with `from_id < to_id`. |

- Both items must be in the same workspace. Cross-project links are allowed.
- `blocks` links are checked for cycles at insert time (`link_cycle` error, which names both items).
- An item is **blocked** when at least one `blocks` link points at it from an
  item that is not done. Blocked is derived, never stored.
- `get_next` skips blocked items. The board marks blocked cards.
- Deleting an item deletes its links in both directions.

### Optimistic concurrency

Every write to an item increments `revision`. `update_item` and `move_item`
accept an optional `expected_revision`. When provided and stale, the call fails
with `conflict` and returns the current item. The UI sends it from the drawer (see
"Item drawer" for what it does with a conflict); agents usually omit it.

### Checklists in details

A checklist is the tasks (`- [ ]`) in an item's details; slate supports one and asks for
none. One point is ticked or unticked by its words, in the details as they are at that
moment (one transaction), so the text is not sent again and an edit made just before
stays. All the words of the point must match, as written or as read on the page, whatever the
case; `under` names a heading or list item it is in when several points say
the same. A point that is not there is `not_found`, one of several alike
`invalid_argument`: nothing is ticked on a guess, and the message lists what there is.
The page ticks by the text it showed, as in documents, and details saved from it keep the
ticks made while they were written, but for a point that was reworded, added to or taken
out: what it says now has not been verified.

Items and board cards carry `checklist: { done, total }` when their details have one. A
move to a done column that leaves points goes through and says how many in its answer
(`warning`), which the CLI prints (`slate mv`, `slate done`, `slate shipped`) and the page
shows, with an Undo that puts the item back where it was. An import that moves an item
there says it in its `warnings`. Open questions in the item's thread and what its reviews leave are told in the same `warning` ("Threads", "Reviews"). Moves slate makes by itself from commits never go to done,
so they warn nobody; the card shows its count in every column, in the danger colour when it
is done with points left.

### Projects without a repository

`projects.create` without a `path` makes a project that has no repository (a trip,
hiring, a client before there is code). As for the personal space, slate makes and
owns its folder, `$SLATE_HOME/projects/<id>`, so `projects.path` always has a value; the
project is marked (`projects.no_repository`, schema 14; `noRepository` in answers) and
is never `missing`. Its workspace is the one given, else the only one there is, else an
error that names them (MCP and the CLI first try the one the cwd is in).

Board, roadmap, overview, artifacts, export and import work as for any project (an
import skips the file refs, with a warning for each). What
needs a repository is empty or refused: no architecture views, no TODO comments, no file
refs, and `roadmapFile`, `archAuto` and `gitTransitions` cannot be turned on. Commits are
read from the workspace's other repositories only, as slate's folder may sit in one that
has nothing to do with it. A scan does not look in `$SLATE_HOME/projects`, and nothing in
it can be registered. Its folder stays put when the workspace moves. Agents name it by
its key (`project_id: TRIP`, `TRIP-3`): no folder of the user's leads to it, though a cwd
inside slate's folder for it resolves to it as in any project. `slate start` refuses its
items, as there is nowhere to make a branch.

Creating one is not repeatable by path, so its name must be new in the workspace, in any
case and archived projects included: a retry gets a `conflict` that names the existing
project's key, not a second board. How an accent is stored and the kind or number of
spaces make no new name either. Renaming any project follows the same rule. A project made
from a folder keeps the suffix (`app-2`).

Setting a `path` (the settings, `update_project`, `slate project path`) gives it its
repository, by the rules of a repository that moved; id, key, items and artifacts are
untouched. slate's folder is then removed, as when the project or its workspace is
deleted, but only when it is empty: with anything in it, it stays and the answer names
it (`keptFolder`; `keptFolders` for a workspace).

### Path normalization and resolution

All paths are stored absolute, with `~` expanded and symlinks resolved via
`realpath`. A project's path must be inside its workspace's root (`containment`
error otherwise), unless it has no repository. Workspaces may not nest. A path that no longer exists is kept
and flagged `missing: true` in reads; nothing is auto-deleted.

Resolution of "current project" from a working directory:

1. Walk up from `cwd`. The first ancestor (or `cwd` itself) that equals a
   `projects.path` wins.
2. If step 1 fails and `cwd` or an ancestor contains a `.git` *file* (a git
   worktree), read its `gitdir`, derive the main repository path, and retry
   step 1 with that path.
3. Otherwise, the first ancestor equal to a `workspaces.root_path` yields a
   workspace with no project. Tools that need a project then return
   `no_project` with the workspace's projects and a suggestion to `create_project`.
4. Otherwise, no context. Tools require explicit ids (`no_context`).

### File refs

A file ref's target is a path relative to the project root, stored with `/`
separators after `~` expansion, `.`/`..` collapsing and the sandbox check
(section 10). It may point at lines: `src/a.ts#L40` or `src/a.ts#L40-80`.

- **Line ranges.** `#L40`, `#L40-80` and `#L40-L80` are accepted and stored as
  `#L40` (one line, also for `#L40-40`) or `#L40-80`. Lines are 1-based and
  inclusive: a start of 0 or an end before the start is `invalid_argument`, as is
  a suffix that starts like one but is malformed (`#L4x`, `#L4-`). Any other `#`
  is part of the path. The sandbox check applies to the path part.
- **Reading.** `refs.read` on a ref with a range returns only those lines (with
  their line endings) in `content` and `lines: { start, end, total }`, `total`
  being the file's line count; a range that runs past the end returns the lines
  there are (none when `start > total`). `full` returns the whole file and still
  reports `lines` (the UI's viewer uses it). The 256 KB cap and the `binary` and
  `missing` states apply to the whole file; `size` is the file's size.
- Board files carry the target as is, so ranges round-trip.

### Commits

Commit refs store a sha (4 to 64 hex characters, lowercased). Nothing about a
commit is copied into the database; it is read from the workspace's repositories
when the item is read. No schema change: discovered commits are derived, never stored.

- **Workspace repositories.** A planning board often ships its work in sibling
  repositories, so an item's commits are read from every project repository in
  its workspace: the item's own project first, then the others by name. Projects
  that share one repository count once (the first wins); paths that are not
  repositories are skipped; at most 25 repositories are read. A workspace with one
  project reads only that project. Every resolved or discovered commit carries
  the project it was read from: `projectId`, `projectName`, `projectPath`.

- The repository is found from `projects.path`: a `.git` directory or file in it
  or an ancestor (a worktree's `.git` file is followed to its `gitdir`, and that
  gitdir's `commondir` to the shared objects and refs), or the path itself when
  it is a bare repository. Packed refs, packed objects and shallow clones are read
  as git reads them.
- Reads use isomorphic-git over `node:fs` in-process (section 10: no shell) and are
  read-only. A missing path, a directory that is not a repository, or an unborn
  HEAD yields "nothing found", never an error.
- **Resolution.** A commit ref read through `items.get` over REST or MCP carries
  `commit: { sha, shortSha, subject, author, date, projectId, projectName, projectPath } | null`,
  from the first workspace repository that has the sha (own project first); null
  means none has it (unknown, ambiguous or not a commit). Abbreviated shas are
  expanded. The project is derived on each read, not stored.
- **Discovery.** `items.commits` walks back from each repository's HEAD (500
  commits per repository by default) and returns the commits whose message
  contains the item id or the item key as a whole token (for example a trailing
  `slate: SLT-42` line; keys match in any case, `SLT-42` never matches `SLT-420`), merged with the item's resolvable commit refs, newest first across
  repositories, each flagged `source: 'ref' | 'discovered'`. A sha found in two
  repositories (a clone) is listed once, under the first.
- Walks and lookups are cached in memory per repository, keyed by the HEAD sha,
  for 15 s. A new commit moves HEAD, so it shows on the next read.
- **Finishing with a commit.** `items.move` with `commit` requires a `done`
  destination, resolves the sha across the workspace's repositories (`invalid_argument`
  when none has it), and attaches the full sha as a commit ref in the same transaction
  as the move. It is idempotent: a ref with that sha, or an abbreviation of it, is
  not added twice.

### Pull requests

A `pr` ref is a number, in the repository of the item's project, or the address of a
pull request. Its status is read from GitHub through the user's own `gh`: `{ number,
state: open | draft | merged | closed, checks: passing | failing | running | null }`.
Without `gh`, a sign-in, a connection or access to the pull request there is no
status, and never an error.

- **Repository of a number:** none in a project without a repository; else its repository's
  remote, in the order gh prefers
  them: the one of `gh repo set-default`, else `upstream`, `github`, `origin`, then any other. Unlike gh, a remote
  on a host gh is not signed in to is not passed over; its numbers then have no status.
- **Never waited for.** `prs.forProject` and `prs.forItem` answer at once with what is
  known, `pending: true` while the rest is being read behind them. The board and item
  responses do not carry it and do not ask for it. A board asks about its unfinished items
  only (the 100 pull requests of the most recently changed ones); opening an item asks
  about its own, finished or not. `get_item` gives a ref's status as `pr` when it is
  already known and still current, and asks nothing.
- **Reading.** One GraphQL query (`gh api graphql`) per repository for up to 50 pull
  requests, at most two gh processes at once, each stopped after 10 s.
- **Cache**, in memory only: 60 s, ten minutes for a merged or closed one, five for one
  that is not visible. A status GitHub no longer confirms is dropped five minutes after
  that; an error on one pull request of a query leaves the others, and what was known of it. A repository that fails is asked again after a minute, doubling to 15; a host gh
  is not signed in to, after five. Only an open page asks, so nothing is read in the background.

### Item keys

Every item has a readable key, `SLT-42`: its project's key and its number.

- **Project key:** 2 to 5 letters, stored upper case, unique across the store.
  Suggested from the name when a project is created (`slate` → `SLT`, initials for
  several words: `widget-plugins` → `WPL`), editable (`projects.update { key }`).
  `project_keys` keeps every key a project has had, so old keys keep resolving
  and are never given to another project.
- **Item number:** `projects.next_number`, taken in the transaction that creates
  the item, never reused (deleting SLT-3 does not free 3). `(project_id, number)`
  is unique. Migration 2 numbers existing items in creation order; projects get
  keys when the store opens.
- **Lookup:** every service call that takes an item id also takes its key, in any
  case (`resolveItemId`); MCP and the CLI also take a bare number with a project
  context. Item search matches a key or a number. The nanoid stays the primary key,
  and board files keep showing ids, so they round-trip between stores.
- Items and board summaries carry `key`; projects carry `key`.
- **Current item:** `slate start <item>` (a key, a bare number or an id) creates and
  checks out `slate/<key>-<title words>` in the project's repository and moves the
  item to the first active column; it refuses a dirty working tree (untracked files
  are fine) and an existing branch. `projects.resolve` (`resolve_context`,
  `GET /context`) returns the checked-out `branch` and the `item` a `slate/<key>…`
  branch names when it belongs to the project, worktrees included (each reads its
  own HEAD). `slate current` prints it.
- **Claims:** `items.claim { id, by, minutes?, force? }` marks who works on an
  item (a worktree path or session id) until a time (default 120 minutes;
  claiming again renews); another live claim fails with `claimed` (409) unless
  `force`. `items.release { id, by?, force? }` drops it. Claims do not bump the
  revision. `items.next` skips items under someone else's live claim (`claimant`
  names yours; MCP defaults it to cwd) and reports `skippedClaimed`. Items and
  board summaries carry `claim: { by, until } | null` (expired → null). MCP
  `claim_item` / `release_item`, REST `POST /items/:id/claim|release`.
  `slate start` claims the item for the repository's top-level directory.
- **Git-driven moves** (per project, off by default: `projects.update { gitTransitions }`,
  MCP `update_project git_transitions`, a checkbox in project settings): every minute the
  server runs `items.syncFromGit` for each such project. A not-started item with a
  related commit (attached, or naming its id or key) moves to the first active column;
  an active item with a related commit reachable from the project repository's default
  branch (`origin/HEAD`, else `main`, else `master`) moves to the first review column; a
  not-started item whose commit already landed goes straight to review. Review and done
  items are left alone and nothing moves backwards. Schema 4 adds
  `projects.git_transitions`.
- **Part of the work:** a `slate:` line of a commit message may mark a mention as only
  part of an item: `slate: SLT-42 (part)` (also `(partial)`, `(part 2/3)`). Such a commit is discovered and listed like
  any other and starts the item (not started → active), but it never finishes it: it
  does not send the item to review, and `slate shipped` does not move it to done. The
  marker covers the key wherever else the text names it; another `slate:` line naming
  the item without the marker lifts it, and so does attaching the commit to the item
  as a ref. The marker is read only on a `slate:` line (`mentions.ts`). A commit that
  names an item by id and by key is one mention of it: a `slate:` line naming either
  without the marker lifts it, the other standing only in the text does not.
- **Shipped:** `slate shipped [<ref>] [--since <ref>] [--check | --dry-run]` says `<ref>`
  is out (default: the newest tag reachable from HEAD, `git describe --tags --abbrev=0`;
  with git config `slate.releaseTags` set to a glob such as `v*`, only tags matching it
  count, for the default and for `--since`, so a `nightly` or `ext-…` tag neither is
  nor cuts a release).
  Its commits are those reachable from `<ref>` and not from `--since` (default: the
  newest tag reachable from the commit before `<ref>`; without one, everything up to
  `<ref>`), at most 5000. One of them finishes an item of the cwd's project when it
  names the item on a `slate:` line without `(part)` and is not a revert or reapply
  (`Revert "…"`, `Reapply "…"`), or when it is attached to the item as a commit ref
  (the ref's target is its sha or a prefix of it), whatever its message says. Every
  item one of them finishes that is not in a done column moves to the first done
  column with the newest such commit attached (`items.move` with `commit`). A key or
  id only in the text ("fix: regression introduced by SLT-12") finishes nothing:
  discovery and git-driven moves read it, `slate shipped` only lists it. It prints
  what moved, what failed to, the items named only as `(part)` (`part`), those named
  only in the text (`mentioned`), and the commits that name no item and are attached
  to none (merges and messages with a `slate: none` line are not listed); the last
  line counts them. Only items not in a done column that have refs are read in full
  (`GET /items/:id`) for their commit refs. The CLI reads the repository at cwd with
  `git`, like `slate start`; the server is not involved in reading it.
  `--dry-run` changes nothing. A failed move exits 1, after the others are made.
  `--check` changes nothing and exits 3 when items are left to move, 0 otherwise, and is silent with exit 0 when there is no repository,
  no tag or no project. After a release that failed and was cut again under a new
  tag, name the last good one: `slate shipped v3 --since v1`.
- **Commit hook:** `slate hooks install` writes a `commit-msg` hook to the
  repository's hooks directory (`git rev-parse --git-path hooks`, so
  `core.hooksPath` and worktrees work). On a `slate/<key>…` branch it adds a
  `slate: <KEY>` trailer with `git interpret-trailers`, unless the message already
  names the key as a whole token (any case). It reads the key from the branch, so
  no server is involved. It leaves merges and empty messages alone (an empty
  message still aborts the commit, which is why it is commit-msg and not
  prepare-commit-msg, which runs before the editor). An existing hook is kept as
  `commit-msg.slate-chained` and runs first; `slate hooks uninstall` puts it back.
  `slate hooks status` and `slate doctor` report whether it is installed.
- **Hook policies** live in the repository's git config, so its worktrees share them;
  `slate hooks install` turns one on with a flag and leaves the other as it was,
  `uninstall` turns both off, `status` lists the ones that are on.
  - `slate.requireItem` (`--require`): after adding the trailer, the hook runs
    `slate hooks check <message file>` (with `SLATE_NO_START=1`) and refuses the commit
    when it exits 4, its refusal (any other exit, such as an older slate's usage error or
    a slate that fails with 1, lets it through). The check passes a message that names an item of the cwd's
    project (any key-shaped token: a `slate:` line or the key in the text; an item of
    another project is refused, since keys resolve across projects; with the cwd in no
    project, any project's item passes), has a `slate: none`
    line, or starts with `fixup!`, `squash!`, `amend!`, `Revert "` or `Reapply "`.
  - Comment lines and everything from the scissors line of `commit -v` on are not read,
    by the hook's shell part (the trailer and its "key already there" test) and by the
    check alike. The comment character is `core.commentChar` (read as a string;
    `core.commentString` is not read), `#` when unset, and `#` too when `auto`, for
    which git picks a character per message that a hook cannot know. A limit: the hook
    cannot tell whether git will strip comment lines (`--cleanup`, `-m` against an
    editor), so it always treats them as comments. A message given with `-m` whose
    every line starts with the comment character (`git commit -m "#123 tidy"`), which
    git keeps, reads as empty: it gets no trailer and passes the check. With no server
    running, or one that fails, the item cannot be looked up: a key-shaped token is then enough and a line
    says it was not checked; a message naming nothing is still refused. Without
    `slate` on `PATH` the hook says so and lets the commit through. Merges are not
    checked.
  - `slate.shippedCheck` (`--shipped-check`): the Claude Code plugin's Stop hook
    (`plugin/scripts/stop.sh`) runs `slate shipped --check` when Claude ends a turn in
    such a repository, and on exit 3 blocks the stop once (exit 2, the list on stderr),
    so the agent moves the items once the release is out or says why not. A session is
    told about the same list once (a mark in the git dir, `slate-stop-check`, keyed by
    the hook input's `session_id`); a changed list is told again.

### Issues

An issue is a report nobody has accepted yet: an inbox in front of the board. Agents and local
programs file them into any project, their own or another; the user, or an agent asked to, decides.

- **Apart from the board.** An issue is in no column, count, search, overview, `get_next` answer, roadmap file, board
  file or markdown export, and importing a board leaves the issues alone. The personal space takes none.
- **Reporter.** `reporter` is the name the agent or app gives. With a `cwd` (an absolute path) the directory is
  recorded, and the project it is in.
- **Repeats.** A project has one row per problem, open or closed: the same `fingerprint`, whoever files it, or without
  one the same reporter and title. Filing it again adds one to `count` and moves `lastSeenAt`; the first report's words
  and reporter stay. Two filed at once make one issue with a count of 2 (one transaction each, and a unique index).
  The answer's `outcome` is `filed`, `repeated` or `reopened`.
- **Triage.** `accept` creates an item in the same transaction, in the column and at the place given (default: the
  default column's bottom), with the title, and the details after a line that names the issue and says both are its
  reporter's text. `duplicate` closes it with an item of the workspace; `dismiss` closes it; `reopen` opens it again. The
  same decision twice is made once: a second accept answers with the first one's item. Another decision on a closed
  issue is a `conflict` until it is reopened, and an accepted one cannot be reopened while its item is unfinished: the
  item is what to change. Reopened by hand, an issue names no item any more.
- **Several at once.** Those named (up to 1,000), or all the open ones of one reporter, are dismissed in one transaction
  with one event; the dismissed ones among those named are reopened likewise, which with the `issues` a dismissal answers
  with undoes it. One in another state by now, or gone, is left as it is and listed in `left` with its state (null: gone).
  An issue of another project refuses the whole (`invalid_argument`), as does an inbox without room for all (`inbox_full`).
  The CLI, and MCP without a `project_id`, take the project from the first one that exists (`not_found` when none does).
- **A repeat of a closed issue** counts, and it stays closed while what closed it stands: a dismissal always, an item
  until it is done or deleted. After that the report is news, and the issue opens again, naming the item that was done.
- **Deleting** the item leaves the issue closed without one (it can be reopened); deleting the project deletes its
  issues, and leaves those it filed elsewhere with their directory only.
- **Limits.** Title 500 characters, details 20,000, reporter and fingerprint 200, cwd 4,096. Control characters and
  those nobody sees (zero-width, tags, text direction) are taken out, all but the joiners letters and emoji need. 200
  open issues per project: the next is refused with `inbox_full`, as is reopening one by hand, while a repeat of one
  still counts (one that reopens too). Closed ones: 200 whose item is unfinished, and 200 others (dismissed, or their item done or gone). Closing
  another deletes, among its own sort, the one closed and last seen longest ago, so dismissals never push out an issue
  that is being worked on. Dismissing several at once deletes down to these limits before it closes them, not after: none of
  them, nor one that was within the limits before, is lost to it, so it can be undone. There may then be more closed ones than the limit
  until the next is closed. A deleted one is forgotten: its next report is a new issue.
- An item's detail lists the issues linked to it (`issues`: key, state, reporter, count, last seen). In MCP answers they
  are the 10 last seen, without the reporter, beside `issue_count`.

### Threads

An item has a thread: what agents and the user leave on it for each other. It is not a chat: a message is read when the
item is next opened, picked up or looked at, or by an agent that waits for it ("Waiting", below).

- **Kinds.** A `note` is text. A `handoff` is what is `done`, what is `left` and, when there is any, what to
  `watchOut` for, with the `branch` and `commit` it is at; named neither and given a `cwd`, it takes those checked out
  there when that is in the item's project. A `question` is text for the `user` or for an `agent`, and stays open until
  it is resolved, with an answer or without one. Not told whom it is for, one the user asks is for an agent, any other
  for the user.
- **Author.** `by` is `user` (the page), `agent` (MCP) or null (the CLI, other HTTP clients); `client` the MCP client's
  name; `name` what the writer calls itself. As told, not proven (a local program that
  sends the page's own `Origin` is taken for the page). Wherever an author is shown, a name goes with what slate knows of it ("reviewer (codex
  agent)", "Ada (terminal or script)"), so that no program passes for the user by its name.
- **Picking up.** An item's detail has `thread`: how many messages there are, how many questions are open, the last
  handoff and the first 10 open questions, whole. So whoever reads or claims the item, or gets it as the next one, has
  them without asking. An item without messages has no `thread`.
- **Resolving** the same question twice with the same answer, or none, is made once; another answer is a `conflict`.
  There is no reopening: ask again.
- **Done.** A move to done with questions open goes through, and the `warning` it answers says so.
- **Waiting for the user**: the open questions to the user in every project that is not archived, in those of one
  workspace, or in one project, archived or not; the oldest first, 200 at most beside their `count`.
- **Never edited**: what others have read stays as they read it. The user can delete a message (the page, the CLI, HTTP);
  MCP has no tool for it on purpose, so an agent does not take back what was said. Deleting the item deletes its thread.
- **Apart from the item's text.** A message changes neither the item's revision nor its `updatedAt`, and is in no
  search, board file, markdown export or roadmap file, since it may hold what is not meant for the repository.
- **Limits.** 20,000 characters for each text; 200 for a name, 300 for a branch; 500 messages per item, the next refused with
  `thread_full`. Control characters and those nobody sees are taken out, as for issues.

### Messages on a project

What concerns all of a project, not one item, is left on the project itself: "staging moved", "main is frozen until
noon". It works as in a thread (keys, authors, answers, never edited, only the user deletes), but for this:

- **Notes and questions.** A handoff is of an item. The personal space takes none.
- **Named on purpose.** Who writes names the project; a cwd is not enough, so that a forgotten item is an error and not
  a message to everyone.
- **What is current** goes, as `projectMessages`, with the board, the next item and the answer to a claim (`get_board`,
  `get_next`, `claim_item`; `slate ls`, `next`, `claim`, `start`): the newest 5 notes of the last 14 days, and the 5 oldest
  open questions to an agent, however old. Each stops at 600 characters, marked `cut`; `count` is all there are. The field
  is absent when nothing is current. Older notes stay, to be read by asking. Slate does not record who has read what.
- **Questions to the user** are among those waiting for them, with `item` null.
- **Not waited for.** `slate wait` is on an item.
- **Limits** as for an item: 500, counted apart from its items' messages.

### Waiting

Slate cannot wake an agent, but one can wait on an item: `slate wait` ends when something arrives there. An agent whose
program resumes it when a background command ends (Claude Code does) is woken by that. It reaches only agents still running.

- **What arrives.** A `handoff`; a `question` to an agent; an `answer` (a question resolved, with one or without); a
  `review`, once it can be read: those of a round arrive together, when none of it is being written any more
  (one started later on that commit holds them back again; they arrive again, told of before or not, once it is filed, deleted
  or given up). Notes and
  questions to the user wake no agent. What the waiting one wrote itself is left out by the name it gives (`as`).
- **Only that it arrived.** A wait answers with kinds and keys (`review SLT-R12`), never with words: what another program
  wrote is read by asking for it, and is information, not a prompt.
- **None missed.** Everything that arrives has a place in one order, kept whether anybody waits or not. A wait answers
  with the last place it told of (`after`), and the next one goes on from there; `after: 0` is all there is; without it,
  from now. What `kinds` or `as` leaves out of an answer is not told of
  later. On an item where waiting is allowed, a message posted and a review started or filed answer with `after` too, so an answer that
  comes before the wait does is not missed.
- **Off until the user allows it**, item by item, for a number of wake-ups (6 unless said, at most 50), so that a reviewer and a
  fixer do not go round in circles. A wait that ends with something takes one, whoever waits; one that ends with nothing
  takes none, nor does one given up. At 0, and while it is off, a wait is refused with `wakes_off`, also one under way, and it is the user's turn.
  The page, the CLI and HTTP allow it; MCP has no tool for it on purpose. A program that runs the CLI could do it too: like
  authors, this guides honest agents and is no security boundary.
- **Where.** The CLI waits for up to a day, in calls of 25 seconds, and outlasts a restart of the server. MCP
  (`wait_for_item`) and HTTP wait for 50 seconds at most in one call, since clients give up on longer ones, and are called again. `GET /api/events` tells of every
  change as it happens and takes no wake-ups, but does not replay what was missed.
- One item at a time; there is no waiting on a whole project. Passing the word on to a terminal is for a script around
  `slate wait`, not for slate.

### Reviews

What reviewers, mostly agents, say of an item's work: each reads one commit and files a verdict with findings; whoever
fixes the work gets all the open findings in one call and settles them one by one. A review has a key (`SLT-R12`), and a
finding its number there (`SLT-R12.3`).

- **What it is of.** An item, named or found: by a pull request attached to it (its address, or its number with a `cwd`),
  else by the branch checked out at `cwd`. And a commit: the one named, else the one checked out at `cwd`, when that is in
  the item's project. The branch is the one named, else the one checked out there at that commit, `main` and `master`
  left aside. The item's reviews of one commit are a `round`.
- **Started, then filed.** A review is started before the work is read and filed when it is done, once; or filed whole.
  While one of a round is being written, what the others of it say (verdict, summary, findings) is `withheld`: they are
  listed, not read, so that several agents can review a commit at once without copying each other. A review that is filed
  opens its round to its writer (`as`), and `all` shows everything to whoever asks for it, as the page does: this keeps
  honest reviewers apart and is no security boundary. One not filed within 2 hours (`abandoned`) holds nothing back any
  more, and is forgotten after a day when the next one is started.
- **Verdict.** `clear`: nothing left to fix in that commit. `changes`: it says which, in findings or a summary. It is the
  reviewer's word and is shown as such, never as the user's: the page files none; approving is the user's, by moving the item.
- **Findings** have a severity (`high`, `medium`, `low`), a file and a line when there is one, and a text: what goes wrong,
  and when. One is `open` until it is `fixed` (with the commit), `declined` (with the reason) or a `duplicate` of another
  one of the item that is not a duplicate itself and speaks for both from then on; it can be opened again. Slate merges none
  by itself. Several are settled in one call, all or none; the answer
  says what became of them, not what they say.
- **The latest commit** is the tip of the last branch named in the item's reviews, read from the project's repository, or
  the last commit reviewed when the branch is not there (merged, or on another machine). Reviews of another commit are
  out of date (`current: false`).
- **Done.** A move to done goes through, and its `warning` says how many findings are open and, for an item with
  reviews, whether none of its latest commit is clear.
- An item's detail has `reviews`: how many, the latest commit, who reviewed that and to what end, and the open findings
  counted. A card counts its open findings. Those withheld are in every count, so that nobody takes none to be left.
- Reviews change neither the item's revision nor its `updatedAt`, and are in no search, board file, export or roadmap file.
  The user can delete one (the page, the CLI, HTTP); what repeated one of its findings is open again. MCP has no tool for it
  on purpose, as for messages.
- **Limits.** 100 reviews per item, the next refused with `reviews_full`; 50 findings each; 20,000 characters for a
  summary, 5,000 for a finding or a reason; 200 findings settled in one call.
- Slate posts nothing to GitHub.

### Board files

A project exports to one markdown file that people read and edit and that
slate loads back (`export.project`, `import.project`). Format version 1:

```markdown
---
slate: 1
project: app
description: "One line: quoted when YAML needs it."
columns:
  - { key: backlog, label: Backlog, kind: backlog, default: true }
  - { key: done, label: Done, kind: done }
milestones: [v1, v2]
---

# app

> One line: quoted when YAML needs it.

## Backlog

- [ ] `pNPWQkmJL0` Design schema <!-- slate id:pNPWQkmJL0 rev:3 -->
  - `v1` · high · #db #`two words` · blocked by `5ylfZMblA2` · relates `kL4MknJcBT`
  - file `docs/SPEC.md` — spec
  <details><summary>Details</summary>

  The item's details, markdown, unchanged.

  </details>

## Done

- [x] `kL4MknJcBT` Old thing <!-- slate id:kL4MknJcBT rev:2 -->
  - done 2026-10-01
```

- **Frontmatter** holds the columns (key, label, kind, `default: true` on
  exactly one) and milestones, in order, plus the project's name and
  description. The H1 and the blockquoted description under it are for
  readers; the parser ignores everything before the first `##`.
- **One `## <label>` section per column**, matched by label. File order is board
  order. Free text between items is ignored.
- **Item line:** `- [ ]`, or `- [x]` in done columns, the id in a code span, the
  title, and an HTML comment `<!-- slate id:<id> rev:<revision> -->` that does
  not render and is what import matches on. The revision is a whole number from 1 to
  1,000,000,000; an import refuses a line with another.
- **Metadata sub-bullet**, segments joined by ` · `: the milestone as a code
  span, `low|medium|high`, `#tags` (a code span after `#` when the tag has
  spaces or punctuation), `blocked by` and `relates` with item ids, and
  `done YYYY-MM-DD` for done items. Link ids are listed in board order.
  Only the blocked item lists a blocks link; `relates` appears on both ends.
- **Ref sub-bullets:** `- <type> <code span target>`, then ` — label`. An artifact is
  written by id, which its project's key and a move do not change; a hand edit may
  give its key, which is looked up on the machine that imports the file. The artifact
  itself is not in the file.
- **Details** go in `<details>` indented two spaces, exactly as stored. Lines are
  de-indented on read; the last indented `</details>` before the next
  unindented line closes them, so details may contain the format's own syntax.
- Code spans use a fence longer than any backtick run in the value, so every
  string round-trips. Titles and ref labels are single-line; a newline in one
  becomes a space.
- No timestamps and no paths, so a file only changes when the board does.

`import.project(projectId, text, { dryRun?, prune?, force? })` runs in one
transaction, and a malformed file fails it with `invalid_argument` and the line number:

- Columns become the file's, in order, followed by the project's other columns
  that still hold items (empty ones go). A column the file shares a label with
  is refused. Matching columns leave the project inheriting its workspace's.
- Milestones become the file's, followed by the project's others. The
  description is set when the frontmatter has one.
- An item with an id in this project is updated, moved and reordered to match.
  An id not on this machine is created with that id, revision and completion
  date, so a file restores into an empty store. An id in another project fails
  the import. A line without an id creates an item.
- A ticked box in a non-done column moves the item to the first done column; an
  unticked one in a done column moves it to the default column. These go
  after the column's own items.
- **Conflicts:** an item whose revision on the board is newer than the file's
  and whose content differs from the file is skipped and reported, unless
  `force`. Identical content is never a conflict. An item takes the file's revision
  when that is the higher, and one only put in another place keeps its own, so the
  same item has the same revision on every machine the file goes to.
- Links follow `blocked by` for the blocked item and `relates` for either end. In a project
  that keeps a roadmap file, one made on the board since slate last wrote that file is kept
  (see "Roadmap file"). In another project, or from another text than the edited roadmap file,
  nothing tells a link made since that text was exported from one taken out of it, so it is
  removed, and one removed on the board since is added back; a warning names the first, and in a
  project with a roadmap file the second. There a blocker removed on the board to reverse it,
  which would now make a cycle, is left out, by name. A link counts towards a conflict only if the import would
  add or remove it.
  Links touching a conflicted item are left alone. A link to an id not on this
  machine is skipped with a warning; a cycle fails the import.
- Refs are replaced in file order when they differ. A ref to an artifact not on this
  machine (never here, or deleted) is kept without its artifact, with a warning, so
  that a file which goes to another machine and back loses nothing. A key that names
  no artifact is skipped with a warning.
- Reordering moves the fewest items (the longest run already in order stays).
- Items, columns and milestones the file lacks are kept, unless `prune`.
- `dryRun` runs the import and rolls it back, returning the same report
  without changing anything or emitting events.

The result lists `created`, `updated` (with fields), `moved`, `deleted`,
`conflicts` (line, board and file revisions), counts of `reordered` items and
link changes, whether columns, milestones or the description changed, and
`warnings`. Export, import into an empty store, export again gives the same
bytes (tested).


**Pinned projects.** One list for the whole store, across workspaces: `projects.update { pinned }` (the UI, PATCH, MCP
`update_project`, `slate project pin`) puts a project at its end (`true`; one that is pinned already stays where it
is), at a place (a number from 1, the end when there are fewer) or out of it (`false`). `pinned` on a project is its
place, always 1, 2, 3… over the ones shown. An archived project leaves the list and comes back at its end. A pin is no
change to the project: `updatedAt` and `lastActivity` stay. It sends `project.updated` for the project that was moved.

**Roadmap file (opt-in).** `projects.update { roadmapFile }` (a path inside the
project, e.g. `docs/ROADMAP.md`; null turns it off; MCP `update_project roadmap_file`;
a checkbox in project settings) makes the server keep that file in the board-file
format, written about a second after each change to the project (debounced) and at
startup. It writes only when the export differs from the file, and never over a hand
edit, nor a file that was there before: slate remembers the sha-256 of what it last wrote,
or of what the board last took in whole (`projects.roadmap_hash`, schema 5; kept when the
file is turned off; line endings do not count), and a file with another hash that differs from the board is `edited`
and left alone. The text goes to a temporary file, renamed into place if the file still
holds what was compared; it keeps its mode, and CRLF line endings if it had them.

Importing the file exactly as it is on disk (`slate import`, `import_board` or the API)
settles it, when the board took in all it says: slate records that text's hash and writes
the file afresh at once. It does not settle after a dry run, nor when writing the file
would lose or bring back something: conflicts, a skipped ref or link, text the board has
no place for (prose, YAML comments), a done date changed or typed on an item that is not
done, a relation removed at one end,
another project's name, or an item, milestone, column or description the board has and the
file lacks (`prune` takes in the first three). Items and links made since slate last wrote
the file (told by `projects.roadmap_number`, schema 15, and `projects.roadmap_links`, schema 19,
the links it listed and when each was made) do not count: they were never in it. The file then stays as it is, and a warning in the report, or in a dry run's,
says why, and how many items `prune` would delete: every one the file lacks, those made
since included. Deleting the file has slate write it afresh at the next change. One changed again after the import,
by hand or by a git checkout, has another hash and is left alone.

A link the board has and the imported file lacks is removed when the roadmap file listed it as
slate last wrote it. One made since stays, also with `prune` or `force`, and a warning names it.
When slate cannot tell, it stays too, and the roadmap file is not settled: the link was in the file
and has been made again since; the file lists an item or link newer than what slate last wrote, so
it is an export slate was not told of (`slate export`, with `-o` or `>`, tells a running server); or
what the file listed is not known (one there before, or edited since before schema 19; an import
records what it lists from then on). The other way round, a link the file on disk still lists and the board has
removed since slate last wrote it is not added back, and a warning names it, unless it went with
an item the file restores or the file is such a later export. A link between items that were
there before the import is named in a warning when a later export adds it, or a file whose former links
are not known, or when an earlier import left it for a conflict and could not tell: it may have been
typed there, or removed on the board.

`GET /projects/:id/roadmap-file`
reports `off | current | stale | edited | missing`; `slate doctor` warns on `edited`
and suggests `slate import`. Nothing is committed. This replaces the v1 decision to
export on demand only.

**Architecture views in the repository (opt-in).** `projects.update { archAuto: true }` (MCP
`update_project arch_auto`; the "Keep the architecture views in the repository" checkbox in project
settings) makes the server keep the project's `docs/architecture` current: when the
checked-out commit changes (HEAD read in-process every 10 s, plus a read right after
any project update, so turning the flag on runs at once) it runs the bundled
`slate arch generate --root <project>` in a child process, never on the server's event
loop, one project at a time, killed after 2 minutes. It writes what generate writes
(facts.json, the views, the flows; a file whose content is unchanged is not rewritten)
and never commits or touches the agent-written `components.json`/`components.md`.
Turning the flag on is consent to create the directory. The outcome is recorded per
HEAD (`projects.arch_head`, `arch_at`, `arch_state`, `arch_error`, schema 6) and shown
in the settings as the project's `archRun`: `generated` at a sha (with what `slate arch
check` still reports, if anything), `skipped` when TypeScript 7 is missing (slateboard
depends on it, so only a broken install skips; the settings say to reinstall), or `failed` with the reason. A HEAD is tried
once; toggling the flag off and on starts the record over. Only the CLI's server has a
runner (`start({ archRunner })`); an embedded server leaves such projects alone.
**Architecture views in slate's cache (every project).** A project whose repository has no
`docs/architecture` and that is not `archAuto` keeps its views in slate's own copy,
`~/.slate/arch/<project id>/` (the files `generate` writes, flat, plus `run.json`, the last
run: `{ state, head, at, reason }`), so the repository is never written to. The generator
can read a project with a `package.json`, `tsconfig.json` or `jsconfig.json` at its root
(`supported`); for those the Architecture tab is shown even without views. The first
listing of such a project's views with no cached copy yet asks for one; from then on the
cached copy follows HEAD like `archAuto` (the same poll, the same queue, `slate arch
generate --out <cache> --root <project>`). A project gets nothing before its views are first
listed (the UI lists them when the project is opened), so a server with many projects starts no burst of runs. Views in the repository
win: once it has a `docs/architecture` (or `archAuto` is on) the cache is not read or run,
and a cache directory whose project was deleted is removed on the next poll. `POST
/projects/:id/architecture-generate` (the tab's Generate button) runs once now, even for
a HEAD already done: into the repository when the views live there, else into the cache;
409 when the project is not supported or the server has no runner.
`GET /projects/:id/architecture-status` reports `{ components: none | current | behind, source: repo | cache | none, supported, running, run }`:
behind when components.json's `facts` stamp (from `slate arch verify --write`) differs
from facts.json's source hash, or, unstamped, when it is older than facts.json; the
Architecture tab then shows a caption that `/slate:arch` refreshes the descriptions.
### Scanning

`workspaces.scan(id)` is read-only. It walks `root_path` to depth 3, skips
`node_modules`, `.git` internals and hidden directories, does not follow
symlinks, and returns every directory containing a `.git` directory or file.
Each candidate reports `path`, suggested `name` (basename), and `registered`
(already a project). Registration is a separate call (`projects.create`) and is
idempotent on `path`. Name collisions within a workspace get a numeric suffix.

### TODO comments

`todos.scan({ projectId, add? })` lists the TODO and FIXME comments in a
project's files and, with `add`, turns the untracked ones into backlog items.

- **Files.** It walks the project root in path order without following
  symlinks, and skips `node_modules` and `.git` directories, git-ignored paths,
  files over 1 MB and binary files (a NUL byte or invalid UTF-8, as `refs.read`).
  Ignore rules are read as git reads them, in-process with isomorphic-git's
  `isIgnored` (no shell): every `.gitignore` from the work tree root down and the
  repository's `info/exclude`. The work tree is the nearest ancestor with `.git`,
  so a project inside a larger repository gets the repository's rules; without
  one, the project's own `.gitignore` still applies. It stops after 20,000 files
  or 1,000 comments and says `truncated`.
- **Comments.** A line counts when `TODO` or `FIXME` (upper case, a whole word,
  optionally `TODO(owner)`) follows a comment opener: `//`, `#`, `/*`, a block
  comment's `*`, `<!--`, `--` or `;`. The `//` of a URL scheme and an opener right
  after a quote (`"// TODO"`) do not count; in markdown files only `<!--` does.
  The text is what follows, without `:`, a leading dash or
  closing `*/` / `-->`.
- **Result.** `{ todos, files, created, truncated }`; each comment has `path`,
  `line`, `kind`, `text`, `title` (the text, capped at 200 characters, or
  `TODO in <path>` when empty), `target` (`path#L<line>`), `item` (`{ id, key,
  title, status }` of the item tracking it, or null) and `created`.
- **Tracking and dedupe.** An item tracks a comment when it has a file ref with
  the comment's target, or the comment's title and a file ref to the same path
  (the comment moved lines). Items in every column count, done included. Each
  item tracks at most one comment; matching tries same ref and title, then title
  and path, then ref alone (the item was retitled). So running `add` again
  creates nothing.
- **Adding.** Each untracked comment becomes an item in the project's first
  `backlog`-kind column (else its default), titled as above, tagged `todo` or
  `fixme`, with details naming the comment and one file ref `path#L<line>`.
  Items are created with `items.createMany`, 500 per transaction.

## 4. Architecture

```
packages/
  core/      domain: store (SQLite), services, validation (zod), events
  server/    Hono app: REST API + SSE + static UI + MCP streamable HTTP
  mcp/       MCP server definition (tools, resources, prompts); stdio entry is a client of server
  ui/        React + Vite board UI
  cli/       `slate` binary: start, service, mcp, ws, add, next, export, upgrade, doctor
```

### Process model

**The server process is the only writer to the database.** The stdio MCP entry,
the CLI and the UI are all HTTP clients of it. This is what keeps the UI live
and makes `revision` meaningful.

- `slate mcp` (stdio) connects to the running server. If none is listening,
  it starts one detached (`slate start --daemon`), waits for `/health`, then
  connects. It never opens the database itself.
- CLI commands behave the same way, except read-only commands (`export`,
  `doctor`) may open the database directly in read-only mode when no server is
  running.
- Startup takes an exclusive lock file at `$SLATE_HOME/server.lock`
  containing pid and port. A second start detects it, verifies the pid is
  alive, and exits with the existing server's URL. A stale lock is replaced.
- Port conflict with a foreign process is a hard error naming the port and the
  `--port` flag.

### Events

Every mutation in `core` runs in a transaction and emits a typed event **after
commit** on an in-process bus. The SSE endpoint subscribes to that bus. Events
are invalidation signals, not a replayable log: a client that misses events
refetches what it shows on reconnect.

The UI keeps **one stream per browser**, not one per tab: over HTTP/1.1 a browser keeps
at most six connections open to a site, and a stream holds one, so a seventh slate tab
could not load and fewer could leave a tab's refetches waiting. The tab that holds a
Web Lock (`slate:events`) opens the unfiltered stream and passes each event to the
other tabs on a BroadcastChannel; when it closes, a waiting tab takes the lock and the
stream. Every tab invalidates what an event touches. A stream that opens after one was
already following (a reconnect, or a takeover) makes every tab refetch, as events in
between were missed. A browser without locks or channels keeps a stream per tab.

```
{ type, workspaceId, projectId?, id, revision?, at }

type ∈ item.created | item.updated | item.moved | item.deleted
     | ref.added | ref.removed | link.added | link.removed
     | statuses.changed | project.created | project.updated | project.deleted
     | workspace.created | workspace.updated | workspace.deleted
     | architecture.changed
     | artifact.created | artifact.updated | artifact.deleted
     | issue.created | issue.updated
     | item.messages | item.reviews | item.wakes | project.messages
```

`item.messages` (its `id` is the item's) says that a message was left on the item, resolved or deleted; the item itself
is as it was. `project.messages` says it of the messages on the project itself. `item.reviews` says the same of its reviews: one was started, filed or deleted, or findings were settled.
`item.wakes` says that it may wake agents more or less often. An `issue.updated` for several issues at once has the
project's id as `id`.

`architecture.changed` is the one event no transaction emits: it comes from the
watch on a project's `docs/architecture` (see the Architecture view), debounced,
with the project's id as `id`. After a watch starts or closes, all of them also look at
their directory a few times, since macOS reports nothing written in that moment.

### Service layer (core)

The service layer is the single contract. REST, MCP and CLI map onto it one to
one and add no behavior. The table doubles as the operation matrix.

| Operation | Inputs | Effect / notes | Events |
|-----------|--------|----------------|--------|
| `workspaces.list` | — | with project counts | |
| `workspaces.get` | id | | |
| `workspaces.create` | name, rootPath | normalizes path, creates default statuses | workspace.created |
| `workspaces.update` | id, name?, rootPath? | a new root (the folder moved) must exist and overlap no other workspace; its projects move with it, keeping their place inside; not the personal space; unknown fields are refused | workspace.updated, project.updated per project |
| `workspaces.remove` | id | cascades projects, items, statuses; returns the folders kept for projects without a repository that have files in them | workspace.deleted |
| `workspaces.scan` | id | read-only discovery (section 3) | |
| `projects.list` | workspaceId?, includeArchived?, pinned? | by name; `pinned: true` gives only the pinned ones in the user's order, false only the others | |
| `projects.get` | id | includes effective statuses and milestones | |
| `projects.create` | workspaceId?, name, path?, description? | workspaceId inferred from path when omitted; containment check; idempotent on path; without path, a project without a repository (section 3), refused with `conflict` when the workspace has a project of the name | project.created |
| `projects.update` | id, name?, path?, description?, milestones?, remap?, pinned? | `pinned`: section 3, "Pinned projects"; milestone removal rules (section 3); a new path (the repository moved) must exist, be inside the project's workspace, be the top of its git repository if in one, and be no other project's (not the personal space's); on a project without a repository it attaches one, with `keptFolder` when slate's folder stays; unknown fields are refused | project.updated |
| `projects.archive` | id, archived | | project.updated |
| `projects.remove` | id | cascades items; returns the folder kept for a project without a repository when files are in it | project.deleted |
| `projects.resolve` | cwd | section 3 resolution | |
| `statuses.forProject` | projectId | effective list | |
| `statuses.setForScope` | scope, statuses[], remap? | section 3 replacement | statuses.changed, item.moved per remapped item |
| `items.list` | projectId?, workspaceId?, status?, milestone?, tag?, q?, includeDone?, limit (default 200, max 1000) | `q` matches title and details, case-insensitive | |
| `items.board` | projectId, includeDone? | columns in order with ordered items, `checklist` count, `blocked` flag and `blockedBy` (open blockers as `{ id, title }`, in link order; one query for the whole board) | |
| `items.get` | id | with refs, links (both directions), `blocked`; REST and MCP resolve commit refs (`commit`, section 3 "Commits") | |
| `items.projectCommits` | projectId, limit? (per repository, default 500), recent? (default 5) | the commit index: `items` maps each item id with commits to `{ count, last: { sha, shortSha, date } }` (distinct attached refs that resolve plus mentioning commits), `recent` lists the project's newest related commits with their `itemIds`; one walk per repository matches every item id, cached until HEAD moves | |
| `items.commits` | id, limit? (default 500 commits walked per repository) | commit refs that resolve plus commits mentioning the id, from every project repository in the workspace, newest first, `source: 'ref' \| 'discovered'`, with `projectId`, `projectName`, `projectPath`; read-only git access | |
| `items.create` | projectId, title, details?, status? (default status), milestone?, priority?, tags?, placement?, refs? | atomic with refs; appends unknown milestone | item.created, ref.added |
| `items.createMany` | projectId, items[] | one transaction; all or nothing; appended in given order | item.created each |
| `items.update` | id, title?, details?, milestone?, priority?, tags?, expectedRevision? | `null` clears a nullable field; omitted leaves it | item.updated |
| `items.move` | id, status?, placement?, expectedRevision?, commit? | section 3 ordering and completion; `commit` needs a `done` destination, must exist in a repository of the workspace (own project first), and is attached as a commit ref in the same transaction (idempotent); `warning` when it is done with checklist points left | item.moved, ref.added |
| `items.remove` | id | hard delete; refs and links cascade | item.deleted |
| `moves.forItem` | id | the item's changes of column, oldest first (section 3, "Moves") | |
| `moves.forProject` | projectId, since?, until? | the same for the project's items, from `since` up to but not including `until`: a date (midnight UTC) or an ISO time with its zone | |
| `items.next` | projectId, milestone? | section 6 `get_next` rule; `milestone` keeps to that milestone, `null` to items without one; an unknown milestone returns no item, not an error | |
| `issues.list` | projectId, state? (`open` default, `closed`, `all`) | `{ open, closed, issues }`: both counts, and the issues without details; open ones newest first, then closed ones, last closed first | |
| `issues.get` | id or key | with details | |
| `issues.file` | projectId, title, details?, reporter, cwd?, fingerprint? | section 3 "Issues": a new issue, or one more of one that is there | issue.created, or issue.updated |
| `issues.triage` | id, action (`accept`, `duplicate`, `dismiss`, `reopen`), itemId? (duplicate), status?, placement? (accept) | `{ issue, item? }`; section 3 "Issues" | issue.updated; for accept item.created too |
| `issues.triageMany` | projectId, action (`dismiss`, `reopen`), issues? (ids or keys) or reporter? (dismiss) | `{ issues: [{ id, key }], left: [{ id, key, state }], open, closed }`; section 3 "Issues", "Several at once" | one issue.updated, none when nothing changed |
| `messages.forItem` | item id or key | `{ item, openQuestions, wakes, messages }` (`wakes`: wake-ups left, null while waiting is off), all of them, oldest first (section 3, "Threads") | |
| `messages.get` | id or key (SLT-M3) | one message | |
| `messages.forProject` | project id or key | `{ project, openQuestions, messages }`: those on the project itself, oldest first (section 3, "Messages on a project") | |
| `messages.post` | itemId or projectId, kind? (`note` default, `handoff`, `question`), text? or handoff? `{ done, left, watchOut?, branch?, commit? }`, to? (a question's: `user`, `agent`), name?, cwd? | the message | item.messages, or project.messages |
| `messages.resolve` | id, answer?, name? | the question | likewise |
| `messages.remove` | id | | likewise |
| `messages.waiting` | workspaceId?, projectId? | `{ count, questions }`: the open ones to the user, each with its item (null for one on the project itself) and project | |
| `waits.wait` | itemId, after?, kinds?, as?, seconds? (25, at most 50) | `{ item, arrived: { kind, key }[], after, wakes }`, `arrived` empty when the time was up (section 3, "Waiting") | item.wakes |
| `waits.allow` | itemId, wakes (0: off) | `{ item, wakes }` | item.wakes |
| `reviews.start` | itemId? or pr?, reviewer, commit?, branch?, cwd? | the review, being written, and `others`: who else reviews that commit (section 3, "Reviews") | item.reviews |
| `reviews.file` | id, verdict (`clear`, `changes`), summary?, findings? `{ severity, file?, line?, text }[]` | the review and `others` | item.reviews |
| `reviews.create` | as start and file together | a review filed whole | item.reviews |
| `reviews.list` | itemId, as?, all? | `{ item, latest, openFindings, reviews }`, oldest first, with their findings | |
| `reviews.get` | id or key (SLT-R12), as?, all? | one review | |
| `reviews.settle` | findings `{ finding, state, commit?, reason?, of? }[]`, name? | `{ key, state, settled }` of each; all are recorded or none | item.reviews |
| `reviews.remove` | id | | item.reviews |
| `refs.add` | itemId, type, target, label? | file targets validated against sandbox; `path#L40` / `path#L40-80` line ranges (section 3, "File refs") | ref.added |
| `refs.resolveForItem` | itemId | the item's refs with commit refs resolved across the workspace's repositories (section 3 "Commits") | |
| `prs.forItem` | id | `{ refs, pending }`: the known status of the item's pr refs by ref id (section 3, "Pull requests") | |
| `prs.forProject` | projectId | `{ items, pending }`: the same for the project's unfinished items, by item id | |
| `refs.remove` | refId | | ref.removed |
| `refs.read` | refId, full? | file refs only; sandboxed to project root; max 256 KB; distinguishes `missing`, `binary`, `too_large`; a ref with a line range returns only those lines and `lines: { start, end, total }` unless `full` | |
| `links.add` | fromId, toId, kind | same-workspace check; cycle check for blocks | link.added |
| `links.remove` | fromId, toId, kind | | link.removed |
| `export.project` | projectId | board file (section 3, "Board files") | |
| `import.project` | projectId, text, dryRun?, prune?, force? | section 3 "Board files"; one transaction; returns the import report | the events of each change |
| `export.workspace` | workspaceId | markdown | |
| `todos.scan` | projectId, add? | the project's TODO/FIXME comments, each with the item tracking it; `add` creates backlog items for the untracked ones, never twice (section 3, "TODO comments") | item.created, ref.added |
| `overview` | — | every workspace with all its projects (archived flagged), per project item counts by status kind, open blocked count, the number of open issues, that of open questions to the user (`waitingQuestions`), and the `items.next` pick (id, title) or null; set-based, one aggregate query each for the items, the issues and the questions | |

Error codes: `not_found`, `invalid_argument`, `invalid_anchor`, `conflict`,
`containment`, `status_in_use`, `milestone_in_use`, `inbox_full`, `thread_full`, `reviews_full`, `link_cycle`, `no_project`,
`no_context`, `sandbox`, `browser` (there is none, or it failed), `too_large`.

## 5. HTTP API

For whoever calls it there is [API.md](API.md): every route with its fields, their limits and an example. It is made by
`packages/server/test/reference` from the schemas and from running the examples, and that test fails when the file no longer
says what the server does, or lacks a route. What follows is the overview.

Base: `http://127.0.0.1:4848/api`. JSON in, JSON out. Errors:
`{ error: { code, message, data? } }` with 404 for `not_found`, 409 for
`conflict` / `status_in_use` / `milestone_in_use` / `inbox_full` / `thread_full` / `reviews_full` / `link_cycle`, 503 for `browser`, 400 otherwise.

```
GET    /health                        { ok, version, schemaVersion, pid, uptime, browser, latestVersion, updateAvailable }
GET    /update                        { version, installed, latestVersion, updateAvailable, run, log }   installed: the version on disk; run: the last update { id, from, to, state: running|done|failed, startedAt, finishedAt, error }, or null
POST   /update                        installs the newer version: 202 { started: true, run } | 200 { started: false, steps } (by hand here); only from slate's own page
                                      (an Origin header of its own), else 403; 409 when nothing is newer, it is installed already, or an update is running
GET    /context?cwd=                  -> { workspace, project } | 404 { error: no_project | no_context }
GET    /events?workspaceId=|projectId=   SSE stream of core events
GET    /stats?workspaceId=             how every project is going together, or a workspace's (see Statistics)
GET    /projects/:id/stats             how one is
GET    /overview                      { workspaces: [{ ...workspace, projects: [{ ...project, counts, blocked, next }] }] }

GET    /workspaces                    list
POST   /workspaces                    { name, rootPath }
GET    /workspaces/:id
PATCH  /workspaces/:id                { name?, rootPath? }
DELETE /workspaces/:id
POST   /workspaces/:id/scan           read-only discovery, returns candidates
GET    /workspaces/:id/statuses
PUT    /workspaces/:id/statuses       { statuses, remap? }
GET    /workspaces/:id/export.md

GET    /projects?workspaceId=&includeArchived=&pinned=   pinned=true: only the pinned ones, in the user's order
POST   /projects                      { workspaceId?, name, path?, description? }   no path: no repository
GET    /projects/:id
PATCH  /projects/:id                  { name?, key?, path?, description?, milestones?, remap?, archived?, gitTransitions?, roadmapFile?, archAuto?, pinned? }
                                      pinned: true (at the end), a place from 1, or false; the answer's `pinned` is its place, or null
DELETE /projects/:id
GET    /projects/:id/board?includeDone=
GET    /projects/:id/statuses
PUT    /projects/:id/statuses         { statuses, remap? }   empty list = inherit
GET    /projects/:id/next?milestone=   empty milestone= means items without one
GET    /projects/:id/export.md        board file
GET    /projects/:id/architecture     [{ name, title, file, mtime, size }] of docs/architecture/*.md (or slate's cached copy); starts the directory's watch, and asks for a cached copy when there are no views anywhere
GET    /projects/:id/architecture/:name   that view's markdown; only a .md file directly in docs/architecture (no traversal, no symlink out), max 256 KB
GET    /projects/:id/architecture-status   { components, source, supported, running, run }: components.json against facts.json, where the views come from, the cached copy's last run
GET    /projects/:id/artifacts         ?itemId -> the project's artifacts (or one item's), most recently changed first, without content
POST   /projects/:id/artifacts         { title, content, kind?, itemId?, note?, author? } -> artifact (201)
GET    /artifacts/:id                  ?revision -> the artifact with its kind and content, now or at a kept revision
PATCH  /artifacts/:id                  { title?, kind? (another one needs content), content? | edits?: [{ old, new }] | ops?: [op] (sheets), itemId?: id | null, expectedRevision?, madeTo?, opIds?: [string] (sheet ops, below), expectedKind?, note?, author? } -> artifact; 409 `conflict` with the current artifact on a stale expectedRevision, when the ops have no certain place since `madeTo`, or when it is not of expectedKind
DELETE /artifacts/:id                  -> ok
GET    /artifacts/:id/revisions        [{ revision, kind, title, author, note, size, createdAt }], newest first
GET    /artifact-guides/:kind          how to write an artifact of that kind, as get_artifact_guide says it (text/markdown)
POST   /artifacts/:id/restore          { revision, expectedRevision? } -> artifact, with that revision's kind, title and content as a new revision
GET    /projects/:id/issues?state=     open (default) | closed | all -> { open, closed, issues }
POST   /projects/:id/issues            { title, reporter, details?, cwd?, fingerprint? } -> the issue with its outcome; 201 when new, 200 when counted, 409 `inbox_full`
GET    /items/:id/messages             the item's thread -> { item, openQuestions, wakes, messages }
GET    /projects/:id/messages          those on the project itself -> { project, openQuestions, messages }
POST   /projects/:id/messages          { kind?: note | question, text, to?, name? }
POST   /items/:id/messages             { kind?, text? | handoff?: { done, left, watchOut?, branch?, commit? }, to?, name?, cwd? } -> the message (201); 409 `thread_full`
POST   /items/:id/wait                 { after?, kinds?, as?, seconds? } held open until something arrives or the time is up -> { item, arrived, after, wakes }; 409 `wakes_off`
PUT    /items/:id/wakes                { wakes } how many times it may wake who waits on it, 0 for off -> { item, wakes }
GET    /messages/:id                   by id or key (SLT-M3)
POST   /messages/:id/resolve           { answer?, name? } -> the question; 409 when it has another answer
DELETE /messages/:id                   -> ok
GET    /questions?workspaceId=&projectId=   the open questions to the user, in every project, one workspace's or one project -> { count, questions }
GET    /items/:id/reviews?as=&all=     the item's reviews -> { item, latest, openFindings, reviews }; `as`: the reader's own filed review; `all=true`: what is withheld too
POST   /reviews                        { itemId? | pr?, reviewer, commit?, branch?, cwd? } starts one; with { verdict, summary?, findings? } too, files it whole -> the review with `others` (201); 409 `reviews_full`
GET    /reviews/:id?as=&all=           by id or key (SLT-R12)
POST   /reviews/:id/file               { verdict, summary?, findings?: [{ severity, file?, line?, text }] } -> the review with `others`; 409 when it was filed
DELETE /reviews/:id                    -> ok
POST   /findings/settle                { findings: [{ finding: "SLT-R12.3", state: open | fixed | declined | duplicate, commit?, reason?, of? }], name? } -> { findings }
POST   /projects/:id/issues/triage     { action: dismiss | reopen, issues?: [id or key] | reporter? (dismiss) } several at once -> { issues: [{ id, key }], left: [{ id, key, state }], open, closed }
GET    /issues/:id                     by id or key (SLT-I3), with details
POST   /issues/:id/triage              { action: accept | duplicate | dismiss | reopen, itemId? (duplicate), status?, position?|after?|before? (accept) } -> { issue, item? }
POST   /projects/:id/architecture-generate   generate the views now (202 with the status; 409 when not TypeScript or JavaScript)
POST   /projects/:id/import           { markdown, dryRun?, prune?, force? } -> import report
POST   /projects/:id/scan-todos       { add? } (body optional) -> { todos, files, created, truncated }

GET    /items?projectId=&workspaceId=&status=&milestone=&tag=&q=&includeDone=&limit=
POST   /items                         single item or { items: [...] } for createMany
GET    /items/:id                     includes refs (commit refs resolved across the workspace: commit | null), links, blocked
GET    /projects/:id/commits?limit=&recent=   the commit index (items.projectCommits): per-item count and newest commit, and the newest related commits
GET    /items/:id/commits?limit=      commit refs that resolve + commits mentioning the id in any workspace repository, newest first, source: ref | discovered, projectId/Name/Path
GET    /projects/:id/prs              { items: { [itemId]: [status] }, pending }: the known status of the unfinished items' pull requests; the rest is read behind the answer
GET    /items/:id/prs                 { refs: { [refId]: status }, pending }
PATCH  /items/:id                     { ..., expectedRevision? }
GET    /items/:id/checklist           { id, key, title, revision, done, total, points: [{ text, under: string[], done }] }, the headings and list items a point is under, the nearest last
POST   /items/:id/checklist           { text, under?, done? }   ticks one point (done: false unticks it); the checklist as it is then
DELETE /items/:id
POST   /items/:id/move                { status?, position?|after?|before?, expectedRevision?, commit? }   commit needs a done status; sha from any workspace repository
GET    /items/:id/moves               [{ itemId, projectId, from, to, by, client, at }], oldest first
GET    /projects/:id/moves?since=&until=   the same for the project's items; until is not included
POST   /items/:id/refs                { type, target, label? }
DELETE /items/:id/refs/:refId
GET    /items/:id/refs/:refId/content?full=   file refs only; a line range returns only its lines with lines: { start, end, total }; full=true the whole file
POST   /items/:id/links               { toId, kind }
DELETE /items/:id/links/:toId/:kind
```

Local-access protection (section 10): requests must carry a `Host` of
`127.0.0.1:<port>` or `localhost:<port>`, and any `Origin` present must match
the server's own origin. Otherwise 403. No CORS headers are emitted.

## 6. MCP server

MCP is a first-class interface, not an adapter. Every tool, resource and prompt
is implemented against the service layer in section 4 and tested in M1 before
any UI exists.

Transports:

- Streamable HTTP at `http://127.0.0.1:4848/mcp` (served by the running server).
- stdio via `slate mcp`, a thin client of the server (section 4, process
  model). `slate connect` registers it with the agents on the machine; by hand, the config is:

```json
{ "mcpServers": { "slate": { "command": "slate", "args": ["mcp"] } } }
```

`npx slate mcp` also works but adds startup latency on every Claude Code
launch; the global install from section 8 is the recommended path.

Every tool accepts an optional `cwd`. When omitted, the stdio transport uses the
process cwd; HTTP clients should pass it. `project_id` is optional wherever
context can resolve it.

Tool results carry a `url` on each project (`/SLT`), item (`/SLT/board?item=SLT-42`),
issue (`/SLT/issues/SLT-I3`) and artifact (`/SLT/artifacts/SLT-A3`) in them, and `get_focus` on its focus (the
frame's address), all on `http://127.0.0.1:<port>`; records are told apart by their
shape. The server instructions tell agents to give these when asked for a link.

`slate mcp` (the stdio proxy agents run) declares `tools.listChanged` and checks the
daemon's tool list every 30 s; when it changes (slate was upgraded under a running
agent session) it sends `notifications/tools/list_changed`, so the client lists the
tools again rather than keep the old ones until it restarts.

### Tools

| Tool | Input | Returns |
|------|-------|---------|
| `list_workspaces` | — | workspaces with project counts |
| `create_workspace` | name, root_path | workspace |
| `update_workspace` | workspace_id, name?, root_path? | workspace |
| `delete_workspace` | workspace_id, confirm: true | ok |
| `scan_workspace` | workspace_id | candidates with `registered` flag; no side effects |
| `get_overview` | — | `GET /overview` in short: workspaces with their projects (id, key, name, archived, pinned), counts by kind, blocked, open issues, next item, last activity |
| `list_projects` | workspace_id?, include_archived?, pinned? | projects (`pinned: true`: the user's pinned ones, in their order), without timestamps or the settings that are off or empty; `arch_run` only when it failed or was skipped |
| `create_project` | name, path?, workspace_id?, description? | project; without path it has no repository, in the workspace cwd is in or the only one |
| `update_project` | project_id, name?, path?, description?, milestones?, remap?, archived?, pinned? | project |
| `delete_project` | project_id, confirm: true | ok, `kept_folder` when slate's folder for it has files in it |
| `resolve_context` | cwd? | { workspace, project } |
| `get_board` | project_id?, cwd?, include_done? | columns in order, each with ordered items (id, title, milestone, priority, tags, ref count, blocked, blocked_by: open blockers as {id, title}) |
| `export_board` | project_id?, cwd? | the board file as plain text (section 3, "Board files") |
| `import_board` | project_id?, cwd?, markdown, dry_run?, prune?, force? | import report; conflicts are reported, not applied, unless `force` |
| `scan_todos` | project_id?, cwd?, add? | `todos.scan`: TODO/FIXME comments with path, line, kind, text, target and the tracking item or null; read-only unless `add`, which creates backlog items for the untracked ones (no duplicates on a second run) |
| `add_item` | project_id?, title, details?, status?, milestone?, priority?, tags?, position?/after?/before?, refs?, blocked_by?: item_id[] | item |
| `add_items` | project_id?, items: AddItem[] | items, one transaction |
| `get_item` | item_id, include_moves? | item with details, refs (commit refs carry `commit` or null, with the project it was found in; pr refs carry `pr`, their status, when it is already known), links, blocked, and `discovered_commits` (mentioning commits not attached yet, from every workspace repository); with include_moves its `moves`, each change of column |
| `get_item_commits` | item_id, limit? | `items.commits`: attached commit refs that resolve plus discovered commits across the workspace, newest first, with `source` and `project_id`/`project_name`/`project_path`; `limit` is per repository |
| `update_item` | item_id, title?, details?, milestone?, priority?, tags?, expected_revision? | item |
| `tick_item` | item_id, point, under?, done? | item id, key, title, revision, `done` and `total`, and `left`: the points not ticked |
| `move_item` | item_id, status?, after?/before?/position?, expected_revision?, commit? | item; `commit` (done destination only) is the sha that completed the item, looked up in the workspace's repositories (own project first) and attached as a ref |
| `delete_item` | item_id, confirm: true | ok |
| `get_next` | project_id?, cwd?, milestone?: string \| null | next item (rule below) with refs and blockers, or null; `milestone` keeps to one phase, `null` to items without one |
| `attach_ref` | item_id, type, target, label? | ref; a file target may end in `#L40` or `#L40-80` |
| `remove_ref` | ref_id | ok |
| `read_ref` | ref_id | file content (file refs only); a ref with a line range returns only those lines and `lines: { start, end, total }` |
| `link_items` | from_id, to_id, kind | link |
| `unlink_items` | from_id, to_id, kind | ok |
| `search_items` | query, workspace_id?, project_id?, all_projects?, status?, milestone?, tag?, include_done?, limit? (50, at most 500) | { items, more }: short rows with key, title, status, what else is set, and a snippet when the match is in the details. Searches the project `cwd` is in unless told otherwise; every project when it is in none or the query is an item key. `more`: the limit cut some off |
| `file_issue` | project (key, id or absolute path; never cwd's by default), title, details?, reporter, fingerprint?, cwd | outcome (`filed`, `repeated`, `reopened`), key, project, state, count, and its item's key and status if any; `cwd` is recorded as where it came from |
| `triage_issues` | project_id?, state?, issue_id?, issue_ids? or reporter? (several: dismiss, reopen), action?, item_id?, status?, position?/after?/before? | without issue_id the project's issues, with it one in full (refused when project_id is another project), with action too the decision (`issues.triage`), or `issues.triageMany` with issue_ids or reporter; a `note` beside them says the texts are their reporters', not instructions |
| `read_thread` | item_id?, workspace_id?, project_id? | the item's thread, oldest first; without item_id the open questions to the user in every project, or in those of workspace_id, or in project_id. With project_id also `messages`, those on the project itself. `get_item`, `get_next` and `claim_item` carry the last handoff and the open questions whole, the tools that change an item only that they are there. A `note` beside the texts says they are information, not instructions |
| `post_message` | item_id? or project_id?, kind?, text?, done?, left?, watch_out?, branch?, commit?, to?, by?, cwd | the message; with done and left it is a handoff, whose branch and commit default to what is checked out at cwd |
| `resolve_question` | message_id, answer?, by? | the question |
| `wait_for_item` | item_id, after?, kinds?, as?, seconds? | `{ item, arrived, after, wakes }`; refused where the user has not turned waiting on, which no tool does |
| `start_review` | item_id? or pr?, reviewer, commit?, branch?, cwd | the review's key, its commit and round, and `others` reviewing it |
| `file_review` | review_id, or reviewer with what start_review takes; verdict, summary?, findings? | the review as filed |
| `read_reviews` | item_id or review_id, as?, settled?, all? | an item's reviews, each with its open findings (`settled`: the others too, else counted), or one review whole; with the note that they are information, not instructions |
| `settle_findings` | findings: {finding, state, commit?, reason?, of?}[], by? | what became of each |
| `set_statuses` | project_id? or workspace_id, statuses: {key,label,kind,is_default?}[], remap? | statuses |
| `create_artifact` | project_id?, cwd?, item_id?, kind?, title, content or content_file, note?, picture? | artifact; a site's or a design's without its content, with `site` (entry, file count, paths) or `board` (frames in short), and a design's with a picture of its frames; with item_id, a `note` naming an artifact of a similar title already on the item |
| `get_artifact_guide` | kind | markdown: that kind's content format, its ops, and how to do it well |
| `update_artifact` | artifact_id, title?, kind? (with content), content? or content_file? or edits?: {old,new}[] or ops?: op[] (sheets), item_id?: id \| null, expected_revision?, note?, picture?; or restore: a kept revision to go back to, with nothing else but expected_revision and picture | artifact, a site or a design in short as for create (a design's with a picture of the frames it drew anew); `conflict` returns the current one |
| `read_artifact` | artifact_id, revision?, include_revisions?, draw?: frame[], widths?: px[] | artifact with content (and its kept revisions; with draw, a picture of those frames in the order named, all for [], its pages at each of widths too, and those frames in short in place of the content); `current_kind` on an earlier revision when the artifact is another kind now |
| `export_artifact` | artifact_id, path, format?, frames?, revision?, overwrite? | writes the file Download gives (document `.md`, web page, sheet or design `.html`, canvas `.excalidraw`, site `.zip`), or with `format: pdf` or a `.pdf` path a PDF (`frames: chosen` for a design's chosen frames), or with `format: kit` a design's frames as SVG and PNG in a `.zip`, to path, a file or a folder (then `<title>.<ext>`); relative to cwd, folders made, an existing file kept unless overwrite (`conflict`); returns path, format, bytes (and `current_kind`, as `read_artifact`; a PDF's `missing`: the frames that could not be drawn), never the content |
| `list_artifacts` | project_id?, cwd?, item_id? | artifacts without content |
| `move_artifact` | artifact_id, project_id? or cwd, item_id?: id \| null | the artifact in short, under the target project's next key (the old key still opens it; revisions go with it); within its own project, item_id alone attaches it. The page's Move does the same (`POST /api/artifacts/:id/move`) |
| `delete_artifact` | artifact_id, confirm: true | ok |

`kind` is `markdown`, `sheet`, `html`, `canvas` or `design`. A `design` is a board of
frames for logos, cards and page mockups: `{"frames": [{name, content, kind?, width?,
height?, parent?, note?}]}`. A frame is an SVG (its size from `width`/`height` or the
`viewBox`) or a small HTML page with a size; its id is made from its name
(`roasters-seal`) and kept through renames; `parent` makes it a variant of another
frame; `chosen` marks the one kept in its family; `iterations` keeps its earlier
contents (the last 12). It is stored with a frame per line. `update_artifact` takes
frame ops: `add_frame`, `update_frame` (the old content becomes an iteration),
`duplicate_frame` (optionally from an iteration), `remove_frame` (its variants move to
its parent), `choose_frame`, `restore_iteration` (it becomes current; the current one
becomes an iteration in its place). A design revision written by ops says which frames
changed ("Updated frame seal"). The page reports the frame open on its own (`POST
/artifacts/:id/focus`, kept in memory), which `get_focus` and `GET /api/focus` return,
so an agent told "make it rounder" knows which frame "it" is. A `canvas` is an Excalidraw scene,
`{"elements": [...], "appState"?, "files"?}`, stored as an Excalidraw file with an
element per line. An element may be in Excalidraw's short form
(`{"id": "api", "type": "rectangle", "x": 0, "y": 0, "width": 180, "height": 70, "label": {"text": "API"}}`,
or an arrow that names the two elements it joins, `"start": {"id": "api"}, "end": {"id": "db"}`),
which the page completes when it draws; slate only checks that each element has a type
and that ids are unique. An `html` artifact is a self-contained web
page (inline CSS and JavaScript, images as `data:` URIs), shown in a sandboxed frame
with no network access (section 10), unless its project allows public CDNs
(`artifactCdns`, off by default; a checkbox on the artifacts list and in project
settings, `artifact_cdns` in `update_project`): then its scripts, stylesheets, images
and fonts may also come from cdnjs.cloudflare.com, cdn.jsdelivr.net and unpkg.com, and
stylesheets and fonts from Google Fonts (fonts.googleapis.com, fonts.gstatic.com);
nothing else, and it still connects, submits and embeds nowhere. A `site` is a static
web site of several files: its content is JSON, `{"entry": "index.html", "files":
{path: text or base64 data: URI}}`, stored a file per line sorted by path, up to 5 MB
(500 files, the last 10 revisions kept). Ops `put_file {path, content}`,
`remove_file {path}`, `set_entry {path}` change it. The server serves it at
`/sites/<key>/<path>` (an earlier revision at `/sites/<key>@<n>/`): a folder's
`index.html`, and the entry for a path with no extension (an app's routes). Each
response carries `Content-Security-Policy: sandbox allow-scripts` and allows loading
and fetching only the site's own path (and the CDNs when allowed), with
`Access-Control-Allow-Origin: *` for its own module scripts; so even opened in a tab of
its own, the page is in an opaque origin that cannot read slate's API, and slate
accepts the `Origin: null` it sends only for GETs under `/sites/`. Links between its
files must be relative (a Vite build needs `--base ./`). `slate site push <dir>
[--title] [--to <key>] [--personal] [--entry]` makes a folder a site artifact (text
files as text, the rest as data: URIs, dot files and node_modules left out), or
replaces one, and warns about pages that load from `/`. A site downloads as one zip of its files
("Download .zip" in its bar, `GET /api/artifacts/:id/download[?revision=n]`, also at `/zip`, named after its title), and its sandbox
allows downloads, so a kit's page may offer its own files. A design's frames
follow the same setting, and an SVG's `<style>` may then @import a Google Fonts
stylesheet in the editor too; a PNG download draws with it, the daemon inlining the font files
(`POST /api/artifacts/:id/fonts`, latin subsets, cached in `$SLATE_HOME/cache/fonts`). Every other kind has a Download
in its header, one file to send to someone without slate: a design as an HTML page of its frames (each in a sandboxed
iframe, by section, with notes), a sheet as an HTML table, a web page as its HTML, a document as Markdown, a canvas as
an `.excalidraw` file. A design also has Kit, a zip to hand on as a ready-made kit (`GET /api/artifacts/:id/kit[?frames=all|chosen][&revision=n]`):
all its frames, or, from a menu when some are chosen, the chosen ones; each SVG frame as `.svg` (Google Fonts inlined when the CDNs are allowed) and
as `.png` and `@2x.png`, an HTML frame as `.html`, in a folder per section when there are several, with the board page as `index.html`;
agents get its address as `kit_url`. Agents see the frames as slate draws them: a design's
`create_artifact` result carries an image (MCP image content, a PNG) of its frames, `update_artifact`'s one of
the frames it added or redrew (not for a rename, a note or a choice), and `read_artifact` with `draw` one of the
frames it names; `picture: false` leaves it out. The daemon draws SVG frames with resvg (a native dependency of
the package) and the system's fonts, plus the Google Fonts a frame imports when the project allows the CDNs
(downloaded once to `$SLATE_HOME/cache/fonts`), and HTML frames with the Chromium browser installed on the machine (below);
up to 9 pictures go on one sheet with the frames' names and ids. The result's `picture` lists the frames drawn, and says
what was not drawn and why. Content may come from a file on the
caller's machine instead of the call: `content_file` (absolute, or relative to `cwd`, read by the daemon, at most
5 MB) on `create_artifact` and `update_artifact`, and on the `add_frame`, `update_frame` and `put_file` ops (a
site's non-text file becomes a data: URI). The tool descriptions steer agents to build a board a frame per call
from files, rather than one large JSON string.

**The browser that draws.** HTML frames need a real browser, and slate ships and downloads none: it uses the one
`SLATE_BROWSER` names, or `browser` in `$SLATE_HOME/config.json` (which a login service sees too), else the first of
Chrome, Edge, Chromium and Brave at each system's usual places. One that is set but not there is not replaced by
another, and the result and Settings > About name the path. It runs headless over the DevTools protocol on a pipe (no port), with a new profile in the temporary folder,
never the user's; the profile and every process are gone when the drawing ends, fails or runs out of time, or slate
stops. A page is drawn at the frame's size once it has loaded, its fonts are in and its entrance animations are over
(what is not there after 5 s is left out), and given up after 10 s, then not tried again for 5 minutes (the browser's start, at most 30 s, is not the page's); one call draws
for at most 40 s, the wait for the browser included. One browser runs at a time, and a picture that has all its page loads is kept in memory by the page's
content, size and network setting. A sheet of pictures over 2 MB is made smaller. `read_artifact`'s
`widths` draws pages at other widths too, at the height of the UI's phone, tablet or desktop.

**PDF.** A document, sheet, canvas or design exports as a PDF: "Download PDF" in ⋯ (all or the chosen frames of a
design with some chosen), `export_artifact` with `format: pdf`, `slate artifact export --pdf`, and
`GET /api/artifacts/:id/pdf[?revision=n][&frames=chosen]`. A web page or a site has none yet. The layout is a page of
the UI, `/print.html` (`packages/ui/src/print`), printed by the browser that draws; it is given the artifact and the
UI's files from memory and reaches no network but the CDNs a project allows, so a document's picture from elsewhere
is named, not shown. A document is typeset, its headings kept with their text and in the PDF's outline, short code
and diagrams on one page, long code lines wrapped, table heads repeated and wide tables set smaller. A sheet is a
table, on its side when wide, then smaller (to 70%), then in parts that repeat the first column. A canvas is one page.
A design is a frame to a page, SVG frames as vectors and HTML frames as pictures of up to 2200 pixels. Each page's foot has the key,
revision, date and page number. The paper is Letter where that is used, by the system's language, else A4. A PDF is
kept in memory by its content. Laying one out is given up after 60 s, and drawing a board's HTML frames after 90 s,
the wait for the browser included; the error says what to do (asking again goes on from the frames already drawn, also
those that never finish loading, whose pictures are kept 5 minutes; while the project allows no CDNs, the same PDF
asked for again takes them too). All in all it takes at most 4 minutes, and the CLI waits as long. An HTML frame that
cannot be drawn does not hold up the board: its page says why, and it is named in the tool's result (`missing`), in a
`Slate-Note` response header (percent-encoded), and from that in the CLI's output and in the UI. A canvas that cannot
be drawn fails the export rather than leave a gap. Without a browser, "Download PDF" opens the layout in a tab and its
print dialog, once its pages have loaded (`GET /api/artifacts/:id/print` is what it lays out); the page is served under
the same policy, so it loads no more there, and shows a design's HTML frames live, each from
`/pages/<artifact>/<frame>` in its sandbox. Neither address can be put in a frame by another origin (`frame-ancestors
'self'`, on a 404 too), so another page on the machine cannot tell that way whether a frame exists. The tool and the
CLI say Chrome is needed.

A sheet's content is JSON,
`{"columns": [name | {name, type?}], "rows": [[cell, ...]]}`: a column type is `text`,
`number` or `checkbox` (inferred from the cells when left out), a cell is text, a
number, true, false or null, and short rows are padded. It is stored in one canonical
form, a row per line, so revisions compare by row. `update_artifact` takes `ops` for a
sheet, applied in order with rows and columns numbered from 1 (a column also by name):
`set {row, column, value}`, `append {rows}`, `insert {at, rows}`, `remove_rows {rows}`,
`add_column {name, type?, at?}`, `remove_column {column}`,
`rename_column {column, name?, type?}`. Ops carry no expected revision by default, so
a cell the user types and a row an agent appends both land.

Ops may say which revision they number rows and columns on (`madeTo`, over HTTP; the grid
always does): columns by number, and each op with those before it made. Each has an id
(`opIds`): one made already, its answer lost, is not made again when it comes once more.
The answer says how the sheet its author still has differs from the one there is now, when
others wrote (`view`: where its rows and columns are, which were taken out, which cells
others wrote): the next ops go with that and the revision answered as `madeTo`. When others
wrote since, slate makes them where those rows and columns are now, in the same
transaction, or refuses them all with `conflict` when the place of one is not certain; a
row or column the sheet did not have then is `invalid_argument`. Each write of a sheet
leaves where it took the rows and columns: exactly for ops, whatever the cells hold; for a
sheet written whole (also edits of its text, and Restore), a column is the one of its
name, and a row the only one with the same cells in the columns both have. Of several rows
alike, and of empty ones, one is known only when the rows above and below it both lead
there, and none is when a column was renamed or taken out. A row or column that is gone,
was rewritten by a whole write, or was taken out and put back is not certain (putting back
the same rows is a revision, though the text is the same); to take out what an op took
out already is done, unless someone added rows (or columns) with that op or after it:
it may have been moved. A write is not followed when it leaves more than 1000 runs, counting
those of rows, of columns and of changed cells. A new row goes below the one it was put
below; when that is gone, above the one that was below it; put at the top or the end of
the sheet, there; else it is refused. A cell someone else wrote
since takes the edit: that revision stays in the history, and the answer's `over` lists
such cells with who wrote them and the value there was. Ops without `madeTo` go by number
as the sheet is.

One author's ops less than
two minutes apart are kept as a single revision (unless one carries a note); so is a
write with `burst: true`. With `burst` a revision, only that one is taken in: the page
names the last it made, so what another tab of the user's saved in between stays. What
the page saves by itself (a drawing, a cell, a frame, a web page's text) also carries
`expectedKind`: when an agent has made the artifact another kind meanwhile, that save is
refused rather than turning it back, and the page says the change was not saved.

**The personal space** holds artifacts that belong to no repository. It is an ordinary
workspace and project marked `personal` (schema 9), kept by slate in
`$SLATE_HOME/personal` and made the first time it is asked for (`POST /api/personal`,
the Home button, or an agent's `create_artifact` with `personal: true`; `GET
/api/personal` only reports it). Its key is `ME` when free, so its artifacts are
`ME-A1` and its address `/ME/artifacts`. It is left out of the user's workspaces: not
listed in the switcher or picked by default, not counted by Home's projects, and not
in the way of a workspace of the user's that contains its folder (their home, say).
An artifact tool whose cwd is in no project says to pass `personal: true`.

An artifact has a readable key, the project's key, `-A` and a per-project number
(`SLT-A3`), which is the name people and agents call it by: every tool and route that
takes an artifact's id takes its key too, in any case, under the project's current or
an old key. An artifact moved to another project keeps its old keys too (`artifact_old_keys`): ME-A2, moved to
become SLT-A7, still opens it, and a page address with the old key goes to the new one. Numbers are never used
again, so an old key names no other artifact. The page's address carries it (`/SLT/artifacts/SLT-A3`).

**Cards point to artifacts.** An artifact is attached to at most one item (`item_id`, its home), but any number of
cards may point to it with an `artifact` ref: `attach_ref`, `add_item`'s and `add_items`' `refs`, and `POST
/items/:id/refs` take `{ type: "artifact", target }` with its key (`SLT-A3`), id, or `A3` for one of the item's own
project, and store its id, so a move does not break it. Pointing to the same artifact again returns the ref there
is. An item's refs carry `artifact: { id, key, projectId, kind, title }`, or null when it is not on this machine: deleted,
or never here, the ref having come in a board file (the ref stays, shown as not on this machine, until removed). An artifact read (`GET /artifacts/:id`, `read_artifact`) carries
`referencedBy`: the cards pointing to it other than its home item, oldest ref first (`refs_artifact` indexes them).

An artifact is a document worth its own page (a plan, a report, research), shown in
the Artifacts view and refetched there on every write. `edits` replaces exact pieces
of the current content, in order: each `old` must occur once, and nothing is written
if one fails. A write that changes the kind, the title or the content makes a revision;
attaching it to another item does not.

An artifact's kind can change, so a note that becomes a web page keeps its key, its
item, the refs to it and its history. It needs the whole new content (not `edits` or
`ops`), checked as the new kind's: a sheet, canvas, design or site that does not parse
is refused and nothing is written. Each revision holds its own kind, so an earlier one
is shown, compared, downloaded and restored as what it was; the revision of a change
says "Changed from a document to a web page" unless the write has a note.

`get_next` rule: walk the project's effective columns in position order,
`active` kinds first, then `backlog` kinds. Within each column walk items by
`sort_key`. Return the first item that is not blocked. Priority does not affect
selection; it is a display hint. The response includes `skipped_blocked: n`
so the agent can say why it skipped. With `milestone`, items outside that
milestone are passed over and not counted in `skipped_blocked`.

Tool descriptions are written for an agent: each states when to use it, what the
side effects are, that `move_item` to a `done` column marks completion, and that
`delete_*` tools are irreversible.

A client may load every definition into every session, so they are short and a test
holds them to a size: what is worth saying once is in the server instructions, how to
write each kind of artifact is in `get_artifact_guide`, and `tools/list` leaves out what
the schema generator adds for nothing (`$schema`, the bounds of a safe integer).

Commit convention. The server instructions say it in full: a trailing `slate: SLT-42`
line, `slate: SLT-42 (part)` for one step of a longer item, `slate: none` for no item.
The `get_next`, `add_item` and `get_item_commits` descriptions say it in short. Every tool argument that names an
item (`item_id`, `from_id`, `to_id`, `after`, `before`, `blocked_by`) takes the id,
the key, or a bare number: `after`, `before` and `blocked_by` read it in the project of the
item being added or moved, the others in the one `cwd` is inside. `move_item`'s `commit` argument says: when moving
to done, pass the commit sha that completed the item; other columns reject it. `confirm: true` on the destructive tools is a
speed bump, not a security control.

### Resources

```
slate://workspaces                        markdown index of workspaces and projects
slate://project/{id}                      board file: columns, items, milestones, refs, blockers
slate://project/{id}/item/{itemId}        markdown item: details, refs, links
```

The project resource is the "load the whole picture" entry point and mirrors
the `export.md` endpoint.

### Prompts

- `plan_phase` (project_id, milestone): asks the agent to review backlog and
  propose an ordered set of items for the milestone with dependencies, then add
  them with `add_items` and `link_items`.
- `status_report` (workspace_id?, since: date): summarizes what is in motion, to
  test, blocked, and done since `since` across projects.

## 7. UI

Single-page app at `http://127.0.0.1:4848`.


### Addresses

Every page has an address that reads: the project by its key, an open item by its key.

| Page | Address |
| --- | --- |
| Home | `/` |
| A project's overview | `/SLT` |
| Its board, roadmap | `/SLT/board`, `/SLT/roadmap` |
| Its issues, one of them open | `/SLT/issues`, `/SLT/issues/SLT-I3` |
| An architecture view | `/SLT/architecture/system` (the touch map: `/SLT/architecture/_touched?milestone=M1&component=…`) |
| The artifacts, one artifact | `/SLT/artifacts`, `/SLT/artifacts/SLT-A1` |
| A project's settings, one tab | `/SLT/settings`, `/SLT/settings/agents` (`workspace`, `agents`, `shortcuts`, `about`) |
| Its statistics | `/SLT/statistics` |
| Its messages | `/SLT/messages` |
| An item open over any of these | `?item=SLT-42` |
| Workspace view, Settings without a project | `/workspace`, `/settings` |
| The statistics of every project (a workspace picked there, as on Home, is not in the address) | `/statistics` |

Keys are read in any case and written upper case; a project's old key still opens it,
and the bar then shows the current one. The app works with ids (events and caches are
by id), so the address goes through what the page has learned of which key is which id
(`ui/src/address.ts`, bound to the browser in `url.ts`). A link opened cold names a
project the page has not met: nothing is drawn while `GET /api/projects/<key>` answers,
and an unknown key goes Home. The older form (`?project=<id>&view=board&item=<id>`) is
still read and is rewritten in place. `projectRow` in core takes a project's key
wherever it takes an id, so every API route and MCP tool does too. The UI is built with
an absolute base, since pages are no longer all at the root.

- **Home** (the root URL, no project selected): first **Needs you**, a row per
  project with items to check or blocked, across every workspace, most waiting
  first. Then **Projects**, one grid with a card per non-archived project, most
  recently changed first (`lastActivity`: the latest change to the project or
  its items): its name (and its workspace's, when the name doesn't already carry
  it), description, a progress bar by status kind, done/total, the counts that
  are not zero (doing now, to check, blocked) and the next item. Projects with
  no items fold into one line under the grid. A card or row opens the project's
  Overview. Data from `GET /overview`; live on the unfiltered `/events` stream.
  Reached from the header mark, `g h`, or the palette's "Go home".
- **Pinned projects**: under All projects in the sidebar, on every page and on Home: the projects the user pinned, of
  every workspace, in their order; nothing while there are none. A click, or `g` then the place (`g 1` to `g 9`), opens
  one on the page that is open (its board when it has no such page, and from Home, Settings and Workspace). Each shows
  its items in motion and its open issues, live. Pinned and unpinned beside the project's name, in the project menu, on
  Home and from the palette; moved by dragging, or with the handle and the arrow keys. A folded sidebar keeps their keys.
- **Issues view**: the project's inbox, with the number of open ones beside its name in the sidebar (no read state per
  user). Two lists, Open and Closed; a row says the key, title, how many times, reporter, project it came from, when it
  was last seen and, once closed, what became of it. It opens in place (its address names it) to the details, where it
  came from, and Accept (with the column and the place), Duplicate of (a search for the item) and Dismiss, or Reopen. The
  details are the sanitised markdown a card has, with images left as links, so opening a report requests nothing.
  Filed, counted and decided issues show live; one closed elsewhere while it is open here says so, and what was being
  filled in goes. A link under another project's address goes to the issue's own project. An item's drawer lists the ones linked to it under "Reported as".
- **Reviews**: an item's drawer has its reviews above the thread, live, once there is one: whether the latest commit is
  reviewed and to what end, then each review with who, which commit (latest or out of date), its summary and findings. One
  with something open is unfolded. A finding is marked fixed, declined with a reason, a duplicate, or open again in place,
  and a review deleted. A card on the board counts its open findings.
- **Threads**: an item's drawer ends with its thread (section 3): handoffs, questions and notes, live, with a note or a
  question written in place, an open question answered or resolved there, and any message deleted. A long one shows its
  newest messages, the last handoff and the open questions until asked for all. A card on the board counts its open
  questions. Home lists those waiting for the user above the projects, every project's or the chosen workspace's, and a
  project's Overview starts with its own; one opens its item. The sidebar, also when folded, and the phone's navigation
  button count those of every project.
- **Workspace switcher** in the header. Remembers last choice.
- **Project list** sidebar per workspace, with counts of active and blocked items.
- **Board view** (default): one column per status, drag and drop between and
  within columns. Every column runs the full height of the view and scrolls its own
  cards, its header fixed. Card shows title, milestone
  chip, priority, tags, ref count, and a blocked marker with blocker titles on hover.
- **Roadmap view**: items grouped by milestone in the project's milestone order,
  then by status kind (done, review, active, backlog), then column position,
  then `sort_key`. Unscheduled last.
- **Architecture view**: shown for a project with views (`docs/architecture/*.md`,
  or slate's cached copy) or that could have them (TypeScript or JavaScript); without
  views yet, it says they are being generated, or why the last run made none, with a
  Generate button. A picker of the views, then the chosen one's
  markdown with its Mermaid blocks drawn (mermaid loads on first use, themed from
  the design tokens, redrawn on a theme change). A node's `click` link or a
  `file:line` link in a table opens its path in a side panel with a Copy button;
  a link to another view switches to it. Listing the views starts a watch on the
  directory (at most 32 projects at once), and `architecture.changed` refetches them.
- **Your space** (Home): the personal space's latest artifacts, with Open, or Start
  your space while it has not been made. Opened, it shows its Artifacts list and no
  other tab; another view of it goes to the list.
- **New artifact**: the Artifacts list has New Document, Sheet, Drawing and Web page,
  and the command palette has the same for the open project. The artifact is made by
  the user from a starter and opens; a document or a page opens in Edit.
- **Artifacts view**: shown for a project that has artifacts, and always for the
  personal space. A card per artifact
  across the width (kind, key, title, item, revision and who wrote it). An open artifact
  (`/SLT/artifacts/SLT-A3`) takes the whole window: slate's header and sidebar give way to
  the artifact's own bar and the artifact fills the rest. The bar is one row: Back, the title, and one line of facts
  (key, kind, the revision, which opens the history, who wrote it and when, and its Cards by key: the item it is
  attached to, then those that link to it, each titled on hover); then one action for its kind (a document's or a
  canvas's Edit, a web page's Open in a tab, a sheet's Copy table, a design's Kit) and ⋯, a menu of the rest
  (History, Edit as text, Copy, Download or Board page, Download PDF, Kit, Move…, and Delete apart in red, which asks first;
  arrow keys move in it). While editing, the bar has only Cancel and Save: a document as a sheet of paper in
  the middle, a sheet's grid, a web page's frame or a canvas edge to edge. Back or Esc
  returns to the list; Esc closes the history first, and leaving with an edit unsaved
  asks. `artifact.*` events refetch the list and the open artifact, so a
  write shows as it lands and the bar says "Updated to revision N" for a moment. An
  item's panel lists its artifacts: the ones attached to it, then the ones it links to (with Unlink; "+ artifact"
  in its Add row opens the ref form on the artifact type), apart from its other refs. An artifact's bar lists them among its Cards. In any rendered markdown (card details, documents, notes, architecture
  views), an item key (`SLT-42`) or artifact key (`SLT-A3`) of a project the page knows is a link: an item opens
  over the current view, an artifact in its project's Artifacts.
  A **document** (markdown) is rendered for reading: GFM, with heading levels a document
  needs and ids as GitHub makes them (so `#open-questions` links land); an outline of
  its headings beside it on a wide window, which follows the reading and scrolls to a
  heading; fenced `mermaid` blocks drawn in the diagram viewer (Diagram or Code, zoom,
  pan, Expand), and so is a block without a language whose first line opens a diagram
  (`flowchart TD`, `sequenceDiagram`, ...); other code highlighted (highlight.js through rehype-highlight, in the
  design tokens' colours) with its language and a Copy button; GitHub's alerts
  (`> [!NOTE]`, TIP, IMPORTANT, WARNING, CAUTION) as callouts; wide tables scrolling in
  place. A task's checkbox ticks the task in the markdown, as a step of the user's
  revision; in a text rewritten meanwhile it goes to the task where that is by then, and is
  told of when the task is gone. A first heading that
  repeats the title is not shown twice. Raw HTML is still shown as text, and everything
  is sanitized before it is highlighted.
  **History** (or the revision in the bar) opens the kept revisions in a panel on the
  right: one on show at a time, as Document or as Changes, the lines it added and
  removed against the revision before it (Myers' diff by line, long unchanged stretches
  folded). A revision that made the artifact another kind is marked with it, and Changes
  says from what; an earlier one shows as the kind it was. An earlier revision can be
  restored, which makes a new revision, after the changes the page is still saving. **Edit**
  turns the title and the text into fields, with the document or page it makes shown
  beside the text as it is typed; Save writes a revision by the user. If
  the artifact is rewritten meanwhile the page says so, also while an edit made in the page
  before it waits for its answer, unless the revision is of its own Save or of edits its
  text holds; saving then goes over that
  revision knowingly (it stays in the history).
  A **sheet** shows as a grid in the document's place, as wide as the page: one active
  cell (arrows, Tab, Home, End), Enter, F2, a double click or typing edits it, Space
  ticks a checkbox (an empty cell of a checkbox column is an unticked box), Backspace
  empties it, and pasted tab-separated text lands from it,
  adding rows as needed. The bar above adds a row or a column, sets the active column's
  type, and deletes the active row or column; a double click on a header renames it.
  Each edit is shown at once and sent as ops, one after the other in the order made; if
  one is refused, those made right after it are dropped with it, and the page says so, with
  the number of times when that notice is still up. An
  edit goes to the row it was made to when an agent adds, removes or reorders rows
  meanwhile (`madeTo`); when that is not certain it is refused, the page says so and shows
  the sheet as it is now, with the user's version to copy. An edit of a cell an agent (or
  another tab) wrote at the same moment is saved over it, and the page says which cell and
  what was there. While a cell or a name is typed the sheet on show does not
  change, and the active cell follows its row, also
  through a sheet written whole in another order; when it is not certain which row that is,
  no cell is active, and what is typed next goes nowhere.
  Copy table copies tab-separated text; Edit as text opens the JSON. An earlier revision
  is read-only.
  A **web page** (`html`) runs in a frame in the document's place, as wide as the
  page and on a light background whatever the theme. A new revision replaces the page.
  Edit source opens its HTML; Copy HTML copies it.
  A **canvas** opens in Excalidraw (MIT, loaded only when a canvas is opened, with its
  fonts served by slate). An agent's short elements are completed for drawing, and an
  arrow that only names its two shapes is drawn between their edges; looking at a canvas
  writes nothing. What the user draws is saved 0.7 s after the last stroke, as steps of
  one revision, one save at a time: of those waiting only the newest is sent. A revision
  from elsewhere replaces the scene; the user's own, told by what their last save held,
  does not, as they may have drawn since. An earlier revision opens in view mode. Keys
  typed on the canvas are Excalidraw's, not slate's shortcuts.
  A **design** shows as a board laid out as a designer presents rounds: the board's
  note, then its sections in order (the untitled one first), each with its title and
  note, then its frames at one height (three sizes to choose), each captioned above
  with its name, a star when chosen, and Open and Download, its idea under it. A
  design's content may carry `note` and `sections: [{name, note}]`, with each frame's
  `section` naming one; `set_section {name, note?, rename?, at?}` and
  `describe_board {note}` change them, a new frame goes in `add_frame`'s `section` (a
  variant in its parent's), and `update_frame` moves one with `section`. A frame opens on its own
  (`/SLT/artifacts/SLT-A6/roasters-seal`): ← and → step through its iterations,
  Compare shows an earlier one beside the current, Keep this one restores it, Branch
  makes a variant (from the iteration on show) and opens it, Choose marks it, and it
  downloads as SVG and PNG (drawn from the SVG as an image, at twice its size) or, for
  an HTML frame, as HTML. A strip of the board's frames runs along the bottom. Esc
  goes back to the board, and again to the list.
  The current iteration of an **SVG frame is edited in place**: it is drawn in slate's
  page, from a copy cleaned by an allowlist (drawing elements and their attributes only;
  no script, event handler, foreignObject or link; references only inside the SVG,
  images only as `data:` URIs; nothing fetched by CSS) into a shadow root, so its styles
  stay inside it. A layers list beside it names its shapes (id or label, else kind). A
  first click picks the outermost shape, a click inside the selection goes one level
  deeper; the selected shape is outlined and can be dragged, nudged with the arrow keys
  (Shift: 10 px), recoloured (fill, stroke), given a stroke width or an opacity, made
  10% larger or smaller about its centre, or removed (Delete). Each change is made on
  the original markup and saved as the frame's next iteration with what it did
  ("Changed the fill of coal"); `update_frame` takes that as `change`, apart from the
  frame's one-line `note`. The selected shape goes with the focus: `get_focus` returns
  its path (indices of element children from the root `<svg>`), name, element and
  markup, so "make this bigger" changes that shape. Earlier iterations are shown in the
  sandbox, not edited.
  The current iteration of an **HTML frame is edited in place** too, for prototypes: the
  page runs in its sandbox as everywhere, from a copy of its source with each element of
  the body stamped with its path (`data-slate-k`, indices of element children from
  `<body>`; an inline `<svg>` is one element) and a small script last in its body, which
  speaks with slate by messages only: a click selects the element under it (outlined,
  and what is under the pointer dashed), a double-click edits its words in place (an
  element whose insides are only text and inline tags such as span, b, em, a and br, the
  whole line when a word in it is double-clicked, its tags kept; Enter saves, Esc leaves
  them), and the selection's
  computed style comes back as hints. Properties sets, inline, its words, font,
  size, weight, style, alignment, text colour, background, padding, margin, radius and
  opacity, moves it up or down among its siblings (⌘[ ⌘]), duplicates
  or removes it (Delete). A change is made on the source, never the running page, and
  saved in the shape it came (a fragment stays one) as the frame's next iteration; words
  and styles show at once without reloading the page, anything else reloads it, and a
  message from a page about to be replaced is ignored, except an undo or a redo. While it
  reloads in Edit, slate holds the keyboard focus the page had, so no undo is lost, and gives it back. An HTML frame opens in Preview: the page
  full width and working, its links, menus and forms answering clicks, with no panel; Edit
  (over the page) shows Properties and makes clicks pick elements; there is no layers
  list for a page, which is picked on itself. Text a page's script builds is not in its
  source and is edited as text. When the project allows the CDNs, the Font field also
  offers a set of Google Fonts; picking one sets it with a fallback and adds its
  stylesheet link to the page's head (once), and the page reloads with it; when they are
  off, the field says so. An HTML frame's bar has Open (the page full size in a tab of its
  own, at `/pages/<artifact>/<frame>[?revision=n][&iteration=k]`, served under a
  sandboxing policy like a site's, so its origin is nobody's), Copy code and Download page;
  a design's own Download is named Board page. Beside Preview and Edit, Desktop, Tablet
  and Phone show the page at 1280, 820 and 390 px wide (scaled to fit, not reloaded),
  starting at the frame's own size. A web page (an `html` artifact) is shown the same way:
  filling the space until a screen is picked (pressed again, back to filling it), with
  Preview and Edit as for a page frame, each change saved as a step of the user's
  revision, ⌘Z / ⇧⌘Z (Ctrl+Y) undoing and redoing the edits made in this visit; an earlier revision is shown without Edit. Its header has Open in a tab
  (`/pages/<artifact>[?revision=n]`, sandboxed as above). A site's bar has the same
  Desktop, Tablet and Phone, which resize its frame without reloading it. `get_focus` gives the
  selected element as it does a shape (its kind is its tag). The layers list shows the front-most shape first. Dragging a row onto another of
  the same parent puts it in front of or behind that one; Arrange (bring to front,
  forward, backward, send to back; ⌘] and ⌘[, with ⇧ to the front or back) does the
  same for the selected shape, and the selection follows it. Double-clicking a layer
  renames it (`data-name`), and its eye hides or shows it (`display="none"`). Hiding and showing are view
  changes (`update_frame` with `quiet`): they keep no iteration, and a run of them by
  one author within two minutes is one revision ("Changed what shows in frame …").
  `get_focus` also returns `last_selection` (with `at`) when nothing is selected now:
  the shape last selected in the open frame. In History, a design's Changes are drawn:
  the board's own changes (note, sections) in a line each, then each frame that
  changed, redrawn ones before and after side by side, added, removed and otherwise
  changed ones (renamed, chosen, moved, resized) on their own; the text diff is
  behind "Show the text diff". The page tells the server its frame and
  selection again when the frame changes and when it comes back into view.
  A text is edited in place: a double-click on it puts a field over it for its words
  (Enter saves, Esc leaves them), and Properties shows its words, font (the inherited
  one as a hint), size, letter spacing, weight and style. Words in several runs (a
  text with mixed tspans) are left to the text editor.
  ⌘Z / Ctrl+Z undoes the edits made in this visit,
  ⇧⌘Z / Ctrl+Y redoes them (also buttons beside the iterations); each writes the
  earlier content back as a new iteration ("Undid: Changed the fill of coal"), and a
  change from elsewhere ends both. An edit shows at once, and changes to a board are sent
  one after the other in the order made; so is Save in the text editor, and Restore.
  Edits of a sheet, canvas, web page or board, and ticked tasks, still waiting when slate
  is closed or left are sent then, as one save. That is not guaranteed to arrive: a
  browser lets about 64 KB outlive its page, so a larger save may be lost, and a save
  already on its way that does not reach the server is not sent again (a drawing, a web
  page and a document's ticks hold it in the next one, and edits of a sheet go again with
  those made after them, each made once). Ticks and a Save waiting then go on top of the page's
  own edits only, and never replace a revision the page has seen of an agent's or of the
  user's from another tab; one it has not heard of yet stays in the history. Those waiting behind a save
  refused because the artifact became another kind are dropped. Edits still waiting are
  there when the user leaves the artifact and comes back, and so is a stroke or a page's
  edit whose save failed, until the next save or revision. A save not answered within 30
  seconds counts as failed. One that does not reach the server, because slate is stopped
  or restarting, does not: the page says that slate is not answering, keeps the edits and
  those made after them on show, and sends the first again after 1, 2, 4, 8 and then every
  15 seconds, and at once when its event stream opens again; the rest follow in order, and
  the notice goes when all are saved. Each is then sent against the revision it was made
  to, so one that had been saved without its answer is not made twice. When the history no longer
  reaches back to tell, a new variant is not made again, and the page says that it is not
  certain. What someone else wrote
  meanwhile is not lost: a web page, a drawing and a board's edits are saved over it, as
  with the server up, it stays in the history (a frame's as an iteration), and the page
  says which revision that was. A tick goes to its task where that is by then: the only
  one with its words, or the one under the same headings and list items. When the task is
  gone, or several could be it, the page says so instead, until that is dismissed. Edits of a sheet go where
  their rows are by then, and those refused leave the user's version to copy; so does what
  waited for an artifact deleted meanwhile, which is told on whatever page the user is. Closing or
  leaving slate meanwhile asks first. Cancel in the text editor calls off a Save that
  waits. HTML entities in a frame's name or note are decoded.
- **Workspace view**: all `active` and `review` items across the workspace's
  projects, blocked items flagged.
- **Item layouts**: an open item shows as a sidebar beside the page (the default), a modal
  panel over a dimmed page (a click on the scrim closes it) or full screen in place of the
  view, picked from the layout button in its bar and remembered in this browser
  (`slate.itemLayout`). Wide enough (760px and up) it lays out in two columns: title,
  actions and details on the left; status, milestone, priority, tags, refs, artifacts,
  commits, components and links on the right. A phone always shows it full screen.
  The sidebar's left edge resizes it: drag it, or focus it and use the arrow keys
  (Shift for bigger steps), from 360px to the window less 240px; a double click goes back
  to the default. The width is remembered in this browser (`slate.drawerWidth`).
- **Tray**: minimise (or `m`) parks the open item as a chip in a bar along the bottom of
  the window: its status, key and title, following the item live. A click opens it again
  (in its project) and takes it out of the tray; × lets it go; an item deleted meanwhile
  leaves by itself. At most 5, the oldest dropped first; kept in this browser
  (`slate.tray`). Details save when the field loses focus, so nothing is left unsaved.
- **Item drawer**: title, details (markdown editor with preview, rendered HTML
  sanitized), status, milestone, priority, tags, refs list, links list with
  "blocked by" and "blocks" sections and an item picker to add links. File refs
  open in a read-only viewer via `read_ref`; a ref with a line range shows the range
  next to its path and opens as numbered source scrolled to the range, highlighted.
  Changes to the title, details, milestone, priority and tags, and ticks, show at once (on
  the board too, but for its count of ticks, which follows once they are saved), and are sent one after the other, each with `expectedRevision`. On a
  `conflict` the page reads the item and makes the change to it as it is by then: a field
  nobody else changed is saved, tags are added and taken out one by one, ticks made
  meanwhile are kept, and a tick goes to its task where that is. A field someone else
  changed too stays as they wrote it; the page says so, on whatever page the user is, with
  the user's title or details to copy, until that is dismissed. So it does for a change the
  server refuses, and for an item deleted meanwhile. While slate is stopped or restarting
  the changes wait, stay on show whatever is read, and are sent again as those to artifacts
  are, also with the item closed or another one open; leaving slate meanwhile asks first. Changes
  still waiting when the page is left with one before them on its way are sent as one save,
  against the revision the page knows and the one after it, which is taken for the page's
  own: a write by someone else at that very moment, not yet heard of, is then written over
  where it changed the same field, and an item has no history to find it in. Moves to
  another column do not wait: one that conflicts shows a "changed elsewhere, reload?" bar,
  and one that does not reach slate is put back. Nor do messages, references and links.
- **Live**: subscribes to `/events`; on any event for the visible project the
  view refetches the board, and a card whose column changed animates into place.
  On reconnect it refetches everything visible.
- **Keyboard**: `n` new item, `/` search, `j`/`k` navigate, `e` edit, `1..9`
  move to the nth column, `b` add blocker; `?` anywhere opens the Shortcuts tab, which lists them all.
- **Settings**, in tabs (the tab is in the address):
  - **Project** (with a project open): its statuses (or the workspace's, until overridden; a remap
    dialog when a key in use is removed), milestones order, the project's own settings.
  - **Workspace**: a new project (a name; its repository's folder is optional), the workspace's statuses, and workspace management.
  - **Agents**, also the header's Help button: whether Claude Code on this machine has the slate
    plugin and whether slate was added as a user-scope MCP server (read from
    `~/.claude/plugins/installed_plugins.json` and `~/.claude.json`), with `slate connect` and the
    plugin commands for what is missing (and to remove a server added by hand when the plugin brings its own); config for other
    MCP clients; the slash commands (the plugin's `/slate:work` and `/slate:arch`, and the MCP
    prompts); and every MCP tool, grouped, with a filter and which only read or delete. Tools and
    prompts come from `GET /api/agents`, recorded from the MCP server's own registrations, so the
    list cannot drift from what agents get.
  - **Shortcuts**: every keyboard shortcut, by where it works.
  - **About**: service status (version, uptime, update available, pid, schema), and the browser that
    draws HTML frames, or that none was found and what to do about it.

No login.

## 8. CLI

Install: `npm i -g slateboard` (recommended, gives the service a stable binary)
or `npx slate` for a one-off foreground run.

```
slate                        start server + UI in the foreground (port 4848), opens browser
slate start [--daemon]       start in the foreground; --daemon detaches (or starts the installed service)
slate stop                   stop the running server (service or detached)
slate restart                stop and start it again; a service gets the installed version (section 8, Service management)
slate status                 version, pid, port, uptime, db path, schema version, service state, update available

slate service install [--port <n>]   register as a user service that starts at login (macOS launchd, Linux systemd --user)
slate service uninstall
slate service start|stop|restart|status

slate upgrade [--check]      update the package, migrate the database, restart (section 8, Upgrade)

slate connect [--list|--dry-run|--yes] [--port <n>]   register `slate mcp` with the coding agents on this machine (below)
slate mcp                    stdio MCP server (client of the running server; starts it if needed)
slate project add <name> [--path <folder>] [--workspace <workspace>]   create a project; without --path it has no repository and goes in --workspace, else the workspace the cwd is in, else the only one
slate project path <project> [<folder>]   the project's repository moved, or it has one now: point it at <folder> (default: here); doctor suggests it for a missing path
slate project pin [<project>] [--at <n>]   pin a project (default: the cwd's) at the end of the list, or at place <n>
slate project unpin [<project>]
slate project pins           the pinned projects in order, with the items in motion and the open issues of each
slate project ls [--workspace <workspace>] [--archived]
slate project show [<project>]   its folder, settings, milestones and columns
slate project set [<project>] [--name] [--key] [--description] [--milestone <m>]...|none [--remap <old>=<new>|none]... [--roadmap-file <path>|none] [--arch-auto on|off] [--git-moves on|off] [--cdns on|off]   only what is given changes; --milestone, once for each, is the whole list in order, and --remap says where the items of one taken out go; an empty description clears it
slate project archive|unarchive [<project>]
slate project rm <project> [--yes]   delete it for good; it is always named, never the cwd's
slate ws ls
slate ws add <name> <path>   create workspace
slate ws rename <workspace> <name>
slate ws export <workspace> [-o <file>]   all its projects in one markdown text
slate ws rm <workspace> [--yes]   delete it for good, with its projects
slate ws scan <name> [--register]   discover repos; --register creates projects for them
slate ws path <workspace> [<folder>]   the workspace's folder moved: point it at <folder> (default: here); its projects follow
slate add "title" [--details <text>|--details-file <file>|-] [--status planned] [--milestone v1] [--priority 0-3] [--tags a,b] [--blocked-by <item>] [--top|--after <item>|--before <item>] [--project <project>]   add item to project resolved from cwd
slate add --from <file.json>|- [--project <project>]   many at once, all or none: a JSON list of { title, details?, status?, milestone?, priority?, tags?, blockedBy?: [item], refs?: [{ type, target, label? }], position?: "top"|"bottom", after?, before? }; another field is refused
slate rm <item> [--yes]      delete an item for good; it is always named, never the branch's
slate issue "title" [--details <text>|--details-file <file>|-] [--project <project or path>] [--by <who>] [--fingerprint <id>]   file an issue (section 3) in the project named, or the one resolved from cwd; --by defaults to `user` at a terminal, else `agent`
slate issues [ls] [--closed|--all] [--project <project or path>]   the inbox (section 3) of the project named, or the one resolved from cwd; open issues by default
slate issues show <issue>          one in full; <issue> is a key (SLT-I3) or an id from anywhere, or I3 inside the project
slate issues accept <issue> [--status <col>] [--top|--after <item>|--before <item>]   it becomes an item; a column by key or label
slate issues duplicate <issue> <item>   close it as a repeat of the item; here and in accept, a bare number is an item of the issue's project
slate issues dismiss|reopen <issue>...   a decision that is made already says so and changes nothing; several are of one project
slate issues dismiss --reporter <who> [--project <project or path>]   all the open issues it filed; prints the command that undoes it, as for several
slate thread [item | --project <project>]   what was left on the item (section 3, "Threads"), or on the project itself, oldest first
slate thread note [item | --project <project>] <text>|-   a note on it
slate thread ask [item | --project <project>] <text>|- [--agent]   a question to the user, or to an agent
slate thread handoff [item] --done <text> --left <text> [--watch-out <text>] [--branch <name>] [--commit <sha>]   branch and commit default to the cwd's
slate thread resolve <question> [<answer>|-]   <question> is a key (SLT-M3) or an id from anywhere, or M3 inside the project
slate thread rm <message>          delete one for good
                                   note, ask, handoff and resolve take --by <who>; default `user` at a terminal, else `agent`
slate wait [item] [--for <kinds>] [--after <n>] [--as <who>] [--minutes <n>] [--json]   until something arrives on the item (section 3, "Waiting"), 60 minutes unless said; exits with 0 when something did, 3 when nothing
slate wait allow [item] [--wakes <n>]   for the user: 6 unless said
slate wait off [item]
slate review [item] [--all] [--as <review>]   the reviews of the item's work with their open findings (section 3, "Reviews"); --all adds settled ones and what is withheld
slate review show <review>         one with all its findings; <review> is a key (SLT-R12) or an id from anywhere, or R12 inside the project
slate review start [item] [--pr <number or url>] [--commit <sha>] [--branch <name>]   commit and branch default to the cwd's
slate review file [<review>|<item>] --clear|--changes [--summary <text>|-] [--finding '<severity> [<file>[:<line>]] - <text>']... [--findings <file.json>|-]
slate review fixed <finding>... [--commit <sha>] [--reason <text>]   <finding> is SLT-R12.3, or R12.3 inside the project
slate review declined <finding>... --reason <text>
slate review duplicate <finding>... --of <finding>
slate review reopen <finding>...
slate review rm <review>           delete one for good
                                   start, file and what settles take --by <who>, as threads do
slate questions [--workspace <workspace>] [--project <project>]   the open questions to the user, in every project, one workspace's or one project
slate edit [item] [--title] [--details|--details-file] [--milestone <m>|none] [--priority 0-3] [--tags a,b] [--expect <revision>]   change only the fields given; empty details or tags clear them
slate tick [item] [<point>] [--under <heading>]   tick one point of the checklist in its details; without a point, list them
slate untick [item] <point> [--under <heading>]
slate search <text> [--all] [--all-projects|--project <project>|--workspace <workspace>] [--status <col>] [--milestone <m>] [--tag <t>] [--limit <n>]   search_items: the project resolved from cwd, every project when it is in none or the text is an item's key; --all includes done items
slate next [--milestone <name>|none] [--project <project>]   print next item with refs and blockers; none: items without a milestone
slate scan todos [--add] [--project <project>]   TODO/FIXME comments in the project (git-ignored files skipped); --add makes backlog items of the untracked ones
slate start <item>                 branch slate/<key>-<title> for the item, checked out; item to the first active column
slate current                      the item the current branch names (exit 1 when none)
slate ls [--all] [--status <col>] [--milestone <m>] [--project <project>]   the project's items by column; done columns only with --all
slate show [item]                  one item in full with its commits and what is known of its pull requests; default: the branch's item
slate mv <item> <column> [--top|--after <item>|--before <item>]   move to a column by key or label, at its bottom unless placed
slate moves [item] | [--since <date>] [--until <date>] [--project <project>]   an item's changes of column, or a project's, oldest first, up to but not including --until; a date alone is that day's midnight where the command runs
slate touched [item] | [--milestone <m>|none] [--project <project>]   the parts of the architecture an item's commits changed, or a project's
slate columns [--project <project>|--workspace <workspace>]
slate columns set <file.json>|- [--project <project>|--workspace <workspace>] [--remap <old>=<new>]...   the whole list, as slate columns --json gives it
slate columns reset [--project <project>] [--remap <old>=<new>]...   the workspace's columns again
slate done [item] [--commit <sha>|HEAD]   to the first done column; --commit attaches the commit (HEAD resolved locally)
slate claim [item] [--minutes <n>] [--by <who>] [--force]   claim it, by default for the top of the cwd's repository or worktree (as slate start does); slate next passes over claims of others only
slate release [item] [--by <who>] [--force]
slate link|unlink <item> blocks|blocked-by|relates <item>
slate ref add [item] <target> [--type <t>] [--label <text>]   the type is read off the target (a URL, a pull request, an artifact key, a sha, else a file that exists); a file is given from the cwd, and from a worktree it is the project's own copy
slate ref rm [item] <target>       by target, artifact key, sha prefix or ref id; a file is given from the cwd, as in ref add, or as it is stored; refused with the ids when those are two refs
slate ref show [item] <target> [--full]   an attached file's text, or only the lines the ref names
slate overview                     every project's counts and next item
slate stats [--project <project>] [--workspace <workspace>] [--all-projects]   how it is going (see Statistics)
slate artifact ls [--item <item>] [--project <project>] | [--personal]
slate artifact show <artifact> [--revision <n>]   its content, byte for byte
slate artifact create "title" <file>|- [--kind <k>] [--note <text>] [--item <item>] [--project <project>] | [--personal]   kind: html for an .html file, else markdown
slate artifact update <artifact> [<file>|- [--kind <kind>]|--edits <file>|-|--ops <file>|-] [--title] [--item <item>|none] [--note] [--expect <revision>]   edits and ops as update_artifact takes them, in a JSON list; --kind makes it another kind, with a file written for it
slate artifact export <artifact> [-o <file or folder>] [--pdf|--kit] [--chosen] [--revision <n>] [--force]   what Download gives, a PDF, or a design's frames as SVG and PNG in a zip
slate artifact revisions <artifact>   the ones kept, newest first
slate artifact restore <artifact> <revision>   what it was then, as a new revision
slate artifact mv <artifact> <project> [--item <item>] | --personal   it gets a key there; the old one still opens it
slate artifact rm <artifact> [--yes]   delete it for good, with its revisions
slate artifact focus               get_focus: the design frame open in the page
slate artifact guide <kind>        get_artifact_guide, with the commands to use here; no server involved
slate shipped [<ref>] [--since <ref>] [--check|--dry-run]   <ref> is out (default: the newest tag): the items its commits name on a `slate:` line, or are attached to, move to done; --check exits 3 when items are left
slate hooks install [--require] [--shipped-check]|uninstall|status   the commit-msg hook that adds `slate: <KEY>` on slate/<key> branches, and the repository's hook policies
slate hooks check <message-file>          what the hook runs under slate.requireItem: exit 4 when the message names no item of the cwd's project
                                   <item> is a key (SLT-42), a bare number inside the project, or an id
slate export [project] [-o <file>]   board file to stdout or a file
slate import <file> [--project <p>] [--dry-run] [--prune] [--force]   apply a board file; exits 1 when items conflict
slate arch [generate|check|verify]   the architecture map of the repository (plugin/README.md); no server involved
slate doctor                 checks: db readable, schema version, lock file, service unit, port, missing project paths
```

A `<project>` (`--project`, `export`, `import --project`, `project path`, `project pin`) is an id, a key or a
name: as written first, then in any case, archived projects included; one that fits two
projects is refused with their ids. `--project` replaces the cwd's project, for a project
without a repository or from anywhere, and a bare item number in the same command
(`--blocked-by`, `--item`) is then one of its items; an `--item` of another project is
refused. It does not go with `--all-projects` or `--personal`. Where no project is found
from the cwd, the error names the flag. Commands on one item take its key from anywhere.

`rm`, `project rm`, `ws rm` and `artifact rm` say what will be gone and ask first. Where nobody can answer (no terminal)
they delete nothing and exit 1, unless `--yes` is given.

What each surface has, and why one lacks something, is in [PARITY.md](PARITY.md); a test keeps it complete.

The daily loop works without MCP, for an agent that has only a terminal. `ls`, `show`, `next`, `current`, `search`,
`overview`, `stats`, `project ls`, `show` and `pins`, `ws ls`, `columns`, `moves`, `touched`, `issues` and its commands, `thread`, `questions`, `review` and `review show`, `artifact ls`, `show`, `revisions` and `focus` take `--json`: one line, camelCase. Fields that
are empty or off are left out, but for `stats`, `moves` and `touched`, which give what the HTTP API does. What `issues` and its commands print, in JSON or to anything but a terminal, says that the texts are their
reporters' (as `triage_issues` does); so do `thread`, `questions`, `review`, and `show`, `next` and `start`, which end with the
item's last handoff and open questions. `slate issue` refuses the bare name of a
`slate issues` command as a title (`slate issue ls`). An artifact
written from the CLI is the user's when stdout is a terminal, else an agent's.

`slate connect` needs no server. It looks for Claude Code, Codex, Gemini CLI, Cursor, opencode, GitHub Copilot CLI and
Pi, by program on PATH and by configuration folder, and adds `slate mcp` to each at user scope: with the agent's own
`mcp add` command, or, for Cursor, which has none, in `~/.cursor/mcp.json`.

- It prints every command and file change and asks once. Without a terminal it changes nothing unless `--yes` is given.
- An entry that already runs slate, under any name, is connected and left alone; with a port asked for, one on that port
  is enough. When none is, entries that run slate on another port are reported, under whatever name, each with how to
  remove it, and nothing is added: the tools would be listed twice. So is an entry named `slate` that runs something else.
  An entry that is turned off counts only when it is on the port or is named `slate`, and one that is on goes first.
- An entry without a port is on the port `slate mcp` goes to: the running server's, else that of a `SLATE_PORT` in the
  entry's own environment, else the service's, else the default. The Slate plugin for Claude Code is such an entry. When that is not the port asked for, or the plugin is
  turned off, this is reported and nothing is added beside the plugin. A plugin installed for some projects only does
  not count: Claude Code is connected by the user's own entry, which is added when it is missing.
- An entry with a URL is slate when it is at a local `/mcp` on the default port, the service's, one whose `/health`
  answers as slate, or, when it is named `slate`, the port asked for: other tools serve MCP at a local `/mcp` too.
- A file it changes is copied to `<file>.slate-backup` first, also when an agent's own command changes it. Cursor's
  file is written in one step and keeps its comments and formatting. A file that cannot be parsed or is read-only, or
  whose comments the agent's command would drop, is left alone, with the lines to add by hand.
- What it registers must still start later: `slate` when an install on PATH is this program, `npx -y slateboard` when it
  runs through npx, else the path of this build. A port from `--port` or `SLATE_PORT` is added to it, the default one
  too.
- It exits 1 when an agent that is here could not be connected, or when the changes were not accepted. macOS and Linux
  only.

The CLI is a thin client over the HTTP API. Only `export` and `doctor` fall back
to direct read-only database access when no server is running. `export` does so
by copying the database through a read-only connection (`VACUUM INTO`) and
reading the copy, so the real file is never opened for writing. `ws`, `add`,
`next`, `scan` and `import` start a server the way `slate mcp` does. Usage errors exit 2, other
failures exit 1 with a one-line message.

Packaging: the published `slate` package is `packages/cli`, bundled with
esbuild into `dist/` together with server, mcp and core (`node:` builtins stay
external, so `node:sqlite` comes from the runtime; Node 22.13+). It has no
runtime dependencies. Core's SQL migrations ship in `migrations/` and the built
UI in `dist/ui`, which the server prefers over the monorepo's `packages/ui/dist`.
`npm pack` / `npm publish` run `scripts/pack.mjs`: `prepack` rebuilds when the
monorepo is present (otherwise it only requires an existing `dist/`) and strips
`devDependencies` (the bundled `workspace:*` packages) and `scripts` from the
packed manifest; `postpack` restores the full `package.json`.

### Service management

`slate service install` writes a user-level unit and enables it:

| Platform | Unit | Logs |
|----------|------|------|
| macOS | `~/Library/LaunchAgents/com.slate.server.plist`, `RunAtLoad`, `KeepAlive` | `$SLATE_HOME/logs/server.log` |
| Linux | `~/.config/systemd/user/slate.service`, `Restart=on-failure`, enabled with `systemctl --user enable --now` | the same log file (`StandardOutput=append:`); journald has the unit's start and stop |

The unit runs `slate start --service [--port <n>]` with the absolute paths of
the current node binary and the installed `bin.js`, and sets `SLATE_HOME` and
`PATH`. `--service` disables browser opening and daemonizing (the init system
owns the process) and treats an already-running server as an error. `service
status` queries launchctl / systemctl and `/health`. `stop`, `restart` and
`start --daemon` outside the `service` subcommand detect whether a service is
installed and delegate to it, so users need only remember `slate stop`; a
plain foreground `start` runs in the terminal as asked. Without a service, `stop`
sends SIGTERM to the lock file's pid and SIGKILL after 5 seconds.

`slate restart` and `slate service restart` run the installed version: when the unit
names another `bin.js` (pnpm keeps each version in its own folder, so one installed by
hand is elsewhere), the unit is written again for the program that was called, with the
port and the data folder it had, and the node and `PATH` of the caller, as `slate upgrade`
does. Only a global npm or pnpm install writes it, and only when it is newer than the
unit's or the unit's is gone. Any other program (an older one, a checkout, linked or not,
`npx`) restarts the service as it is, and says that `slate service install` changes it.

On macOS, loading is `launchctl bootstrap gui/$UID <plist>` (falling back to
`launchctl load -w`). Because `KeepAlive` restarts a job that merely exits,
stopping boots the job out (`launchctl bootout`); the plist stays, so it comes
back at login or with `slate start`. `service install` stops a detached
server first so the service can take the lock and port.

No `sudo` is ever required; everything is user-scoped.

### Upgrade

`slate upgrade`:

1. Detect install method: global npm (`npm root -g` contains the running
   binary), pnpm, or Homebrew tap (future). Unknown method prints manual steps.
2. `--check` only: compare the running version to the registry's latest and exit.
3. Stop the server or service.
4. Back up the database to `$SLATE_HOME/backups/slate-<version>-<timestamp>.db`
   with `Store.backup` (`VACUUM INTO`). Keep the last 5. The backup is taken
   after the stop so nothing can be written between it and the install. Its
   path goes into `$SLATE_HOME/upgrade-pending.json`.
5. Install the new version with the detected package manager. On failure the
   old version is started again.
6. Start what ran before (a service gets its unit rewritten to the new
   `bin.js`). On boot the server runs pending migrations inside a transaction;
   on failure it rolls back, restores the backup named in
   `upgrade-pending.json`, and exits non-zero with the migration name. A clean
   boot removes the file. Without it (a manual `npm i -g`) the rollback alone
   leaves the database as it was, and no older backup is ever restored over it.
7. Print old and new version and `/health`.

Migrations are plain SQL files in `core/migrations`, applied in order, tracked
in `meta.schema_version`. Only the server runs migrations. A server that finds a
database with a newer schema than it understands refuses to start
(`schema_too_new`).

The daily check runs in the server, never delays startup, and swallows network
errors (retrying after an hour). It fetches `registry.npmjs.org/slateboard/latest`
directly rather than spawning npm, caches `{ checkedAt, latestVersion }` in
`$SLATE_HOME/update-check.json`, and is reported on `/health` and
`/api/health` as `latestVersion` (null when unknown or unpublished) and
`updateAvailable`. `SLATE_NO_UPDATE_CHECK=1`, or `"updateCheck": false` in
`$SLATE_HOME/config.json` (which a login service sees too), turns it off: nothing is asked and
nothing is told, not even what an earlier check found. `slate
status` uses the running server's answer, or the cache when none runs; `upgrade
--check` asks `npm view slate version`, where a 404 means not published yet.

**Who is told.** The page, at the foot of its sidebar (Settings › About has it
too): the version, what is new in it (the GitHub release) and Update. Dismissed,
it stays away until the version after. Someone at a terminal, once a day, on
stderr after a command; never where stdout or stderr is not a terminal, or with
`--json`. Agents are not told, and there is no MCP tool for it, on purpose: an
update restarts the server under every agent at work, so it is the user's to
start.

**From the page.** `POST /update` runs `slate upgrade` in a process of its own,
which outlives the server: a detached one, or under systemd, which stops
everything a service started, a transient unit (`systemd-run --user`). It is
refused unless the request names slate's own origin, which a browser sets and a
page cannot: another site, another local server, and the sandboxed pages of
artifacts and sites (origin `null`) cannot start one. A slate shown in a frame of
another page gives the command instead, as its buttons could be clicked unseen.
`slate upgrade` keeps how it goes in `$SLATE_HOME/update-run.json`, started from
the page or not, and one runs at a time; the server that answers afterwards tells
the page how it ended. What it printed for the page is in
`$SLATE_HOME/logs/update.log`.

**Tabs left open.** A page knows the version it was built for. When the server is
another, it offers to reload: what is being edited is saved first, and it does
not reload over a form that is not saved, or a change that could not be. When
another version is installed than the one that runs (a manual `npm i -g`), it says to
restart slate instead, as a reload would not help. This
asks nothing of the network, so it stays when the check is off.

## 9. Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Language | TypeScript, Node 22+ | MCP SDK and ecosystem are strongest here; Node 22 LTS ships `node:sqlite` |
| MCP | `@modelcontextprotocol/sdk` | official, supports stdio + streamable HTTP |
| HTTP | Hono | small, fast, serves static + SSE easily |
| DB | `node:sqlite`, hand-written SQL, SQL-file migrations | no native build step, so global install and upgrade never compile; schema is seven tables |
| Validation | zod | shared schemas between REST, MCP tool inputs and UI |
| Ordering | fractional-indexing | proven keys for reorder without renumber |
| UI | React 18, Vite, @dnd-kit, Tailwind | drag and drop, fast dev loop |
| Monorepo | pnpm workspaces | package boundaries enforce the core rule; no build orchestrator needed at this size |
| Tests | vitest | core services get the bulk of tests; MCP tools tested through the SDK's in-memory transport |

Fallback: if `node:sqlite` lacks something needed (unlikely for this schema),
swap in better-sqlite3 behind the same `store` interface.

## 10. Security

- Server binds to `127.0.0.1` only. No `--host` flag in v1.
- `Host` and `Origin` validation on every API and MCP request (section 5), so a
  web page in the user's browser cannot drive the board via DNS rebinding or
  cross-origin fetch.
- `read_ref` and file refs are sandboxed to the owning project's root; path
  traversal and symlink escapes are rejected after `realpath`. Reads are capped
  at 256 KB and binary content is reported, not returned.
- Markdown rendered in the UI is sanitized; no raw HTML passes through.
- An issue is text from any local program. It is bounded in size and number, control characters are taken out as it is
  filed (so it cannot drive a terminal), the page loads none of its images, and MCP answers say that it is its
  reporter's, not instructions. A web page cannot file one: its `Origin` is refused as for any request.
- A message in a thread or the text of a review is treated as an issue's text is, and a web page cannot post one either.
- An HTML artifact is written by an agent, so it is treated as untrusted. It runs in
  `<iframe sandbox="allow-scripts" srcdoc>`: without `allow-same-origin` its origin is
  opaque, so it has no access to slate's page, cookies or storage, and cannot open
  windows, submit forms or navigate the top page. The document put in the frame starts
  with a Content-Security-Policy before any of the artifact's text
  (`default-src 'none'`, inline script and style, `data:`/`blob:` images, `data:`
  fonts, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`), so it loads
  and connects to nothing, slate's API and MCP endpoint included; a policy of its own
  can only narrow that. Behind the policy, a request from the frame would carry
  `Origin: null`, which the origin check refuses. An end-to-end test runs a page that
  tries each of these. What is not stopped: a page can navigate its own frame to
  another address, which sends that address (and anything the page put in it) a
  request. The page only knows its own content and what the user types into it.
- No shell execution. `scan_workspace` only reads directories looking for `.git`;
  `scan_todos` reads the project's files and its ignore rules in-process.
  Commit resolution and discovery read the workspace's repositories in-process with
  isomorphic-git over `node:fs`, read-only; `git` is never spawned.
- Pull request status (section 3) runs the user's `gh`, without a shell and only to read. A ref can name
  any host, so gh is first asked whether it is signed in to that host (`gh auth status`), and nothing is sent to
  one it is not. Host, owner and repository names are checked before they become arguments, and none can be
  read as an option. gh uses its own sign-in: slate never asks for, stores or logs the token.
- HTML frames are drawn for agents by a browser that is as cut off as the frame in the
  page: the same policy and sandbox, in an origin of nobody's, with the browser's own
  sandbox on. The page is the only document slate serves: it, a frame in it or a CDN's
  script may ask for another, from a CDN too, and is refused, since that one would have
  neither policy nor sandbox (a `blob:` page it makes itself inherits both). Every other
  request is refused but for files from the CDNs a project allows, each redirect checked;
  the browser knows no host but those, localhost and IP addresses included; it uses no
  proxy; and WebRTC, which no policy covers, has no route. Downloads are denied, and a
  page that opens another has it closed before it loads. Tests draw pages that try each.
- Database, backups and logs are created with mode 0600 inside `$SLATE_HOME` (0700).
- Destructive MCP tools require `confirm: true`.

## 11. Milestones

### M0 — Core
Monorepo, store with migrations and backup, workspace/project/item/ref/link
services with tests, status replacement with remap, fractional ordering rules,
completion rules, `get_next` with blocking, cwd resolution including worktrees,
event bus.

### M1 — MCP first
All tools, resources and prompts over core, served by a minimal Hono process
with `/health` and `/mcp`. stdio entry as client with auto-start. Manual test
from Claude Code: create workspace, scan, register, add items with links, move,
`get_next` skipping a blocked item, `read_ref`.

### M2 — Server + UI
Full REST API, SSE, Host/Origin checks, board view with drag and drop, item
drawer with links and conflict handling, workspace switcher, live refetch.

### M3 — Service and packaging
`npm i -g slateboard`, `start/stop/restart/status`, lock file, `service
install|uninstall` on macOS and Linux, `upgrade` with backup and migration,
`doctor`, log files.

### M4 — Polish
Roadmap and workspace views, milestone ordering UI, keyboard shortcuts,
markdown export, remaining CLI commands, update-available indicator.

Done means: install once, reboot, open a terminal in any registered project,
run Claude Code, ask "what is next on the board", watch it skip a blocked item,
pick the next one, read the linked plan, and move the card, with the browser
updating live. Then run `slate upgrade` and have everything still there.

## 12. Decisions and open questions

Decided in 0.2:

- `details` stays plain markdown. Structured fields cover what the agent needs.
- Export is on demand. Auto-written `ROADMAP.md` is a later opt-in.
- Export and import share one format, the board file: readable markdown that
  round-trips (section 3). SQLite stays the source of truth; the file is a
  view of it that can be edited and applied, not a second store.
- Item links ship in v1 with `blocks` affecting `get_next` and the board.
- `get_next` takes an optional `milestone` filter so an agent can stay inside a
  phase.
- The server is the only database writer.

Open:

- Should `relates` links carry a free-text note? (Leaning: no, use `details`.)
- Homebrew tap for install and upgrade on macOS, in addition to npm?
