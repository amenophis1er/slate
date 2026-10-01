---
slate: 1
project: slate
description: "Local roadmap board for developers: web UI and MCP server over one core, runs as a user service."
columns:
  - { key: backlog, label: Backlog, kind: backlog, default: true }
  - { key: planned, label: Planned, kind: backlog }
  - { key: in_motion, label: In motion, kind: active }
  - { key: to_test, label: To test, kind: review }
  - { key: done, label: Done, kind: done }
milestones: [M0, M1, M2, M3, M4, v0.1 release, Later, Dev loop, Architecture map]
---

# slate

> Local roadmap board for developers: web UI and MCP server over one core, runs as a user service.

## Backlog

- [ ] `nZPAaOiijQ` Readable item keys: project key + sequence number (`SLT-42`) <!-- slate id:nZPAaOiijQ rev:1 -->
  - `Dev loop` · high · #core #mcp #ui #cli · relates `aNjQ8-SCA5`
  <details><summary>Details</summary>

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

  </details>

- [ ] `ryp4sRdsKH` Current item from the branch, and `slate start <key>` <!-- slate id:ryp4sRdsKH rev:3 -->
  - `Dev loop` · high · #core #cli #mcp · blocked by `nZPAaOiijQ`
  <details><summary>Details</summary>

  `slate start <key>` creates a branch `slate/<key>-<slug>` (for example `slate/SLT-42-ship-importer`) and moves the item to the first active column.

  The current item is read from the branch name. `resolve_context` and `slate status` return it alongside the project.

  **Done when**
  - `start` accepts a key, a bare number or a nanoid. It creates and checks out the branch, and fails cleanly when the working tree is dirty or the branch already exists.
  - `resolve_context` returns `item` (or null) for the cwd's branch, worktrees included.
  - `slate current` prints the key and title.

  </details>

- [ ] `Hmv3_dWb6l` `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer <!-- slate id:Hmv3_dWb6l rev:2 -->
  - `Dev loop` · medium · #cli #git · blocked by `nZPAaOiijQ`, `ryp4sRdsKH` · relates `WgjiCoAoc0`
  <details><summary>Details</summary>

  Install a `prepare-commit-msg` hook in the project's repository. When the branch maps to an item, the hook appends `slate: SLT-42` (the item's key), unless the message already mentions that key or the item's id.

  **Done when**
  - The hook is idempotent, leaves merge, squash and amend messages alone, and chains an existing hook instead of overwriting it.
  - `slate hooks uninstall` removes it.
  - `slate doctor` reports whether the hook is installed.

  </details>

- [ ] `TZCg_LnxrJ` Optional git-driven transitions (first commit → active, reaches default branch → review) <!-- slate id:TZCg_LnxrJ rev:1 -->
  - `Dev loop` · low · #core #git · blocked by `ryp4sRdsKH`
  <details><summary>Details</summary>

  A per-project setting, off by default.

  - The first commit that mentions an item in the backlog moves it to the first active column.
  - When that commit is reachable from the default branch, the item moves to the first review column.

  This reuses the commit discovery walk and also checks the default branch's ref. Moves are made as the system and emit SSE events as usual.

  </details>

- [ ] `WgjiCoAoc0` Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line <!-- slate id:WgjiCoAoc0 rev:1 -->
  - `Dev loop` · high · #plugin #mcp · blocked by `ryp4sRdsKH` · relates `Hmv3_dWb6l`, `zii73q-HpL`
  <details><summary>Details</summary>

  Bundle the MCP server with the habits agents need.

  - **`/slate:work`** gets the next item (or a given one), starts its branch, reads its spec refs and implements it. It commits with the trailer, then moves the item to review with the sha.
  - **SessionStart hook** adds the current item (title, details, spec refs) to the session context.
  - **Status line** shows `slate: <id> · <title> · <column>`.

  </details>

- [ ] `zii73q-HpL` Item claims so parallel agents don't pick the same item <!-- slate id:zii73q-HpL rev:1 -->
  - `Dev loop` · medium · #core #mcp #ui · relates `WgjiCoAoc0`
  <details><summary>Details</summary>

  `claim` and `release` on an item, storing a session or worktree id and a TTL.

  - `get_next` skips items claimed by someone else.
  - `start` claims the item.
  - Cards show the claim.
  - Expired claims are ignored.

  This matters when agents run in several worktrees at once.

  </details>

- [ ] `_gC1WcYusc` CLI: `ls`, `show`, `mv`, `done [--commit HEAD]`, `current` <!-- slate id:_gC1WcYusc rev:1 -->
  - `Dev loop` · medium · #cli · blocked by `ryp4sRdsKH`
  <details><summary>Details</summary>

  Enough commands to work from the terminal without opening the UI.

  With no id, `done` acts on the item for the current branch. `--commit HEAD` resolves to the sha, as `move_item` with `commit` does.

  </details>

- [ ] `sPILANyPob` Line ranges on file refs (`path#L40-80`) <!-- slate id:sPILANyPob rev:1 -->
  - `Dev loop` · low · #core #ui #mcp
  <details><summary>Details</summary>

  Accept `#L<n>` and `#L<n>-<m>` on file refs.

  - `read_ref` returns only that range.
  - The UI shows the range and opens the file at that line.

  </details>

