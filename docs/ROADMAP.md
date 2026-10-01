# slate

Path: `/Users/amen/Projects/personal/slate`

Local roadmap board for developers: web UI and MCP server over one core, runs as a user service.

Milestones: M0, M1, M2, M3, M4, v0.1 release, Later, Dev loop, Architecture map

## Backlog (22)

### Readable item keys: project key + sequence number (`SLT-42`)

`nZPAaOiijQ` · backlog · milestone Dev loop · priority high · #core #mcp #ui #cli

Give every item a short key people and agents can say, type and paste.

**Model**
- **Project key:** 2–5 uppercase letters, unique across the store, suggested from the name (`slate` → `SLT`) and editable in settings. Old keys stay as aliases after a rename.
- **Item number:** a per-project counter, assigned in the same transaction that creates the item and never reused. `(project_id, number)` is unique.
- The nanoid stays the primary key. The key is a readable alias for it.
- **Migration:** backfill existing items in creation order and suggest keys for existing projects.

**Lookup**
- Every MCP tool, REST route and CLI command accepts the nanoid, `SLT-42`, or a bare `42` when the cwd resolves to a project.
- Responses include `key`.

**Git**
- Commit discovery matches `SLT-42` as a whole token (not `SLT-420`), case-insensitive, along with the legacy nanoid.
- The trailer convention becomes `slate: SLT-42`. Update the MCP instructions, the README and SPEC §3.

**UI**
- The key in mono on cards (click to copy) and in the drawer header.
- The search and the command palette accept `SLT-42` or `42`.
- Opening `?item=SLT-42` goes straight to the item.
- Export shows keys.

**Out of scope:** numbering shared between colleagues. That needs a shared store, which is the multi-user non-goal.

Blocks: Current item from the branch, and `slate start <key>` (`ryp4sRdsKH`), `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer (`Hmv3_dWb6l`)

### Current item from the branch, and `slate start <key>`

`ryp4sRdsKH` · backlog · milestone Dev loop · priority high · #core #cli #mcp · **blocked**

`slate start <key>` creates a branch `slate/<key>-<slug>` (for example `slate/SLT-42-ship-importer`) and moves the item to the first active column.

The current item is read from the branch name. `resolve_context` and `slate status` return it alongside the project.

**Done when**
- `start` accepts a key, a bare number or a nanoid. It creates and checks out the branch, and fails cleanly when the working tree is dirty or the branch already exists.
- `resolve_context` returns `item` (or null) for the cwd's branch, worktrees included.
- `slate current` prints the key and title.

Blocked by: Readable item keys: project key + sequence number (`SLT-42`) (`nZPAaOiijQ`)

Blocks: `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer (`Hmv3_dWb6l`), Optional git-driven transitions (first commit → active, reaches default branch → review) (`TZCg_LnxrJ`), Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line (`WgjiCoAoc0`), CLI: `ls`, `show`, `mv`, `done [--commit HEAD]`, `current` (`_gC1WcYusc`)

### `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer

`Hmv3_dWb6l` · backlog · milestone Dev loop · priority medium · #cli #git · **blocked**

Install a `prepare-commit-msg` hook in the project's repository. When the branch maps to an item, the hook appends `slate: SLT-42` (the item's key), unless the message already mentions that key or the item's id.

**Done when**
- The hook is idempotent, leaves merge, squash and amend messages alone, and chains an existing hook instead of overwriting it.
- `slate hooks uninstall` removes it.
- `slate doctor` reports whether the hook is installed.

Blocked by: Current item from the branch, and `slate start <key>` (`ryp4sRdsKH`), Readable item keys: project key + sequence number (`SLT-42`) (`nZPAaOiijQ`)

Related: Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line (`WgjiCoAoc0`)

### Optional git-driven transitions (first commit → active, reaches default branch → review)

`TZCg_LnxrJ` · backlog · milestone Dev loop · priority low · #core #git · **blocked**

A per-project setting, off by default.

- The first commit that mentions an item in the backlog moves it to the first active column.
- When that commit is reachable from the default branch, the item moves to the first review column.