- [ ] `1FIWsNWKlS` Import TODO/FIXME comments as backlog items with file refs <!-- slate id:1FIWsNWKlS rev:1 -->
  - `Dev loop` · low · #cli #core · blocked by `sPILANyPob`
  <details><summary>Details</summary>

  `slate scan todos [--add]` lists the TODO and FIXME comments in the project, skipping ignored files. With `--add`, it creates backlog items with a file ref and line range for each. Running it again does not create duplicates.

  </details>

- [ ] `r7fywrCiMu` Decide: append-only agent progress log per item (touches the 'no comments' non-goal) <!-- slate id:r7fywrCiMu rev:1 -->
  - `Dev loop` · #decision
  <details><summary>Details</summary>

  Handoff between sessions is the most common gap when one task spans several agent sessions.

  Options:
  - an append-only `log` written by agents
  - a convention inside `details`
  - leaving it out

  Record the decision in SPEC §12.

  </details>

- [ ] `QvhHGwo2KV` Decide: show PR status for `pr` refs (needs the network or `gh`; the spec says no shell) <!-- slate id:QvhHGwo2KV rev:1 -->
  - `Dev loop` · #decision
  <details><summary>Details</summary>

  Showing open, merged and CI state on PR refs would help. It requires either the GitHub API with a token or running `gh`, and §10 rules out running a shell. Decide whether this is worth it and record it in SPEC §12.

  </details>

- [ ] `Jecv2-22qi` Architecture fact extractor: TS import graph, packages, entry points, with evidence <!-- slate id:Jecv2-22qi rev:1 -->
  - `Architecture map` · medium · #arch
  <details><summary>Details</summary>

  A script with no LLM. It writes a JSON graph of:
  - modules and imports (TypeScript compiler API or dependency-cruiser)
  - workspace packages
  - entry points: CLI commands, HTTP routes, MCP tools, SSE events, database tables

  Every edge carries file:line evidence. Run it on slate first.

  </details>

- [ ] `-G_GmrcbL4` System and package views (Mermaid, about 15 nodes each) <!-- slate id:-G_GmrcbL4 rev:1 -->
  - `Architecture map` · medium · #arch · blocked by `Jecv2-22qi`
  <details><summary>Details</summary>

  Generate `docs/architecture/system.md` and `packages.md` from the fact graph and the agents' grouping.

  - Every node links to its files with Mermaid `click` directives.
  - No edge appears that isn't in the fact graph.
  - Each view stays within its node limit.

  </details>

- [ ] `TBQd1JqJ01` Flow view: `move_item` with commit, from the proxy to the SSE update in the UI <!-- slate id:TBQd1JqJ01 rev:1 -->
  - `Architecture map` · medium · #arch · blocked by `Jecv2-22qi`
  <details><summary>Details</summary>

  A sequence diagram covering: stdio proxy → `/mcp` → tool → `items.move` → sha resolved in git → transaction → SSE → UI.

  Use it to check that flow views are accurate before generating more of them.

  </details>

- [ ] `1MwQB_qpL7` Stale check for architecture views (source globs + generation sha) <!-- slate id:1MwQB_qpL7 rev:1 -->
  - `Architecture map` · medium · #arch #git · blocked by `-G_GmrcbL4`
  <details><summary>Details</summary>

  Each view records the globs it was built from and the git sha it was built at. Running `git diff <sha>..HEAD` on those globs, plus a structural diff of the fact graph, decides whether to rebuild it.

  Changes inside a function don't count. A new package, a new import that crosses a component boundary, or a new route, tool or table does.

  </details>