This reuses the commit discovery walk and also checks the default branch's ref. Moves are made as the system and emit SSE events as usual.

Blocked by: Current item from the branch, and `slate start <key>` (`ryp4sRdsKH`)

### Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line

`WgjiCoAoc0` · backlog · milestone Dev loop · priority high · #plugin #mcp · **blocked**

Bundle the MCP server with the habits agents need.

- **`/slate:work`** gets the next item (or a given one), starts its branch, reads its spec refs and implements it. It commits with the trailer, then moves the item to review with the sha.
- **SessionStart hook** adds the current item (title, details, spec refs) to the session context.
- **Status line** shows `slate: <id> · <title> · <column>`.

Blocked by: Current item from the branch, and `slate start <key>` (`ryp4sRdsKH`)

Related: `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer (`Hmv3_dWb6l`), Item claims so parallel agents don't pick the same item (`zii73q-HpL`)

### Item claims so parallel agents don't pick the same item

`zii73q-HpL` · backlog · milestone Dev loop · priority medium · #core #mcp #ui

`claim` and `release` on an item, storing a session or worktree id and a TTL.

- `get_next` skips items claimed by someone else.
- `start` claims the item.
- Cards show the claim.
- Expired claims are ignored.

This matters when agents run in several worktrees at once.

Related: Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line (`WgjiCoAoc0`)

### CLI: `ls`, `show`, `mv`, `done [--commit HEAD]`, `current`

`_gC1WcYusc` · backlog · milestone Dev loop · priority medium · #cli · **blocked**

Enough commands to work from the terminal without opening the UI.

With no id, `done` acts on the item for the current branch. `--commit HEAD` resolves to the sha, as `move_item` with `commit` does.

Blocked by: Current item from the branch, and `slate start <key>` (`ryp4sRdsKH`)

### Line ranges on file refs (`path#L40-80`)

`sPILANyPob` · backlog · milestone Dev loop · priority low · #core #ui #mcp

Accept `#L<n>` and `#L<n>-<m>` on file refs.

- `read_ref` returns only that range.
- The UI shows the range and opens the file at that line.

Blocks: Import TODO/FIXME comments as backlog items with file refs (`1FIWsNWKlS`)

### Import TODO/FIXME comments as backlog items with file refs

`1FIWsNWKlS` · backlog · milestone Dev loop · priority low · #cli #core · **blocked**

`slate scan todos [--add]` lists the TODO and FIXME comments in the project, skipping ignored files. With `--add`, it creates backlog items with a file ref and line range for each. Running it again does not create duplicates.

Blocked by: Line ranges on file refs (`path#L40-80`) (`sPILANyPob`)

### Decide: append-only agent progress log per item (touches the 'no comments' non-goal)

`r7fywrCiMu` · backlog · milestone Dev loop · #decision

Handoff between sessions is the most common gap when one task spans several agent sessions.

Options:
- an append-only `log` written by agents
- a convention inside `details`
- leaving it out

Record the decision in SPEC §12.

### Decide: show PR status for `pr` refs (needs the network or `gh`; the spec says no shell)

`QvhHGwo2KV` · backlog · milestone Dev loop · #decision

Showing open, merged and CI state on PR refs would help. It requires either the GitHub API with a token or running `gh`, and §10 rules out running a shell. Decide whether this is worth it and record it in SPEC §12.

### Architecture fact extractor: TS import graph, packages, entry points, with evidence

`Jecv2-22qi` · backlog · milestone Architecture map · priority medium · #arch

A script with no LLM. It writes a JSON graph of:
- modules and imports (TypeScript compiler API or dependency-cruiser)
- workspace packages
- entry points: CLI commands, HTTP routes, MCP tools, SSE events, database tables

Every edge carries file:line evidence. Run it on slate first.

Blocks: System and package views (Mermaid, about 15 nodes each) (`-G_GmrcbL4`), Flow view: `move_item` with commit, from the proxy to the SSE update in the UI (`TBQd1JqJ01`)

### System and package views (Mermaid, about 15 nodes each)

`-G_GmrcbL4` · backlog · milestone Architecture map · priority medium · #arch · **blocked**