- [ ] `KTkyJHumLL` Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents <!-- slate id:KTkyJHumLL rev:1 -->
  - `Architecture map` · low · #arch #plugin · blocked by `-G_GmrcbL4`, `TBQd1JqJ01`, `1MwQB_qpL7`
  <details><summary>Details</summary>

  - **Orchestrator skill:** runs the extractor and finds stale views.
  - **Explorer agents**, one per package, read-only and in parallel. Each returns JSON with components, what they do, and edges with evidence.
  - **Synthesizer agent:** composes the views.
  - **Verifier agent:** drops any edge the fact graph doesn't support.

  Optionally run it when an item moves to done, or as a CI step that reports stale views.

  </details>

- [ ] `pM8kIZcDVH` Architecture tab in the slate UI <!-- slate id:pM8kIZcDVH rev:1 -->
  - `Architecture map` · low · #ui #arch · blocked by `KTkyJHumLL`
  <details><summary>Details</summary>

  Render a project's `docs/architecture/*.md` Mermaid views. Clicking a node opens its files or refs. The tab updates live when the files change.

  </details>

- [ ] `U9ilu9UiYm` Component touch map: which components an item or milestone changes <!-- slate id:U9ilu9UiYm rev:1 -->
  - `Architecture map` · #arch #core #ui · blocked by `pM8kIZcDVH`
  <details><summary>Details</summary>

  Map the files in an item's commits to the components in the architecture model. Show the touched components in the item drawer, and a per-milestone heat map on the Architecture tab.

  </details>

- [ ] `Q8KuypMX7x` Batch blocker titles into the board payload <!-- slate id:Q8KuypMX7x rev:2 -->
  - `Later` · low · #core #server #ui
  <details><summary>Details</summary>

  Board summary carries only `blocked: boolean`, so blocked cards fetch item detail for the tooltip. Add blocker ids/titles to items.board so the UI needs no per-card fetch.

  </details>

- [ ] `nz7qx9uhGr` get_next accepts an optional milestone filter <!-- slate id:nz7qx9uhGr rev:2 -->
  - `Later` · low · #core #mcp
  <details><summary>Details</summary>

  Open question from SPEC section 12, leaning yes. Lets an agent stay inside a phase.

  </details>

- [ ] `3PipKtIG-L` Homebrew tap for install and upgrade on macOS <!-- slate id:3PipKtIG-L rev:2 -->
  - `Later` · #release · blocked by `LwuQ3WjIVK`
  <details><summary>Details</summary>

  Open question from SPEC section 12. `upgrade` already has an install-method detector with a Homebrew slot.

  </details>

- [ ] `IBpNi4TNVU` Auto-written ROADMAP.md per project (opt-in), in the round-trip format <!-- slate id:IBpNi4TNVU rev:3 -->
  - `Later` · #core · blocked by `aNjQ8-SCA5`
  <details><summary>Details</summary>

  A project setting, off by default. When it's on, the server rewrites the project's roadmap file (default `docs/ROADMAP.md`, configurable) in the round-trip markdown format after each change, debounced.

  - Writes only when the content changes, so `exported_at` alone doesn't produce a diff.
  - Never commits. Committing stays your choice, or a hook's.
  - `slate doctor` warns when the file was edited by hand since it was last written, and suggests `slate import`.

  This replaces the v1 decision to export on demand only (SPEC §12).

  </details>

## Planned

- [ ] `TQvmrINE2W` Prepare package.json for publishing <!-- slate id:TQvmrINE2W rev:1 -->
  - `v0.1 release` · high · #cli #release
  - file `packages/cli/package.json`
  <details><summary>Details</summary>

  - replace `workspace:*` devDependencies or publish with `pnpm publish` which rewrites them
  - drop or guard the `prepack` script
  - add `license` (MIT?) and `repository`
  - confirm `files` = dist + migrations and the README is included

  </details>

- [ ] `LwuQ3WjIVK` Publish roadboard 0.1.0 to npm <!-- slate id:LwuQ3WjIVK rev:1 -->
  - `v0.1 release` · high · #release · blocked by `TQvmrINE2W`
  <details><summary>Details</summary>

  After publishing, `npm i -g roadboard` and `claude mcp add roadboard -- roadboard mcp` work without a local build.

  </details>