Generate `docs/architecture/system.md` and `packages.md` from the fact graph and the agents' grouping.

- Every node links to its files with Mermaid `click` directives.
- No edge appears that isn't in the fact graph.
- Each view stays within its node limit.

Blocked by: Architecture fact extractor: TS import graph, packages, entry points, with evidence (`Jecv2-22qi`)

Blocks: Stale check for architecture views (source globs + generation sha) (`1MwQB_qpL7`), Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents (`KTkyJHumLL`)

### Flow view: `move_item` with commit, from the proxy to the SSE update in the UI

`TBQd1JqJ01` · backlog · milestone Architecture map · priority medium · #arch · **blocked**

A sequence diagram covering: stdio proxy → `/mcp` → tool → `items.move` → sha resolved in git → transaction → SSE → UI.

Use it to check that flow views are accurate before generating more of them.

Blocked by: Architecture fact extractor: TS import graph, packages, entry points, with evidence (`Jecv2-22qi`)

Blocks: Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents (`KTkyJHumLL`)

### Stale check for architecture views (source globs + generation sha)

`1MwQB_qpL7` · backlog · milestone Architecture map · priority medium · #arch #git · **blocked**

Each view records the globs it was built from and the git sha it was built at. Running `git diff <sha>..HEAD` on those globs, plus a structural diff of the fact graph, decides whether to rebuild it.

Changes inside a function don't count. A new package, a new import that crosses a component boundary, or a new route, tool or table does.

Blocked by: System and package views (Mermaid, about 15 nodes each) (`-G_GmrcbL4`)

Blocks: Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents (`KTkyJHumLL`)

### Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents

`KTkyJHumLL` · backlog · milestone Architecture map · priority low · #arch #plugin · **blocked**

- **Orchestrator skill:** runs the extractor and finds stale views.
- **Explorer agents**, one per package, read-only and in parallel. Each returns JSON with components, what they do, and edges with evidence.
- **Synthesizer agent:** composes the views.
- **Verifier agent:** drops any edge the fact graph doesn't support.

Optionally run it when an item moves to done, or as a CI step that reports stale views.

Blocked by: System and package views (Mermaid, about 15 nodes each) (`-G_GmrcbL4`), Flow view: `move_item` with commit, from the proxy to the SSE update in the UI (`TBQd1JqJ01`), Stale check for architecture views (source globs + generation sha) (`1MwQB_qpL7`)

Blocks: Architecture tab in the slate UI (`pM8kIZcDVH`)

### Architecture tab in the slate UI

`pM8kIZcDVH` · backlog · milestone Architecture map · priority low · #ui #arch · **blocked**

Render a project's `docs/architecture/*.md` Mermaid views. Clicking a node opens its files or refs. The tab updates live when the files change.

Blocked by: Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents (`KTkyJHumLL`)

Blocks: Component touch map: which components an item or milestone changes (`U9ilu9UiYm`)

### Component touch map: which components an item or milestone changes

`U9ilu9UiYm` · backlog · milestone Architecture map · #arch #core #ui · **blocked**

Map the files in an item's commits to the components in the architecture model. Show the touched components in the item drawer, and a per-milestone heat map on the Architecture tab.

Blocked by: Architecture tab in the slate UI (`pM8kIZcDVH`)

### Batch blocker titles into the board payload

`Q8KuypMX7x` · backlog · milestone Later · priority low · #core #server #ui

Board summary carries only `blocked: boolean`, so blocked cards fetch item detail for the tooltip. Add blocker ids/titles to items.board so the UI needs no per-card fetch.

### get_next accepts an optional milestone filter

`nz7qx9uhGr` · backlog · milestone Later · priority low · #core #mcp

Open question from SPEC section 12, leaning yes. Lets an agent stay inside a phase.

### Homebrew tap for install and upgrade on macOS

`3PipKtIG-L` · backlog · milestone Later · #release · **blocked**

Open question from SPEC section 12. `upgrade` already has an install-method detector with a Homebrew slot.

Blocked by: Publish roadboard 0.1.0 to npm (`LwuQ3WjIVK`)

### Auto-written ROADMAP.md per project (opt-in)