- [ ] `ZIQsrqNL84` Exercise a real `roadboard upgrade` end to end <!-- slate id:ZIQsrqNL84 rev:1 -->
  - `v0.1 release` · medium · #cli · blocked by `LwuQ3WjIVK` · relates `WTBzBb1LUC`
  <details><summary>Details</summary>

  Needs two published versions. Check: backup written, service restarted, migrations run, version printed, backups rotated to 5.

  </details>

## In motion

## To test

- [ ] `WTBzBb1LUC` Verify pnpm global-install detection against pnpm 11's real layout <!-- slate id:WTBzBb1LUC rev:1 -->
  - `v0.1 release` · medium · #cli · relates `ZIQsrqNL84`
  <details><summary>Details</summary>

  `upgrade` detects npm vs pnpm globals. Only tested with a simulated layout. Check `pnpm root -g` symlink path on this machine and that the service unit points at it.

  </details>

- [ ] `ovqX4uw1SA` Run the systemd user-service path on a real Linux machine <!-- slate id:ovqX4uw1SA rev:1 -->
  - `v0.1 release` · medium · #cli
  <details><summary>Details</summary>

  Unit generation, `systemctl --user enable --now`, `StandardOutput=append:` to the log file, stop/restart/uninstall. Currently unit-tested only.

  </details>

- [ ] `aNjQ8-SCA5` Round-trip markdown format: `slate export` and `slate import` <!-- slate id:aNjQ8-SCA5 rev:4 -->
  - `Dev loop` · medium · #core #cli #mcp · relates `nZPAaOiijQ`
  <details><summary>Details</summary>

  One markdown file that people can read and edit, and that slate can load back in. It replaces the read-only export. The format and import rules are in SPEC §3, "Board files".

  **Shipped**
  - **Format v1:**
    - frontmatter with the project, description, columns and milestones
    - one `## <label>` section per column
    - item lines: ``- [ ] `id` Title <!-- slate id:… rev:… -->``
    - a metadata sub-bullet: milestone, priority, tags, `blocked by`, `relates`, `done` date
    - ref sub-bullets, and details in `<details>`
  - **No timestamps or paths in the file**, so it only changes when the board does. `exported_at` was dropped.
  - **Import** runs in one transaction:
    - updates, moves and reorders items, moving as few as possible
    - lines with no id create items, and a ticked box moves the item to done
    - an unknown id is restored with its id and revision
    - conflicts are reported unless `--force`; anything the file lacks is kept unless `--prune`
    - `--dry-run` rolls back and emits no events
  - **Surfaces:**
    - CLI: `slate export [-o file]` and `slate import <file>`
    - REST: `POST /projects/:id/import`
    - MCP: `export_board` and `import_board` (not `import_markdown`)
    - the `slate://project/{id}` resource returns the board file

  **Verified**
  - 255 tests pass, including a byte-identical round trip through an empty store.
  - On a copy of the real database, the 38-item board re-imports as a no-op and round-trips into a fresh store byte for byte.
  - Pandoc renders the file as a GitHub-style task list.

  **To test:** install the new build globally, restart the service, then edit `docs/ROADMAP.md` and run `slate import --dry-run`.

  </details>

## Done

- [x] `sdFtjUc7cW` M0 Core: store, migrations, services, ordering, links, cwd resolution <!-- slate id:sdFtjUc7cW rev:1 -->
  - `M0` · #core · done 2026-10-01
  - commit `774c057` — core services
  - file `docs/SPEC.md` — spec 0.2
  <details><summary>Details</summary>

  89 tests. Single-writer server model, status remap, completion rules, fractional ordering, blocks/relates links, get_next skipping blocked items, worktree-aware cwd resolution, sandboxed ref reads.

  </details>

- [x] `jYJsuCXKR0` M1 MCP first: tools, resources, prompts, stdio proxy with auto-start <!-- slate id:jYJsuCXKR0 rev:1 -->
  - `M1` · #mcp #cli · done 2026-10-01
  - commit `6a83135` — mcp
  - commit `e037af6` — stdio proxy
  <details><summary>Details</summary>

  25 tools over core, tested through InMemoryTransport. Stateless streamable HTTP at /mcp. `roadboard mcp` never opens the database; it starts the server if needed.

  </details>

- [x] `9XXEynG4gA` M2 Server and UI: REST, SSE, board, drawer, roadmap, settings <!-- slate id:9XXEynG4gA rev:1 -->
  - `M2` · #server #ui · done 2026-10-01
  - file `docs/design/tokens.json` — design tokens
  - file `docs/UI.md` — UI brief
  - commit `5df7617` — ui
  <details><summary>Details</summary>

  Built on the published design system (IBM Plex, one teal accent, amber = blocked). Live over SSE with FLIP animation. Verified in headless Chromium in both themes.

  </details>