`IBpNi4TNVU` · backlog · milestone Later · #core

Decided on-demand export only for v1 (SPEC section 12). Revisit: regenerate on change behind a project setting.

## Planned (3)

### Prepare package.json for publishing

`TQvmrINE2W` · planned · milestone v0.1 release · priority high · #cli #release

- replace `workspace:*` devDependencies or publish with `pnpm publish` which rewrites them
- drop or guard the `prepack` script
- add `license` (MIT?) and `repository`
- confirm `files` = dist + migrations and the README is included

Blocks: Publish roadboard 0.1.0 to npm (`LwuQ3WjIVK`)

Refs:
- file: `packages/cli/package.json` [ref `uKlpTTEdM1`]

### Publish roadboard 0.1.0 to npm

`LwuQ3WjIVK` · planned · milestone v0.1 release · priority high · #release · **blocked**

After publishing, `npm i -g roadboard` and `claude mcp add roadboard -- roadboard mcp` work without a local build.

Blocked by: Prepare package.json for publishing (`TQvmrINE2W`)

Blocks: Exercise a real `roadboard upgrade` end to end (`ZIQsrqNL84`), Homebrew tap for install and upgrade on macOS (`3PipKtIG-L`)

### Exercise a real `roadboard upgrade` end to end

`ZIQsrqNL84` · planned · milestone v0.1 release · priority medium · #cli · **blocked**

Needs two published versions. Check: backup written, service restarted, migrations run, version printed, backups rotated to 5.

Blocked by: Publish roadboard 0.1.0 to npm (`LwuQ3WjIVK`)

Related: Verify pnpm global-install detection against pnpm 11's real layout (`WTBzBb1LUC`)

## In motion (0)

## To test (2)

### Verify pnpm global-install detection against pnpm 11's real layout

`WTBzBb1LUC` · to_test · milestone v0.1 release · priority medium · #cli

`upgrade` detects npm vs pnpm globals. Only tested with a simulated layout. Check `pnpm root -g` symlink path on this machine and that the service unit points at it.

Related: Exercise a real `roadboard upgrade` end to end (`ZIQsrqNL84`)

### Run the systemd user-service path on a real Linux machine

`ovqX4uw1SA` · to_test · milestone v0.1 release · priority medium · #cli

Unit generation, `systemctl --user enable --now`, `StandardOutput=append:` to the log file, stop/restart/uninstall. Currently unit-tested only.

## Done (10)

### M0 Core: store, migrations, services, ordering, links, cwd resolution

`sdFtjUc7cW` · done · milestone M0 · #core · completed 2026-10-01T18:10:11.061Z

89 tests. Single-writer server model, status remap, completion rules, fractional ordering, blocks/relates links, get_next skipping blocked items, worktree-aware cwd resolution, sandboxed ref reads.

Refs:
- commit: `774c057` (core services) [ref `Km59iLgUMf`]
- file: `docs/SPEC.md` (spec 0.2) [ref `wVUHoKG6Fv`]

### M1 MCP first: tools, resources, prompts, stdio proxy with auto-start

`jYJsuCXKR0` · done · milestone M1 · #mcp #cli · completed 2026-10-01T18:10:11.065Z

25 tools over core, tested through InMemoryTransport. Stateless streamable HTTP at /mcp. `roadboard mcp` never opens the database; it starts the server if needed.

Refs:
- commit: `6a83135` (mcp) [ref `FCPrkcfMcP`]
- commit: `e037af6` (stdio proxy) [ref `mmtM8BFD4c`]

### M2 Server and UI: REST, SSE, board, drawer, roadmap, settings

`9XXEynG4gA` · done · milestone M2 · #server #ui · completed 2026-10-01T18:10:11.066Z

Built on the published design system (IBM Plex, one teal accent, amber = blocked). Live over SSE with FLIP animation. Verified in headless Chromium in both themes.

Refs:
- file: `docs/design/tokens.json` (design tokens) [ref `PRsAFSPNus`]
- file: `docs/UI.md` (UI brief) [ref `Xc_qYz-9vI`]
- commit: `5df7617` (ui) [ref `zhR0RQd4wH`]

### M3 Service and packaging: lifecycle, launchd/systemd, upgrade, doctor, single bundle

`7B-TcRVoyy` · done · milestone M3 · #cli · completed 2026-10-01T18:10:11.066Z

Real launchd install/restart/stop/uninstall round-trip done on macOS. Tarball install verified. Backup before upgrade, restore on failed migration via marker file.

Refs:
- commit: `6b86088` (cli commands) [ref `FCHQjx7mbS`]
- commit: `59bc88f` (bundle) [ref `PhJOkPebbg`]

### M4 Polish: command palette, animations, workspace/project management, e2e

`fxT9ZNnltX` · done · milestone M4 · #ui · completed 2026-10-01T18:10:11.066Z

Cmd+K palette, drawer exit and same-column FLIP, settings management, service status with update line, 5-test Playwright suite (`pnpm --filter @roadboard/ui e2e`).

Refs:
- file: `packages/ui/e2e/board.spec.ts` (e2e) [ref `qOEp45a2S8`]
- commit: `9bf4282` (palette) [ref `yUO1T8LtOs`]

### Connect hints: CLI startup lines, first-run panel, settings section

`zOAawn4eB8` · done · milestone M4 · #cli #ui · completed 2026-10-01T18:10:11.067Z

Command uses the server's port from /api/health so it is right behind the Vite dev proxy.

Refs:
- commit: `433eb58` (port from /health) [ref `jPnjOx3eFA`]

### Fix drawer horizontal scrollbar from long refs, links and titles

`E7jxB3VWA5` · done · milestone v0.1 release · priority high · #ui #bug · completed 2026-10-01T19:04:03.175Z

Nested grids in the drawer (body, each section, each list) used auto tracks, so a single-line URL ref or a long linked-item title set the track's min-content and widened the panel. Capped every track with `minmax(0, 1fr)` and gave rows `min-width: 0`. e2e test seeds a long URL ref and a blocks link to a long-titled item and asserts the drawer body has no horizontal overflow; it failed by 263px before the fix.

Refs:
- commit: `e83eb16` (fix) [ref `fCT2fd1kfY`]

### Git integration: resolve commit refs, discover commits by item id, record a commit on done

`UGCLcTfJze` · done · milestone v0.1 release · priority high · #core #server #mcp #ui · completed 2026-10-01T19:27:15.490Z

- Read each project's repository directly (pure JS git reader, no shell, per SPEC section 10) to show subject, author and date next to commit refs, and flag shas that no longer exist.
- Scan recent history for commit messages mentioning an item id and list them in a Commits section of the drawer without manual attach.
- Convention: put the item id in commit messages; MCP tool descriptions tell agents to do so.
- `move_item` to a done column accepts a `commit` sha and attaches it as a ref.

Refs:
- commit: `787e4eb8a615b138c2b3e4af3686af9e11d3579d` [ref `3d3AD1fLkK`]

### Fix board cards overflowing their column with long tags and a milestone chip

`wEnOyAtu5b` · done · milestone v0.1 release · priority high · #ui #bug · completed 2026-10-01T19:37:47.055Z

Cards with a milestone chip plus a long tag list render wider than the 272px column and overlap the next one. Likely a missing `min-width: 0` on the card/meta row so the nowrap tags set min-content width. Card must always equal column inner width; tags ellipsize; chip never wraps; count stays pinned right.

Refs:
- commit: `f114a25` (fix) [ref `ITmxSCETj0`]

### Home overview: every workspace with its projects, counts, progress and next item

`Ft6MSqfV4F` · done · milestone v0.1 release · priority high · #ui #server #core #mcp · completed 2026-10-01T19:37:47.491Z

Root route with no project shows Home instead of auto-selecting the last workspace. One section per workspace, one row per project with in-motion / to-test / blocked counts, done/total progress and the next item title. Click a row to open the board. Backed by `services.overview()`, `GET /api/overview` and an MCP `get_overview` tool. Live over /events.

Refs:
- commit: `e7b47ee` (home ui) [ref `zWpz-ZjlVS`]