- [x] `7B-TcRVoyy` M3 Service and packaging: lifecycle, launchd/systemd, upgrade, doctor, single bundle <!-- slate id:7B-TcRVoyy rev:1 -->
  - `M3` · #cli · done 2026-10-01
  - commit `6b86088` — cli commands
  - commit `59bc88f` — bundle
  <details><summary>Details</summary>

  Real launchd install/restart/stop/uninstall round-trip done on macOS. Tarball install verified. Backup before upgrade, restore on failed migration via marker file.

  </details>

- [x] `fxT9ZNnltX` M4 Polish: command palette, animations, workspace/project management, e2e <!-- slate id:fxT9ZNnltX rev:1 -->
  - `M4` · #ui · done 2026-10-01
  - file `packages/ui/e2e/board.spec.ts` — e2e
  - commit `9bf4282` — palette
  <details><summary>Details</summary>

  Cmd+K palette, drawer exit and same-column FLIP, settings management, service status with update line, 5-test Playwright suite (`pnpm --filter @roadboard/ui e2e`).

  </details>

- [x] `zOAawn4eB8` Connect hints: CLI startup lines, first-run panel, settings section <!-- slate id:zOAawn4eB8 rev:1 -->
  - `M4` · #cli #ui · done 2026-10-01
  - commit `433eb58` — port from /health
  <details><summary>Details</summary>

  Command uses the server's port from /api/health so it is right behind the Vite dev proxy.

  </details>

- [x] `E7jxB3VWA5` Fix drawer horizontal scrollbar from long refs, links and titles <!-- slate id:E7jxB3VWA5 rev:1 -->
  - `v0.1 release` · high · #ui #bug · done 2026-10-01
  - commit `e83eb16` — fix
  <details><summary>Details</summary>

  Nested grids in the drawer (body, each section, each list) used auto tracks, so a single-line URL ref or a long linked-item title set the track's min-content and widened the panel. Capped every track with `minmax(0, 1fr)` and gave rows `min-width: 0`. e2e test seeds a long URL ref and a blocks link to a long-titled item and asserts the drawer body has no horizontal overflow; it failed by 263px before the fix.

  </details>

- [x] `UGCLcTfJze` Git integration: resolve commit refs, discover commits by item id, record a commit on done <!-- slate id:UGCLcTfJze rev:2 -->
  - `v0.1 release` · high · #core #server #mcp #ui · done 2026-10-01
  - commit `787e4eb8a615b138c2b3e4af3686af9e11d3579d`
  <details><summary>Details</summary>

  - Read each project's repository directly (pure JS git reader, no shell, per SPEC section 10) to show subject, author and date next to commit refs, and flag shas that no longer exist.
  - Scan recent history for commit messages mentioning an item id and list them in a Commits section of the drawer without manual attach.
  - Convention: put the item id in commit messages; MCP tool descriptions tell agents to do so.
  - `move_item` to a done column accepts a `commit` sha and attaches it as a ref.

  </details>

- [x] `wEnOyAtu5b` Fix board cards overflowing their column with long tags and a milestone chip <!-- slate id:wEnOyAtu5b rev:3 -->
  - `v0.1 release` · high · #ui #bug · done 2026-10-01
  - commit `f114a25` — fix
  <details><summary>Details</summary>

  Cards with a milestone chip plus a long tag list render wider than the 272px column and overlap the next one. Likely a missing `min-width: 0` on the card/meta row so the nowrap tags set min-content width. Card must always equal column inner width; tags ellipsize; chip never wraps; count stays pinned right.

  </details>

- [x] `Ft6MSqfV4F` Home overview: every workspace with its projects, counts, progress and next item <!-- slate id:Ft6MSqfV4F rev:3 -->
  - `v0.1 release` · high · #ui #server #core #mcp · done 2026-10-01
  - commit `e7b47ee` — home ui
  <details><summary>Details</summary>

  Root route with no project shows Home instead of auto-selecting the last workspace. One section per workspace, one row per project with in-motion / to-test / blocked counts, done/total progress and the next item title. Click a row to open the board. Backed by `services.overview()`, `GET /api/overview` and an MCP `get_overview` tool. Live over /events.

  </details>
