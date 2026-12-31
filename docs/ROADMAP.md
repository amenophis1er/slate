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
milestones: [M0, M1, M2, M3, M4, v0.1 release, Later, Dev loop, Architecture map, Redesign]
---

# slate

> Local roadmap board for developers: web UI and MCP server over one core, runs as a user service.

## Backlog

- [ ] `3PipKtIG-L` Homebrew tap for install and upgrade on macOS <!-- slate id:3PipKtIG-L rev:2 -->
  - `Later` · #release · blocked by `LwuQ3WjIVK`
  <details><summary>Details</summary>

  Open question from SPEC section 12. `upgrade` already has an install-method detector with a Homebrew slot.

  </details>

- [ ] `3ngjuCKdq1` MCP Apps: show artifacts (and the board) inline in Claude Desktop and other hosts <!-- slate id:3ngjuCKdq1 rev:1 -->
  - #artifacts #mcp · blocked by `haFwKr199i`
  <details><summary>Details</summary>

  MCP Apps (SEP-1865, stable since 2026-01-26): a tool's metadata points at a `ui://` HTML resource, which the host renders in a sandboxed frame in the conversation; the page receives the tool result and can call the server's tools through the host by `postMessage`. Reported support: Claude web and desktop, VS Code Insiders, Goose, Postman, Cowork (partly). Not Claude Code in a terminal.

  For slate: `create_artifact` and `read_artifact` would show the artifact in the chat, editable through `update_artifact`; `get_board` and `get_item` could get small views too.

  Catches: no event stream inside the frame (poll through tools); the renderers must be self-contained HTML pages, which is step 3 of SLT-66; only some clients show it.

  Do after the renderers are a package (SLT-66). Check the current spec and Claude Desktop's support before starting.

  </details>

- [ ] `8__iNCNKNS` Design editor: draw on a frame (pen, shapes) <!-- slate id:8__iNCNKNS rev:1 -->
  - `Later` · #artifacts #design #ui
  <details><summary>Details</summary>

  Follows SLT-69. Basic drawing tools in the frame editor: freehand pen, rectangle, ellipse, line. New shapes are added as named layers (e.g. "Shape 1") so agents can address them with `data-name`. Could also be used to sketch an annotation for the agent ("make this part rounder").

  </details>

- [ ] `haFwKr199i` Artifacts as a library: the renderers as a package, over a swappable store <!-- slate id:haFwKr199i rev:1 -->
  - #artifacts #core #ui · relates `z6wDE_z0zN`
  <details><summary>Details</summary>

  The rest of SLT-66 (closed with only the personal space done). Asked by the user on 2026-11-30: artifacts at hand without a git project, and code isolated enough to become a library.

  1. **The renderers as a package** (`packages/artifacts-ui`): the document (ArtifactDoc), sheet (SheetGrid), drawing (CanvasBoard) and web page / design frames (HtmlEditor, SvgEditor, DesignBoard), with their pure modules (`doc`, `sheet`, `canvas`, `html`, `htmledit`, `svgedit`, `design`, `diff`). Their ties to slate today: the design tokens, the shared Diagram viewer, the theme hook. Needed for SLT-68 (MCP Apps).
  2. **A storage adapter** (list, read, write, revisions, subscribe), so the same page runs over slate's API or something else (files, another server).
  3. A standalone app or a hosted, shared version, only if wanted.

  Measured on 2026-12-01 at about 2,100 self-contained lines (core `sheet.ts`, `canvas.ts`, the renderers); tied to slate: `core/src/services/artifacts.ts` (store, events, projects, keys) and `ui/src/components/Artifacts.tsx` (queries, addresses, item links, shortcuts). Re-measure first: designs, HTML frames and sites have grown it since.

  </details>

- [ ] `PaDjplCGgp` Updates: install by themselves, for those who turn it on <!-- slate id:PaDjplCGgp rev:1 -->
  - #updates · blocked by `wbsQvoOYIN`
  <details><summary>Details</summary>

  Install new versions without being asked. Off unless the user turns it on: an upgrade restarts the server, can change the database, and runs code just published.

  **Do**
  - A setting, off by default, in Settings and the CLI.
  - Only when nothing is happening: no agent or tab has written for a while, no save is waiting.
  - Wait a day or so after a version is published, so a bad one can be withdrawn first.
  - Only patch versions. A breaking one (the minor number) still asks.
  - Afterwards say what was installed, with the notes. On a failure go back to the version and database from before, say so, and do not try that version again.

  **Decide first**
  - Whether going back needs keeping the old package: today a failed migration restores the database, but not the old version.

  **Done when**
  - [ ] It is off for everyone who did not turn it on
  - [ ] An upgrade never lands in the middle of an agent's work
  - [ ] A version that does not start is undone by itself, tested with a broken package


  </details>

- [ ] `NwqwgH7RIr` A relation typed at one end is not warned about by a later import <!-- slate id:NwqwgH7RIr rev:1 -->
  - low
  <details><summary>Details</summary>

  Found in the review of SLT-117; it was there before it. Two rare cases in `packages/core/src/services/roadmap-file.ts`, `relist`:

  - A later export slate was not told of, a relation typed at one end only, and prose that keeps the file from settling. Import 1 adds the relation, import 2 records the other end as "" too, and import 3 says "listed at one end only". The file then cannot settle until the relation is listed at both ends. The loop at the end of `relist` should leave out the other end of a relation on record at one.
  - A relation on record at one item's line, removed on the board, and listed at the other item's line in a later export while that item is in conflict. The dry run says "would be linked"; after the conflict import, the forced one says "not linked again".

  - [ ] The first case stays quiet over any number of imports, with a test
  - [ ] The second is decided the same way each time, with a test


  </details>

## Planned

## In motion

## To test

## Done

- [x] `sdFtjUc7cW` M0 Core: store, migrations, services, ordering, links, cwd resolution <!-- slate id:sdFtjUc7cW rev:1 -->
  - `M0` · #core · done 2026-10-01
  - commit `f39b713` — core services
  - file `docs/SPEC.md` — spec 0.2
  <details><summary>Details</summary>

  89 tests. Single-writer server model, status remap, completion rules, fractional ordering, blocks/relates links, get_next skipping blocked items, worktree-aware cwd resolution, sandboxed ref reads.

  </details>

- [x] `jYJsuCXKR0` M1 MCP first: tools, resources, prompts, stdio proxy with auto-start <!-- slate id:jYJsuCXKR0 rev:1 -->
  - `M1` · #mcp #cli · done 2026-10-01
  - commit `fcad4cb` — mcp
  - commit `753b3e1` — stdio proxy
  <details><summary>Details</summary>

  25 tools over core, tested through InMemoryTransport. Stateless streamable HTTP at /mcp. `roadboard mcp` never opens the database; it starts the server if needed.

  </details>

- [x] `9XXEynG4gA` M2 Server and UI: REST, SSE, board, drawer, roadmap, settings <!-- slate id:9XXEynG4gA rev:1 -->
  - `M2` · #server #ui · done 2026-10-01
  - file `docs/design/tokens.json` — design tokens
  - file `docs/UI.md` — UI brief
  - commit `dadfe94` — ui
  <details><summary>Details</summary>

  Built on the published design system (IBM Plex, one teal accent, amber = blocked). Live over SSE with FLIP animation. Verified in headless Chromium in both themes.

  </details>

- [x] `7B-TcRVoyy` M3 Service and packaging: lifecycle, launchd/systemd, upgrade, doctor, single bundle <!-- slate id:7B-TcRVoyy rev:1 -->
  - `M3` · #cli · done 2026-10-01
  - commit `17a7fce` — cli commands
  - commit `ac529c9` — bundle
  <details><summary>Details</summary>

  Real launchd install/restart/stop/uninstall round-trip done on macOS. Tarball install verified. Backup before upgrade, restore on failed migration via marker file.

  </details>

- [x] `fxT9ZNnltX` M4 Polish: command palette, animations, workspace/project management, e2e <!-- slate id:fxT9ZNnltX rev:1 -->
  - `M4` · #ui · done 2026-10-01
  - file `packages/ui/e2e/board.spec.ts` — e2e
  - commit `8e471cd` — palette
  <details><summary>Details</summary>

  Cmd+K palette, drawer exit and same-column FLIP, settings management, service status with update line, 5-test Playwright suite (`pnpm --filter @roadboard/ui e2e`).

  </details>

- [x] `zOAawn4eB8` Connect hints: CLI startup lines, first-run panel, settings section <!-- slate id:zOAawn4eB8 rev:1 -->
  - `M4` · #cli #ui · done 2026-10-01
  - commit `a7e06d4` — port from /health
  <details><summary>Details</summary>

  Command uses the server's port from /api/health so it is right behind the Vite dev proxy.

  </details>

- [x] `E7jxB3VWA5` Fix drawer horizontal scrollbar from long refs, links and titles <!-- slate id:E7jxB3VWA5 rev:1 -->
  - `v0.1 release` · high · #ui #bug · done 2026-10-01
  - commit `3c5414c` — fix
  <details><summary>Details</summary>

  Nested grids in the drawer (body, each section, each list) used auto tracks, so a single-line URL ref or a long linked-item title set the track's min-content and widened the panel. Capped every track with `minmax(0, 1fr)` and gave rows `min-width: 0`. e2e test seeds a long URL ref and a blocks link to a long-titled item and asserts the drawer body has no horizontal overflow; it failed by 263px before the fix.

  </details>

- [x] `UGCLcTfJze` Git integration: resolve commit refs, discover commits by item id, record a commit on done <!-- slate id:UGCLcTfJze rev:2 -->
  - `v0.1 release` · high · #core #server #mcp #ui · relates `vKE0Ljggw2` · done 2026-10-01
  - commit `301bcb1642db3eae278d0a5d5e534f2d87700770`
  <details><summary>Details</summary>

  - Read each project's repository directly (pure JS git reader, no shell, per SPEC section 10) to show subject, author and date next to commit refs, and flag shas that no longer exist.
  - Scan recent history for commit messages mentioning an item id and list them in a Commits section of the drawer without manual attach.
  - Convention: put the item id in commit messages; MCP tool descriptions tell agents to do so.
  - `move_item` to a done column accepts a `commit` sha and attaches it as a ref.

  </details>

- [x] `wEnOyAtu5b` Fix board cards overflowing their column with long tags and a milestone chip <!-- slate id:wEnOyAtu5b rev:3 -->
  - `v0.1 release` · high · #ui #bug · done 2026-10-01
  - commit `1c6ea41` — fix
  <details><summary>Details</summary>

  Cards with a milestone chip plus a long tag list render wider than the 272px column and overlap the next one. Likely a missing `min-width: 0` on the card/meta row so the nowrap tags set min-content width. Card must always equal column inner width; tags ellipsize; chip never wraps; count stays pinned right.

  </details>

- [x] `Ft6MSqfV4F` Home overview: every workspace with its projects, counts, progress and next item <!-- slate id:Ft6MSqfV4F rev:3 -->
  - `v0.1 release` · high · #ui #server #core #mcp · done 2026-10-01
  - commit `b205bdd` — home ui
  <details><summary>Details</summary>

  Root route with no project shows Home instead of auto-selecting the last workspace. One section per workspace, one row per project with in-motion / to-test / blocked counts, done/total progress and the next item title. Click a row to open the board. Backed by `services.overview()`, `GET /api/overview` and an MCP `get_overview` tool. Live over /events.

  </details>

- [x] `aNjQ8-SCA5` Round-trip markdown format: `slate export` and `slate import` <!-- slate id:aNjQ8-SCA5 rev:5 -->
  - `Dev loop` · medium · #core #cli #mcp · relates `nZPAaOiijQ` · done 2026-11-28
  - commit `aa237a5468f9d439b060ce3c1cfcef5266f164d0`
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

- [x] `WTBzBb1LUC` Verify pnpm global-install detection against pnpm 11's real layout <!-- slate id:WTBzBb1LUC rev:3 -->
  - `v0.1 release` · medium · #cli · relates `ZIQsrqNL84` · done 2026-11-28
  - commit `2380d74cc94a1c6273927a689a1353591018fea3`
  <details><summary>Details</summary>

  `upgrade` detects npm vs pnpm globals. Only tested with a simulated layout. Check `pnpm root -g` symlink path on this machine and that the service unit points at it.

  **Tested 2026-11-28 with pnpm 11.17.0** (throwaway `PNPM_HOME`): **failed**, now fixed, uncommitted.
  - pnpm 11 keeps the package in its store (`$PNPM_HOME/store/v11/links/…/slateboard`) and links it from `pnpm root -g` (`$PNPM_HOME/global/v11`) as `<hash>/node_modules/slateboard`. `detectInstall` compared real paths, so it returned `null`: `slate upgrade` would say it cannot upgrade itself.
  - After installing, `upgrade` pointed the service unit at `<root>/slateboard/dist/bin.js`, which does not exist on pnpm 11.

  **Fix** (`packages/cli/src/upgrade.ts`): `globalEntries(root)` lists `<root>/slateboard` and `<root>/<hash>/node_modules/slateboard`; detection matches the running bin against them, and the post-install bin is the first entry. Test with pnpm 11's layout in `test/upgrade.test.ts`; re-checked on the real pnpm 11 install (detects `pnpm`, entry found) and on the Homebrew npm install (still `npm`). cli tests: 55 pass.

  Left: commit, and exercise a real `slate upgrade` from a pnpm install (see the related item).

  </details>

- [x] `RyPEcQAjwv` Home: Needs you, and project cards ordered by recent activity <!-- slate id:RyPEcQAjwv rev:2 -->
  - `Redesign` · high · #ui #core · done 2026-11-28
  - commit `eb41b06b88c7ab836e9b7992d0af85cdf588fe3f`
  <details><summary>Details</summary>

  Home has no sidebar. Needs you: one row per project with items to check or blocked, most waiting first. Projects: one grid, a card per project (description, progress by kind, counts that are not zero, next item, "updated … ago"), most recently changed first. Projects with no items fold into one line.

  Core: `OverviewProject.lastActivity`, the latest `updated_at` of the project or any of its items (database activity, not git).

  </details>

- [x] `nYVUpejNQA` Logo, favicon, app icons and web manifest <!-- slate id:nYVUpejNQA rev:2 -->
  - `Redesign` · low · #ui #design · done 2026-11-28
  - commit `eb41b06b88c7ab836e9b7992d0af85cdf588fe3f`
  <details><summary>Details</summary>

  Mark: three milestones on a rising path in a done-blue tile, the last an orange ring (you are here). Source `packages/ui/public/favicon.svg`; `Logo.tsx` draws the same paths in the header. `node scripts/icons.mjs` regenerates favicon.ico, apple-touch-icon, 192/512 and maskable icons.

  </details>

- [x] `ovqX4uw1SA` Run the systemd user-service path on a real Linux machine <!-- slate id:ovqX4uw1SA rev:2 -->
  - `v0.1 release` · medium · #cli · done 2026-11-28
  - commit `bebde1b895dcd33c8156c8a0bcc8065fb21e73e3`
  <details><summary>Details</summary>

  Unit generation, `systemctl --user enable --now`, `StandardOutput=append:` to the log file, stop/restart/uninstall. Currently unit-tested only.

  </details>

- [x] `nz7qx9uhGr` get_next accepts an optional milestone filter <!-- slate id:nz7qx9uhGr rev:3 -->
  - `Later` · low · #core #mcp · done 2026-11-28
  - commit `07c6cfb37edc2f50fc9e52fcd6d157033a769f44`
  <details><summary>Details</summary>

  Open question from SPEC section 12, leaning yes. Lets an agent stay inside a phase.

  </details>

- [x] `Q8KuypMX7x` Batch blocker titles into the board payload <!-- slate id:Q8KuypMX7x rev:3 -->
  - `Later` · low · #core #server #ui · done 2026-11-28
  - commit `fc4ac1aa490bca8757705e00fb5e4da9cddbc9f3`
  <details><summary>Details</summary>

  Board summary carries only `blocked: boolean`, so blocked cards fetch item detail for the tooltip. Add blocker ids/titles to items.board so the UI needs no per-card fetch.

  </details>

- [x] `UUK_QFiCYR` e2e coverage for Overview Mark done / Send back and the panel's next-step buttons <!-- slate id:UUK_QFiCYR rev:2 -->
  - `Redesign` · medium · #ui #test · done 2026-11-28
  - commit `23eff51ec4602832ad1619d051229e095b70a153`

- [x] `pqKWMetb_X` Check the redesigned screens at phone width <!-- slate id:pqKWMetb_X rev:2 -->
  - `Redesign` · medium · #ui #mobile · done 2026-11-28
  - commit `0bd0eff7759c65f7a1ab166a48f7b40a159e4e8c`
  <details><summary>Details</summary>

  Home and Overview were checked at 390px; Board, Roadmap and the item panel were not after the latest changes.

  </details>

- [x] `ryp4sRdsKH` Current item from the branch, and `slate start <key>` <!-- slate id:ryp4sRdsKH rev:5 -->
  - `Dev loop` · high · #core #cli #mcp · blocked by `nZPAaOiijQ` · done 2026-11-28
  - commit `c35eeaec34cf894dd04ada5e319e12035c162562`
  <details><summary>Details</summary>

  `slate start <key>` creates a branch `slate/<key>-<slug>` (for example `slate/SLT-42-ship-importer`) and moves the item to the first active column.

  The current item is read from the branch name. `resolve_context` and `slate status` return it alongside the project.

  **Done when**
  - `start` accepts a key, a bare number or a nanoid. It creates and checks out the branch, and fails cleanly when the working tree is dirty or the branch already exists.
  - `resolve_context` returns `item` (or null) for the cwd's branch, worktrees included.
  - `slate current` prints the key and title.

  </details>

- [x] `Hmv3_dWb6l` `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer <!-- slate id:Hmv3_dWb6l rev:4 -->
  - `Dev loop` · medium · #cli #git · blocked by `ryp4sRdsKH`, `nZPAaOiijQ` · relates `vKE0Ljggw2`, `WgjiCoAoc0` · done 2026-11-28
  - commit `6e9056df4b5936784380f42bec73bf7079eecdd2`
  <details><summary>Details</summary>

  Install a `prepare-commit-msg` hook in the project's repository. When the branch maps to an item, the hook appends `slate: SLT-42` (the item's key), unless the message already mentions that key or the item's id.

  **Done when**
  - The hook is idempotent, leaves merge, squash and amend messages alone, and chains an existing hook instead of overwriting it.
  - `slate hooks uninstall` removes it.
  - `slate doctor` reports whether the hook is installed.

  </details>

- [x] `_gC1WcYusc` CLI: `ls`, `show`, `mv`, `done [--commit HEAD]`, `current` <!-- slate id:_gC1WcYusc rev:3 -->
  - `Dev loop` · medium · #cli · blocked by `ryp4sRdsKH` · done 2026-11-28
  - commit `dc7926b6730d40a6d88b966bc21f5de4ba287b22`
  <details><summary>Details</summary>

  Enough commands to work from the terminal without opening the UI.

  With no id, `done` acts on the item for the current branch. `--commit HEAD` resolves to the sha, as `move_item` with `commit` does.

  </details>

- [x] `zii73q-HpL` Item claims so parallel agents don't pick the same item <!-- slate id:zii73q-HpL rev:3 -->
  - `Dev loop` · medium · #core #mcp #ui · relates `WgjiCoAoc0` · done 2026-11-28
  - commit `19f276b33088d5613ad1b4c0887649bb1616227e`
  <details><summary>Details</summary>

  `claim` and `release` on an item, storing a session or worktree id and a TTL.

  - `get_next` skips items claimed by someone else.
  - `start` claims the item.
  - Cards show the claim.
  - Expired claims are ignored.

  This matters when agents run in several worktrees at once.

  </details>

- [x] `TQvmrINE2W` Prepare package.json for publishing <!-- slate id:TQvmrINE2W rev:2 -->
  - `v0.1 release` · high · #cli #release · done 2026-11-28
  - file `packages/cli/package.json`
  - commit `0a51e2b14238104609843014682fb439b75ec61d`
  <details><summary>Details</summary>

  - replace `workspace:*` devDependencies or publish with `pnpm publish` which rewrites them
  - drop or guard the `prepack` script
  - add `license` (MIT?) and `repository`
  - confirm `files` = dist + migrations and the README is included

  </details>

- [x] `gqqVBAF963` Sidebar: show the total item count next to the active count <!-- slate id:gqqVBAF963 rev:2 -->
  - medium · #enhancement #ui · done 2026-11-28
  - url `https://github.com/amenophis1er/slate/issues/2` — issue #2
  - commit `97a4ba272db6a339142f9c9ae131327c1a2e1de2`
  <details><summary>Details</summary>

  GitHub issue #2 (labeled `enhancement`).

  **Valid, but not a bug:** `docs/UI.md:58` documents the sidebar count as active items only, so this is a deliberate UX change.

  Every project reads `0` when nothing is in progress — even one with 24 open items — which reads as "empty".

  **Fix:** show the open count, e.g. `0 · 24` (active · open), or show the open count when nothing is active. Prefer the simpler variant to keep the row narrow; add a tooltip explaining the numbers. Blocked count is unchanged.

  **Files:** `packages/ui/src/components/Sidebar.tsx:42` and the `cardCounts` helper; update `docs/UI.md`.

  **Severity:** low/medium (misleading signal, no data loss).

  </details>

- [x] `KZglAFtMOO` Roadmap: use the empty space on wide screens <!-- slate id:KZglAFtMOO rev:2 -->
  - `Redesign` · low · #ui · done 2026-11-28
  - commit `0b9913db3bf93f35b4a0ea21239d8400ac62bfba`

- [x] `Zh8lKrrAJu` Decide: Atkinson's slashed zero in body text <!-- slate id:Zh8lKrrAJu rev:2 -->
  - `Redesign` · low · #ui #design · done 2026-11-28
  - commit `ba5302a713738f9c52e49fede831b45538045bc5`
  <details><summary>Details</summary>

  Atkinson Hyperlegible draws 0 with a slash everywhere ("0.3.0", "2026"). Fine in mono; odd in prose. Check whether the variable font has a plain-zero alternate, or keep it.

  </details>

- [x] `TZCg_LnxrJ` Optional git-driven transitions (first commit → active, reaches default branch → review) <!-- slate id:TZCg_LnxrJ rev:3 -->
  - `Dev loop` · low · #core #git · blocked by `ryp4sRdsKH` · done 2026-11-28
  - commit `b51184e0f586d61a526cc4a2a028add7105e87b4`
  <details><summary>Details</summary>

  A per-project setting, off by default.

  - The first commit that mentions an item in the backlog moves it to the first active column.
  - When that commit is reachable from the default branch, the item moves to the first review column.

  This reuses the commit discovery walk and also checks the default branch's ref. Moves are made as the system and emit SSE events as usual.

  </details>

- [x] `sPILANyPob` Line ranges on file refs (`path#L40-80`) <!-- slate id:sPILANyPob rev:2 -->
  - `Dev loop` · low · #core #ui #mcp · done 2026-11-28
  - commit `4c69955a70b23786e523926051d096d7306f8dc8`
  <details><summary>Details</summary>

  Accept `#L<n>` and `#L<n>-<m>` on file refs.

  - `read_ref` returns only that range.
  - The UI shows the range and opens the file at that line.

  </details>

- [x] `1FIWsNWKlS` Import TODO/FIXME comments as backlog items with file refs <!-- slate id:1FIWsNWKlS rev:2 -->
  - `Dev loop` · low · #cli #core · blocked by `sPILANyPob` · done 2026-11-28
  - commit `5f94f7b928376caaba8d35e15251b7ebda0ef95e`
  <details><summary>Details</summary>

  `slate scan todos [--add]` lists the TODO and FIXME comments in the project, skipping ignored files. With `--add`, it creates backlog items with a file ref and line range for each. Running it again does not create duplicates.

  </details>

- [x] `IBpNi4TNVU` Auto-written ROADMAP.md per project (opt-in), in the round-trip format <!-- slate id:IBpNi4TNVU rev:5 -->
  - `Later` · #core · blocked by `aNjQ8-SCA5` · done 2026-11-28
  - commit `88dee69b2922fb0d362e113bce3817544abcbad0`
  <details><summary>Details</summary>

  A project setting, off by default. When it's on, the server rewrites the project's roadmap file (default `docs/ROADMAP.md`, configurable) in the round-trip markdown format after each change, debounced.

  - Writes only when the content changes, so `exported_at` alone doesn't produce a diff.
  - Never commits. Committing stays your choice, or a hook's.
  - `slate doctor` warns when the file was edited by hand since it was last written, and suggests `slate import`.

  This replaces the v1 decision to export on demand only (SPEC §12).

  </details>

- [x] `Jecv2-22qi` Architecture fact extractor: TS import graph, packages, entry points, with evidence <!-- slate id:Jecv2-22qi rev:2 -->
  - `Architecture map` · medium · #arch · done 2026-11-28
  - commit `c110364f036dfcbb6203a4abc0ec42fa5e04b3a3`
  <details><summary>Details</summary>

  A script with no LLM. It writes a JSON graph of:
  - modules and imports (TypeScript compiler API or dependency-cruiser)
  - workspace packages
  - entry points: CLI commands, HTTP routes, MCP tools, SSE events, database tables

  Every edge carries file:line evidence. Run it on slate first.

  </details>

- [x] `-G_GmrcbL4` System and package views (Mermaid, about 15 nodes each) <!-- slate id:-G_GmrcbL4 rev:2 -->
  - `Architecture map` · medium · #arch · blocked by `Jecv2-22qi` · done 2026-11-28
  - commit `ddc4f5bc39fb9c776e9a47656268b60d7b61b496`
  <details><summary>Details</summary>

  Generate `docs/architecture/system.md` and `packages.md` from the fact graph and the agents' grouping.

  - Every node links to its files with Mermaid `click` directives.
  - No edge appears that isn't in the fact graph.
  - Each view stays within its node limit.

  </details>

- [x] `1MwQB_qpL7` Stale check for architecture views (source globs + generation sha) <!-- slate id:1MwQB_qpL7 rev:2 -->
  - `Architecture map` · medium · #arch #git · blocked by `-G_GmrcbL4` · done 2026-11-28
  - commit `c110364f036dfcbb6203a4abc0ec42fa5e04b3a3`
  <details><summary>Details</summary>

  Each view records the globs it was built from and the git sha it was built at. Running `git diff <sha>..HEAD` on those globs, plus a structural diff of the fact graph, decides whether to rebuild it.

  Changes inside a function don't count. A new package, a new import that crosses a component boundary, or a new route, tool or table does.

  </details>

- [x] `LwuQ3WjIVK` Publish slateboard 0.1.0 to npm <!-- slate id:LwuQ3WjIVK rev:3 -->
  - `v0.1 release` · high · #release · blocked by `TQvmrINE2W` · done 2026-11-28
  - commit `9a4e0567fba9febf90758fa1e66f3078f954cd79`
  <details><summary>Details</summary>

  Published 2026-11-28. `npm i -g slateboard` gives the `slate` command (verified with a clean install). Later releases: push a `v<version>` tag; release.yml publishes through npm trusted publishing.

  </details>

- [x] `r7fywrCiMu` Decided: no append-only agent progress log per item <!-- slate id:r7fywrCiMu rev:3 -->
  - `Dev loop` · #decision · done 2026-11-29
  <details><summary>Details</summary>

  Decided 2026-11-28: no. Commits found by key, the item's details and its refs already record progress; a log would reopen the "no comments" non-goal.

  </details>

- [x] `QvhHGwo2KV` Decided: show PR status for `pr` refs when `gh` is installed <!-- slate id:QvhHGwo2KV rev:3 -->
  - `Dev loop` · #decision · relates `fq4Bylf66w` · done 2026-11-29
  <details><summary>Details</summary>

  Decided 2026-11-28: yes, through `gh` when it is on PATH and authenticated; nothing shown otherwise. No network calls of our own. Implementation: SLT item "PR status for pr refs via gh".

  </details>

- [x] `TBQd1JqJ01` Flow view: `move_item` with commit, from the proxy to the SSE update in the UI <!-- slate id:TBQd1JqJ01 rev:3 -->
  - `Architecture map` · medium · #arch · blocked by `Jecv2-22qi` · done 2026-11-29
  - commit `76c00309c37a146e130559e46d17da4835c94aa1`
  <details><summary>Details</summary>

  A sequence diagram covering: stdio proxy → `/mcp` → tool → `items.move` → sha resolved in git → transaction → SSE → UI.

  Use it to check that flow views are accurate before generating more of them.

  </details>

- [x] `KTkyJHumLL` Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents <!-- slate id:KTkyJHumLL rev:3 -->
  - `Architecture map` · low · #arch #plugin · blocked by `-G_GmrcbL4`, `1MwQB_qpL7`, `TBQd1JqJ01` · done 2026-11-29
  - commit `9155efd6956c5772e8222967957db75072909c3c`
  <details><summary>Details</summary>

  - **Orchestrator skill:** runs the extractor and finds stale views.
  - **Explorer agents**, one per package, read-only and in parallel. Each returns JSON with components, what they do, and edges with evidence.
  - **Synthesizer agent:** composes the views.
  - **Verifier agent:** drops any edge the fact graph doesn't support.

  Optionally run it when an item moves to done, or as a CI step that reports stale views.

  </details>

- [x] `ZIQsrqNL84` Exercise a real `slate upgrade` end to end <!-- slate id:ZIQsrqNL84 rev:4 -->
  - `v0.1 release` · medium · #cli · blocked by `LwuQ3WjIVK` · relates `WTBzBb1LUC` · done 2026-11-29
  - commit `bdcd377724d3dd44f90d70a122c6efcca9e86a7d`
  <details><summary>Details</summary>

  Done 2026-11-28: `slate upgrade` from npm 0.1.0 to 0.1.1 on the real install: database backed up to ~/.slate/backups/slate-0.1.0-<time>.db, package installed, service restarted, health reports 0.1.1 at schema 6. Not exercised: a migration during upgrade (both versions at schema 6) and rotation to 5 backups (only one existed).

  </details>

- [x] `Zbl4dhuXFB` `slate shipped` / `--require` follow-ups from the PR #3 review <!-- slate id:Zbl4dhuXFB rev:3 -->
  - `Dev loop` · #cli #git · relates `8RDkPYEaR2` · done 2026-11-29
  - commit `2593c62d519ca10c782ad49a1ae23ef6954a9156`
  <details><summary>Details</summary>

  Left open after PR #3:
  - `shipped` ignores an attached commit ref that overrides `(part)`, so `--check` misses it.
  - `--require` resolves keys across all projects, while `shipped` only uses the cwd project, so a key from another project passes the hook but `shipped` reports "names no item".
  - Any plain mention in the text finishes an item, even from Backlog ("regression introduced by SLT-12"). Consider counting only `slate:` lines, or only items already started.
  - Comment lines: `git commit -m "#123 tidy"` passes `--require`; with `core.commentChar` set, the template and diff are read as the message; on a `slate/KEY` branch with `commit -v`, the shell and `checkMessage` disagree about what the message is.
  - hooks.test skips the "not on PATH" assertion when a `slate` sits beside `git`.
  - Tests missing for: id + key in one commit, a failed move, a tag on a merge commit.

  </details>

- [x] `hTnUXMsUGY` Artifacts: agent-made documents with live renderers <!-- slate id:hTnUXMsUGY rev:9 -->
  - medium · #artifacts #mcp #ui · done 2026-11-30
  - commit `b228ab1b13517c95102823edab81505dae8689b1`
  <details><summary>Details</summary>

  Agents create typed artifacts in a project, optionally attached to an item, and update them while the user watches live. The user can edit them too, and every revision is kept.

  **Accepted by the user on 2026-11-30**, after a second look at the UI. Running on the local daemon as a local build of main (schema 8). Not released to npm yet.

  ## Built (2026-11-30)

  | Step | What | PR |
  | --- | --- | --- |
  | 1 | Storage with revisions, MCP tools, live Artifacts tab, markdown | #14 |
  | 2 | History, changes between revisions, restore, editing | #16 |
  | 3 | Sheets: an editable grid, cell operations for agents | #17 |
  | 4 | Web pages in a sandboxed frame with no network | #18 |
  | 5 | Canvas with Excalidraw | #19, #20 |

  ## After the user's first review

  The user found it working but limited: it should open in an immersive mode, it wasted the window, artifacts had no name to call them by, and the markdown renderer was basic (no Mermaid).

  | Asked | Done | PR |
  | --- | --- | --- |
  | A name for an artifact | Readable keys, `SLT-A3`, taken by every tool and shown in the page, the list and the address | #22 |
  | Immersive mode, use the space | An open artifact takes the whole window with a bar of its own; documents centred, sheets, pages and canvases edge to edge; the list is cards; editing shows the result beside the text | #23 |
  | A richer markdown renderer | Mermaid drawn, code highlighted with Copy, an outline, callouts, checkboxes that tick the task, document typography | #24 |
  | (found on the user's own document) | A Mermaid block with no language tag is drawn too | #25 |
  | (found going over the page) | Esc closes the history first, an unsaved edit is guarded, the edit preview lags the typing | #26 |

  ## Acceptance

  Each criterion is asserted by `packages/ui/e2e/artifacts.spec.ts`, which CI runs.

  | Criterion | State | Where |
  | --- | --- | --- |
  | An agent creates a markdown artifact and a sheet on an item; the open UI shows each write within a second | Passes, with a one-second limit | tests 1 and 3 |
  | The user edits a sheet cell; `read_artifact` returns the edit and the revision says who made it | Passes, read back over MCP | test 3 |
  | Revisions are listed and any one can be restored | Passes | test 2 |
  | A website artifact cannot reach slate's API or MCP endpoint | Passes: twelve routes tried, all refused | test 4 |
  | The UI is right | Accepted by the user, 2026-11-30 | this card |

  ## Decisions made while building
  - **Web pages get no network at all**, CDNs included, so a page must inline its CSS and JavaScript. Safest default; can be relaxed to a list of CDNs.
  - **A web page can still navigate its own frame** to another address. That is not preventable from the page around it; it only knows its own content.
  - **Sheets use a grid written for slate**, not ReactGrid or RevoGrid: no new dependency, and it matches the rest of the UI.
  - **Canvas is Excalidraw 0.18.1 (MIT)**, loaded only when a canvas is opened, with its fonts served by slate.
  - **A run of cell edits, strokes or ticked tasks by one author within two minutes is one revision.**
  - **1 MB per artifact, last 50 revisions kept.**
  - **Artifact keys are `<project key>-A<number>`**, so they cannot be mistaken for an item's.

  ## Not done (candidates for later cards)
  - No "New artifact" button: artifacts are created by agents (or the API). The tab appears once a project has one.
  - Markdown: no math, and no image upload (images are links or data URIs).
  - Canvas: no cell-style operations for agents; they edit the scene's JSON by exact replacement or rewrite it.
  - Mermaid as a way for an agent to start a canvas.
  - MCP Apps, so an artifact renders inline in Claude desktop and web.
  - Board export does not carry artifacts.

  ## Open question
  It moves to a separate project only if artifacts are wanted outside code projects, or hosted and shared with other people.

  </details>

- [x] `3dS_6whm7t` Redesign: tokens, Atkinson Hyperlegible fonts and type scale <!-- slate id:3dS_6whm7t rev:2 -->
  - `Redesign` · medium · #ui #design · done 2026-12-01
  - commit `eb41b06b88c7ab836e9b7992d0af85cdf588fe3f`
  <details><summary>Details</summary>

  New design system on the `redesign` branch. `docs/design/tokens.json` keeps the old token names with the redesign's values; new status tokens (done, doing, check-fill, left, blocked-soft). Atkinson Hyperlegible Next/Mono replace IBM Plex. Type: title 28, display 20, heading 17, body 15, caption 13; labels are no longer uppercase. Radii 6/10/12/14 and pill.

  Uncommitted on `redesign`; installed on the local daemon for testing.

  </details>

- [x] `jB5okUpsm9` Project Overview view: ribbon, Doing now, Ready to check, Up next <!-- slate id:jB5okUpsm9 rev:2 -->
  - `Redesign` · high · #ui · done 2026-12-01
  <details><summary>Details</summary>

  Overview is the default project view. Summary line, milestone ribbon (equal segments in a grid, finished milestones before the current one fold into "N finished"), Doing now (left out when empty), Ready for you to check with Mark done and Send back, Up next in the current milestone (or the open work without a milestone), Where everything stands, Then in the next milestone.

  Mark done moves to the first done column; Send back to the first active column, else the first backlog column.

  </details>

- [x] `cwVtaSTzWR` Single-project workspaces: no sidebar, name once, no Workspace tab <!-- slate id:cwVtaSTzWR rev:2 -->
  - `Redesign` · low · #ui · done 2026-12-01

- [x] `i-Q6G20Gx7` Design artifacts: a board of frames for logos, templates and mockups <!-- slate id:i-Q6G20Gx7 rev:8 -->
  - low · #artifacts #ui #design · done 2026-12-01
  - commit `45d6f91890a362adb5be0702c3c54d2033d3fc83`
  <details><summary>Details</summary>

  Asked by the user on 2026-12-01: an agent doing design work in slate (logos, templates) on a proper board, and zooming in on one suggestion to work on it, as in Claude.

  ## Built (PR #32, 2026-12-01)
  - **Kind `design`:** a board of frames, each an SVG or a small HTML page at a size, grouped by family (a frame and its variants, the chosen one first). Stored a frame per line.
  - **Frame ops for agents:** `add_frame` (with `parent` for a variant), `update_frame` (old content kept as an iteration, last 12), `duplicate_frame` (from an iteration too), `remove_frame`, `choose_frame`, `restore_iteration`. Each revision says which frames changed.
  - **Focus:** a frame opens on its own at `/<KEY>/artifacts/<A-KEY>/<frame>`; the page tells the server, and the new `get_focus` tool tells an agent, so "make it rounder" lands on that frame.
  - **Focus view:** ← → through iterations, Compare with the current, Keep this one, Branch (opens the variant), Choose, download SVG and PNG (2×) or HTML; lineage links; a strip of all frames; Esc back to the board, then to the list.
  - **Board:** thumbnails at S, M, L; chosen frame outlined and first. New → Design in the artifacts list.

  ## Also fixed on the way
  PR #31: one event stream for all slate tabs (a tab went stale, or did not load, with six or more slate tabs open).

  ## To check
  In Claude Code: "In my slate space, make a design called Ember with six logo ideas for a coffee brand, one frame each, SVG." Open one frame, then say "make it rounder" and "try three variations of this".

  ## Not done
  - Fonts: needs SLT-67 (CDN allowlist); system fonts until then.
  - Image uploads, comments pinned to a frame, a zip of the board, free placement of frames on a canvas, a slider overlay for compare.

  </details>

- [x] `W8zUrt1yu9` Design: return frame urls from create_artifact and add_frame <!-- slate id:W8zUrt1yu9 rev:2 -->
  - low · #artifacts #design #mcp · done 2026-12-01
  - commit `45d6f91890a362adb5be0702c3c54d2033d3fc83`
  <details><summary>Details</summary>

  Follows SLT-69. `create_artifact` (kind design) and an `update_artifact` with `add_frame` returned only the artifact url; `frame_urls` appeared only on a later update. The agent had to guess `/ME/artifacts/ME-A8/e2-scored-dawn` when asked for a link to a new frame. Return `frame_urls` (or the url on each added frame) every time.

  </details>

- [x] `8V81JoD18s` Design history: render before/after side by side, not an XML diff <!-- slate id:8V81JoD18s rev:4 -->
  - medium · #artifacts #design #ui · done 2026-12-01
  - commit `55f4857582b1b9472dc8b1dfd4f576c6e1e34353`
  <details><summary>Details</summary>

  Follows SLT-69. In a design artifact, History → Changes shows the frames' SVG as a text/XML diff, just as for a markdown artifact. For designs it should show the frames that changed in a revision, rendered before and after side by side, and list frames added, removed or chosen. Text diff can stay behind a "Source" toggle.

  Seen on ME-A8 (Levain), revisions 2–12.

  </details>

- [x] `NoIWCN-7Pn` Design: visibility toggles shouldn't make iterations or revisions <!-- slate id:NoIWCN-7Pn rev:3 -->
  - medium · #artifacts #design #bug · done 2026-12-01
  - commit `9a6c1e579344ed603a918b97348cd83b1a678202`
  <details><summary>Details</summary>

  Follows SLT-69. Hiding and showing layers in E3 on ME-A8 made eight iterations and eight revisions ("Hid Rays", "Showed Rays", …). That clutters both histories and caused an agent's `update_artifact` with `expected_revision` to hit a conflict. Merge quick toggles into one revision (debounce), or treat visibility as view state that is saved without creating an iteration.

  </details>

- [x] `nwRjQaSoEM` Design: make "the selected shape" resolvable for agents <!-- slate id:nwRjQaSoEM rev:3 -->
  - low · #artifacts #design #mcp #ui · done 2026-12-01
  - commit `9a6c1e579344ed603a918b97348cd83b1a678202`
  <details><summary>Details</summary>

  Follows SLT-69. The user asked for "the selected shape" while `get_focus` returned `selection: null`, so the agent had to ask which one they meant. Options: keep the last-clicked layer as the selection until something else is clicked, show the selection state more clearly in the editor, and/or have `get_focus` return `last_selection` with its timestamp.

  </details>

- [x] `OPSJ_evaRC` Download a design as a kit: frames as SVG and PNG at 1× and 2× <!-- slate id:OPSJ_evaRC rev:3 -->
  - done 2026-12-02
  - commit `3ff5e9a685b07e0897f167e91aa978d31e29af4d`

- [x] `pM8kIZcDVH` Architecture tab in the slate UI <!-- slate id:pM8kIZcDVH rev:4 -->
  - `Architecture map` · low · #ui #arch · blocked by `KTkyJHumLL` · done 2026-12-02
  - commit `8a5d75a`
  <details><summary>Details</summary>

  Render a project's `docs/architecture/*.md` Mermaid views. Clicking a node opens its files or refs. The tab updates live when the files change.

  </details>

- [x] `6QbSFPUzPT` Item panel: next-step actions, labelled fields, click-to-edit details, one Add row <!-- slate id:6QbSFPUzPT rev:2 -->
  - `Redesign` · medium · #ui · done 2026-12-02
  <details><summary>Details</summary>

  Buttons for the next step by status kind (Start; Ready to check / Mark done; Send back / Mark done; Reopen). Status, Milestone, Priority as labelled outlined selects. Details render as markdown by default; a click or Write edits in the body font. Empty refs, commits and link sections fold into one "Add: + ref + blocker + blocks + related" line. Delete is quiet until hovered.

  </details>

- [x] `SugZFskm89` Board: keyboard-hint bar overlaps the last card of a long column <!-- slate id:SugZFskm89 rev:3 -->
  - medium · #bug #ui · done 2026-12-02
  - url `https://github.com/amenophis1er/slate/issues/1` — issue #1
  <details><summary>Details</summary>

  GitHub issue #1 (labeled `bug`).

  **Confirmed.** `.main` (`packages/ui/src/components/App.module.css:10`) is `position: relative` and the hint (`Board.module.css:12`) is absolutely positioned at `bottom: var(--space-4)`. The scrolling region is `.view` (`overflow: auto`); its only bottom clearance is the board's `padding-bottom: var(--space-8)`. When the hint wraps to two lines it exceeds that and paints over the last card, so its title/metadata can't be read or clicked.

  **Fix:** reserve the hint's height in the scroll container's bottom padding, or make the hint a static grid row so the scroll area ends above it.

  **Tests:** e2e assertion in `packages/ui/e2e/board.spec.ts` (scroll a long column to the bottom, hint does not intersect the last card).

  **Severity:** low (cosmetic, but blocks reading/clicking the last card). ~30 min.

  </details>

- [x] `vKE0Ljggw2` Commit index: show linked commits on cards, roadmap rows and Overview <!-- slate id:vKE0Ljggw2 rev:3 -->
  - `Redesign` · medium · #core #ui #git · relates `UGCLcTfJze`, `Hmv3_dWb6l` · done 2026-12-02
  <details><summary>Details</summary>

  Today discovered commits only show in the item panel, computed per item by walking up to 500 commits per repository. Build a cached per-repository index (one git pass, keyed by item id, refreshed when HEAD moves) so the board payload can carry a commit count and latest commit date per item.

  Then: a small commit mark on cards and roadmap rows, and a "Recently shipped" list on Overview.

  Usage today: deputy 162/378 commits carry `slate:`, tally 143/233, Sideora 7/413, slate 6/53.

  </details>

- [x] `nZPAaOiijQ` Readable item keys: project key + sequence number (`SLT-42`) <!-- slate id:nZPAaOiijQ rev:4 -->
  - `Dev loop` · high · #core #mcp #ui #cli · relates `aNjQ8-SCA5` · done 2026-12-02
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

- [x] `WgjiCoAoc0` Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line <!-- slate id:WgjiCoAoc0 rev:3 -->
  - `Dev loop` · high · #plugin #mcp · blocked by `ryp4sRdsKH` · relates `Hmv3_dWb6l`, `zii73q-HpL` · done 2026-12-02
  <details><summary>Details</summary>

  Bundle the MCP server with the habits agents need.

  - **`/slate:work`** gets the next item (or a given one), starts its branch, reads its spec refs and implements it. It commits with the trailer, then moves the item to review with the sha.
  - **SessionStart hook** adds the current item (title, details, spec refs) to the session context.
  - **Status line** shows `slate: <id> · <title> · <column>`.

  </details>

- [x] `U9ilu9UiYm` Component touch map: which components an item or milestone changes <!-- slate id:U9ilu9UiYm rev:4 -->
  - `Architecture map` · #arch #core #ui · blocked by `pM8kIZcDVH` · done 2026-12-02
  - commit `ff87d95`
  <details><summary>Details</summary>

  Map the files in an item's commits to the components in the architecture model. Show the touched components in the item drawer, and a per-milestone heat map on the Architecture tab.

  </details>

- [x] `UEg6EAYme7` Architecture diagrams: port sideora's diagram viewer (Diagram/Code, zoom, pan, Fit, Expand) <!-- slate id:UEg6EAYme7 rev:5 -->
  - `Architecture map` · #ui #arch · done 2026-12-02
  - commit `fa142ab`
  <details><summary>Details</summary>

  Amen's review of SLT-19: the tab's diagrams feel unpolished next to sideora's notes renderer (`sideora/extension/src/panel/Diagram.tsx`, `lib/diagram.ts`). Port it: Diagram/Code switch, − + Fit 100% Expand, drag/shift-scroll pan, ctrl/pinch zoom, fit by default. Restyle on slate's tokens; keep node clicks opening the path panel. Also: shorter tab label on mobile.

  </details>

- [x] `8RDkPYEaR2` Close the loop on releases: `slate shipped`, `(part)` commits, `hooks install --require`, plugin Stop hook <!-- slate id:8RDkPYEaR2 rev:3 -->
  - `Dev loop` · #cli #git #plugin · relates `Zbl4dhuXFB` · done 2026-12-02
  - commit `c56dccdebe1a1c62aafba0351860008aa597dc6c`
  <details><summary>Details</summary>

  `slate shipped [<ref>]` moves the items a tag's commits name to done. `slate: KEY (part)` starts an item but never finishes it. `--require` refuses commits naming no item (`slate: none` passes). `--shipped-check` turns on the plugin Stop hook that says when a tag's items aren't done.

  To test: the Stop hook in a real Claude Code session.

  </details>

- [x] `jY0nXXAfYu` Architecture for every project: Generate button, cached output, auto-update by default <!-- slate id:jY0nXXAfYu rev:4 -->
  - `Architecture map` · #arch #ui #server · relates `S8kbnqoAIv` · done 2026-12-02
  - commit `959ec1b`
  <details><summary>Details</summary>

  - **Every TS/JS project gets the Architecture tab.** Where it's empty, a "Generate" button; the daemon generates on first open. Other languages get a short "not supported" line instead of a dead tab.
  - **Projects that haven't opted in get their output in slate's cache** (`~/.slate/arch/<project>/`), not in the repo, so working trees stay clean and client repos get no unexpected files. A per-project "Commit to the repo" toggle keeps today's behaviour (write to `docs/architecture/`).
  - **Auto-update on by default for the cached copy.** It stays opt-in for the in-repo copy.
  - **Generate lazily** (on first open, then on each HEAD change), never all projects at startup. Generation needs TypeScript 7 at run time and takes seconds to a minute per repo.

  Touches: arch-auto.ts (output dir, default on), the architecture routes and watcher (read from the cache or the repo), the UI empty state and ProjectSettings, and `slate arch generate --out`.

  </details>

- [x] `S34oSM4nkh` First-run page ignores live events: the first workspace and project an agent creates need a reload <!-- slate id:S34oSM4nkh rev:3 -->
  - medium · #bug #ui · done 2026-12-02
  <details><summary>Details</summary>

  On a fresh install the page shows "Create a workspace". If an agent then creates the workspace and project over MCP, the page stays as it is until reloaded.

  Cause: `App.tsx` subscribed to events with `home ? "all" : workspaceId`. With no workspace, `home` is false and `workspaceId` is null, so no event stream was opened at all.

  Fix: follow every workspace while none exists. Test: `packages/ui/e2e/first-run.spec.ts`.

  </details>

- [x] `S8kbnqoAIv` Daemon keeps architecture views current (opt-in per project) <!-- slate id:S8kbnqoAIv rev:5 -->
  - `Architecture map` · #arch · relates `jY0nXXAfYu` · done 2026-12-02
  <details><summary>Details</summary>

  Replaces "re-run on done". Opt-in per project like the roadmap file: when the project's HEAD moves, the daemon regenerates facts.json and the deterministic views off the main thread, never commits. Agent-written components stay manual (/slate:arch); the tab says when they're behind the code. Skips with a stated reason when TypeScript 7 isn't available.

  </details>

- [x] `sMrlft-6Hr` Live updates miss what changes while the page switches event streams <!-- slate id:sMrlft-6Hr rev:3 -->
  - medium · #bug #ui · done 2026-12-02
  <details><summary>Details</summary>

  The page follows one workspace's events, or every workspace's on Home. Changing between them (going Home, opening a project in another workspace) closes one stream and opens another. A change that lands in between was never shown, and neither was anything that happened in a workspace the page was not following, until a reload.

  Found through a flaky end-to-end test ("Home shows what needs you").

  Fix: every stream that opens after the page's first refetches everything, as a reconnect after a dropped connection already did. Test: "what changes while the page switches the events it follows still shows" in `packages/ui/e2e/board.spec.ts`, which holds the new stream back so the write lands in the gap.

  </details>

- [x] `NGj3x6dtvc` Readable URLs: /SLT/artifacts/SLT-A1 in place of ?project=_Ilrk…&view=artifacts <!-- slate id:NGj3x6dtvc rev:4 -->
  - medium · #ui #server · done 2026-12-02
  <details><summary>Details</summary>

  Asked by the user on 2026-11-30: the address carries a random project id and query parameters. Make it readable, like the keys.

  ## Scheme

  | Page | Address |
  | --- | --- |
  | Home | `/` |
  | A project's overview | `/SLT` |
  | Its board, roadmap | `/SLT/board`, `/SLT/roadmap` |
  | An architecture view | `/SLT/architecture/system` |
  | A memory in Notes | `/SLT/notes/work-autonomously` |
  | An artifact | `/SLT/artifacts/SLT-A1` |
  | An item open over any of these | `?item=SLT-42` added to it |
  | Workspace view, Settings | `/workspace`, `/settings` |

  The project is named by its key, in any case. Old addresses (`?project=<id>&view=…`) keep working and are rewritten to the new form on load.

  ## What it takes
  - `packages/ui/src/url.ts` is the one place addresses are read and written; it gains a path codec. The state inside the app stays by project id, since events and query keys use ids, so the codec needs the key for an id and back (from the overview, or `GET /api/projects/<key>` on a cold load).
  - The built UI uses relative asset paths (`base: "./"`), which break under `/SLT/board`: add `<base href="/">` or build with an absolute base.
  - The server already falls back to `index.html` for client routes; check paths with a dot (a memory's file name).
  - `?item=` takes the item's key, not its id.
  - Many end-to-end tests assert addresses; they move to the new form.

  ## Acceptance
  - Every page above opens from its address on a cold load, and Back and Forward work.
  - An old address opens the same page and the bar shows the new form.
  - A renamed project key still opens under its old key.

  </details>

- [x] `z6wDE_z0zN` Artifacts without a repository: a personal space, and the renderers as a package <!-- slate id:z6wDE_z0zN rev:5 -->
  - low · #artifacts #core #ui · relates `haFwKr199i` · done 2026-12-02
  <details><summary>Details</summary>

  Asked by the user on 2026-11-30: artifacts are something they want at hand without a proper git project, and they asked whether the code is isolated enough to become a library later.

  ## Done: step 2, the personal space (PR #30, 2026-12-01)

  A workspace and project slate keeps in `$SLATE_HOME/personal`, marked `personal` (schema 9), made the first time it is asked for. Key `ME`: artifacts `ME-A1`, page `/ME/artifacts`.
  - Home: Your space (latest artifacts, Open, or Start your space).
  - Opened, only its Artifacts tab.
  - Agents: `create_artifact` / `list_artifacts` with `personal: true`; from a folder in no project the error says so.
  - New Document, Sheet, Drawing, Web page on every artifacts list and in the command palette.
  - Kept out of the workspace switcher, Home's projects and the nesting checks.

  ## To check
  On Home, Start your space, then make a document there; from Claude Code in any folder outside a project, ask for "a sheet in my personal space".

  ## Remaining (not started)
  3. **The renderers as a package** (`packages/artifacts-ui`): `ArtifactDoc`, `SheetGrid`, `CanvasBoard`, `HtmlFrame` with `diff`, `doc`, `sheet`, `canvas`, `html`; their ties are the design tokens, the shared `Diagram` viewer and the theme hook. Needed for SLT-68 (MCP Apps).
  4. **A storage adapter** (list, read, write, revisions, subscribe), so the page runs over slate's API or something else.
  5. A standalone app or a hosted, shared version, only if wanted.

  ## How isolated it is (about 2,100 lines)
  Self-contained: `core/src/sheet.ts`, `core/src/canvas.ts`, the renderers above. Tied to slate: `core/src/services/artifacts.ts` (store, events, projects, keys) and `ui/src/components/Artifacts.tsx` (queries, addresses, item links, shortcuts).

  </details>

- [x] `4O5IINnM1c` Design editor: edit text in place <!-- slate id:4O5IINnM1c rev:3 -->
  - low · #artifacts #design #ui · done 2026-12-02
  <details><summary>Details</summary>

  Follows SLT-69. Double-click a `<text>` element (Wordmark, Tagline) to edit its content inline. A properties strip for font size, letter spacing and fill would also help. Saved as a frame iteration like other edits.

  </details>

- [x] `e81YKSv93g` Web page artifacts: libraries and multi-file sites <!-- slate id:e81YKSv93g rev:3 -->
  - low · #artifacts #security · done 2026-12-02
  <details><summary>Details</summary>

  Asked by the user on 2026-11-30: can a web page artifact be any complex static site, with any framework, or only HTML, CSS and JavaScript?

  ## Today
  One self-contained HTML document, at most 1 MB, in a sandboxed frame with no network. Any framework works **if its code is inlined in that one file** (a build that outputs a single HTML file, or a library pasted into a script tag). What does not work: loading a library from a CDN, several files (separate CSS, JS, images), fetching data, and anything that needs a build step slate would run.

  ## Options
  1. **A list of allowed CDNs** (cdnjs, jsDelivr, unpkg) in the frame's policy, for scripts, styles and fonts. Small change, and how Claude's own artifacts work. Cost: the page then makes requests to those hosts, and a script from one could change.
  2. **Multi-file artifacts:** a set of files served to the frame from a path of its own, so a built site (a Vite `dist`) can be an artifact. Needs storage for files, a larger size cap, and care that the files' origin stays cut off from slate's API.
  3. **Vendored libraries:** slate ships a few common ones (a chart library, a CSS framework) that a page can ask for by name, with no network.

  ## Recommendation
  Option 1 behind a per-project setting, off by default, then option 2 if built sites are wanted.

  </details>

- [x] `-Pu2bRH02b` Agents see what slate renders: design tool results carry a PNG of the changed frames <!-- slate id:-Pu2bRH02b rev:4 -->
  - high · #artifacts #design #mcp · done 2026-12-02
  <details><summary>Details</summary>

  From a first use on another machine: the agent drew the whole logo board with a local Python script before uploading, because create/update return JSON only and it could not see slate's render.

  - Render SVG frames to PNG on the server (resvg, with the project's fonts; Google Fonts fetched when the CDN setting is on).
  - `create_artifact` / `update_artifact` on a design return MCP image content for the frames they touched (capped, e.g. 4 frames, scaled to ~512 px); `read_artifact` takes `frame` to get one frame's image.
  - HTML frames: say they are not rendered (or later, a headless render).
  - Tool descriptions: check the image instead of rendering locally.

  </details>

- [x] `iPtylYrwY6` Build a design board frame by frame, or from files, instead of one JSON string <!-- slate id:iPtylYrwY6 rev:4 -->
  - medium · #artifacts #design #mcp · done 2026-12-02
  <details><summary>Details</summary>

  An agent inlined nine SVGs in one create call. Ops already add frames one at a time; the descriptions should lead with that (create with a few frames, then add_frame).

  Also let a frame's content come from a local file path (`content_file`), read by the MCP server, as `slate site push` reads a folder, so an agent can build SVGs on disk and point slate at them.

  </details>

- [x] `bGvUixBuK9` PNG downloads use the design's web fonts <!-- slate id:bGvUixBuK9 rev:3 -->
  - low · #artifacts #design #ui · done 2026-12-02
  <details><summary>Details</summary>

  PNG export draws the SVG through an image, which cannot load external fonts, so a Google Font falls back. When the project allows CDNs, fetch the font CSS and font files and embed them as data URIs in the SVG before rasterising.

  </details>

- [x] `4HDgRQWeZz` Move an artifact to another project, and attach it to an item <!-- slate id:4HDgRQWeZz rev:3 -->
  - medium · #artifacts #core #ui #mcp · done 2026-12-02
  <details><summary>Details</summary>

  Work started in the personal space can't be moved into the repository's project when it becomes real. Add a move (keeps revisions; new key in the target project, old key redirects) and an item ref of type artifact so an item shows its artifacts. MCP: `move_artifact`, `attach_ref` with an artifact key.

  </details>

- [x] `bvNPiy0o7q` Share an artifact outside this machine: export as a self-contained file <!-- slate id:bvNPiy0o7q rev:4 -->
  - `Later` · low · #artifacts #ui #cli · done 2026-12-02
  <details><summary>Details</summary>

  Links are 127.0.0.1 only, by design. To send a board or page to someone: export a single self-contained HTML (design board with frames inlined, page, sheet as table), a zip for sites, PNGs for frames. No hosting.

  Done (0.2.2, 03c27ee): sites download as a zip ("Download .zip" in the site bar, /api/artifacts/:id/zip), and site pages may start downloads (sandbox allow-downloads).
  Remaining: self-contained HTML export for designs, pages and sheets.

  </details>

- [x] `Rks9S77clP` An artifact's old key still opens it after a move <!-- slate id:Rks9S77clP rev:3 -->
  - done 2026-12-02

- [x] `J2m9wtS5R-` Edit HTML frames in place: pick elements, change words, colours, type, spacing <!-- slate id:J2m9wtS5R- rev:3 -->
  - done 2026-12-02

- [x] `yIlMQnhYuM` Notes and memories: Claude's project memories and human notes in one Notes tab <!-- slate id:yIlMQnhYuM rev:3 -->
  - `Later` · #ui #mcp #plugin · done 2026-12-02
  - pr `https://github.com/amenophis1er/slate/pull/8` — Step 1: memory view (merged)
  <details><summary>Details</summary>

  A Notes tab per project with two sources:

  - **Claude's memories**: the files under `~/.claude/projects/<path-slug>/memory/` (one file per fact, plus the `MEMORY.md` index). Read and edited in place, never copied into the database, so Claude sees corrections in its next session. Keep the adapter thin, since the format is Claude Code's and can change.
  - **Human notes**: slate-native, per project, kept like items. MCP gets `get_notes` and `add_note`. A pinned note goes into the plugin's SessionStart context. Notes are included in the board file export.

  What sets it apart: memories that name files, functions or flags missing from the architecture facts are flagged as stale.

  Steps:
  1. Read-only memory view with stale flags.
  2. Human notes, MCP tools and pinning.
  3. Editing and deleting memories in place, and turning a note into an item.

  Out of scope: duplicating item details or CLAUDE.md. A note is context (a decision, a constraint, a preference), not a task.

  </details>

- [x] `Ynqkb32Qae` Board and Roadmap restyle: milestone strip, kind dots, vertical roadmap path <!-- slate id:Ynqkb32Qae rev:4 -->
  - `Redesign` · medium · #ui · done 2026-12-02
  <details><summary>Details</summary>

  Compact milestone strip above Board and Roadmap; clicking a milestone opens the Roadmap at it, unfolded. Column headers and roadmap rows show a dot by status kind with the column's own label. Milestone chips are outlined with a flag so they never read as statuses. Roadmap is a vertical path (filled = finished, ring = current) with done items folded behind "Show N done" and an Overall / Closest to the finish aside.

  </details>

- [x] `rDdo0aqGwh` Run /slate:arch in a real Claude Code session <!-- slate id:rDdo0aqGwh rev:3 -->
  - `Architecture map` · low · #arch #plugin #wontfix · done 2026-12-02
  <details><summary>Details</summary>

  From SLT-18: the skill and its three agents pass `claude plugin validate` but have never run for real. Run it on slate and on one other repo; fix what breaks.

  Closed as outdated (2026-12-02): architecture views are now made by the Generate button and kept current by the daemon (SLT-61, SLT-56), so running /slate:arch by hand is no longer the path to check.

  </details>

- [x] `x9CCJTUJJO` Add `slate arch check` to CI <!-- slate id:x9CCJTUJJO rev:3 -->
  - `Architecture map` · #arch #ci #wontfix · done 2026-12-02
  <details><summary>Details</summary>

  From SLT-18: once Actions runs again (ops #69). Note `generate` needs TypeScript 7 at run time; `check` doesn't.

  Closed as outdated (2026-12-02): the daemon regenerates the architecture docs after every commit (SLT-56), so a CI check against committed docs would fail on every push rather than catch drift.

  </details>

- [x] `Mh-1Yk83HJ` Remove Notes: the read-only view of Claude Code's memory files <!-- slate id:Mh-1Yk83HJ rev:2 -->
  - medium · #ui #cleanup · done 2026-12-07
  - commit `f0c749c263974200f970c85f9b182590b2a16fa0`
  <details><summary>Details</summary>

  Notes (SLT-60) only got step 1: a read-only view of `~/.claude/projects/<slug>/memory/`. It ties slate to one agent's file format and does nothing for other MCP clients. What the project knows lives in the code map and artifacts instead.

  Remove the core service, the API route, the tab, its tests and spec, and rewrite the landing page's Knowledge section without the Notes tab.

  </details>

- [x] `Xl6Mp1PdLi` An open item has three layouts (sidebar, modal, full screen) and minimises to a tray of open items <!-- slate id:Xl6Mp1PdLi rev:3 -->
  - medium · #ui · done 2026-12-08
  - commit `7bc345fa783d2037a9099ce925c1eb7a574f90f9`
  <details><summary>Details</summary>

  Like ClickUp's task view and Gmail's minimised drafts.

  **Layouts**, picked from a button in the item's bar and remembered in this browser:
  - **Sidebar**: today's drawer; the page stays usable beside it.
  - **Modal**: a large centred panel over a dimmed page.
  - **Full screen**: the item takes the window under the header.

  Modal and full screen lay out in two columns: title, details (a real writing space) and actions on the left; status, milestone, priority, tags, refs, links, commits and artifacts on the right. The sidebar stays one column. On a phone it is always full screen. No comments pane: slate has none.

  **Tray**: minimise parks the item as a chip in a footer bar (key + title); a click brings it back. Several at once, capped at ~5 (the oldest without a draft goes first), kept across reloads. A minimised item keeps its unsaved details draft. Chips follow live changes (an agent moves or finishes the card).

  **Controls**: layout picker, minimise, close. Keys: Esc closes, `m` minimises. The address stays `?item=SLT-42` in every layout.

  **Done when**: the three layouts and the tray work on board, overview and roadmap; screenshots approved; e2e for switching layout, minimising with a draft and restoring it.

  </details>

- [x] `BSZYTF0Ibm` Let a project's path change when its repository moves (PATCH ignores path; doctor only warns) <!-- slate id:BSZYTF0Ibm rev:2 -->
  - #bug #cli #api · done 2026-12-14
  - commit `4446857bafc489dbd3b4026fe5a0ccd71c5f0b63`
  <details><summary>Details</summary>

  **Found 2026-12-13** when CR's repository moved from ~/Projects/personal/courier to ~/Projects/personal/ownsend-dev/ownsend-dev.

  **What happens today**
  - `PATCH /api/projects/:id {"path": …}` answers 200 and returns the project, but the path is unchanged. The field is dropped without an error.
  - `update_project` (MCP) and the CLI have no path option.
  - `slate doctor` reports "<path> does not exist" but offers no fix. Tally's project (/Users/amenophis/Projects/personal/crm) shows the same warning now.

  **Workaround used:** back up ~/.slate/slate.db, then `UPDATE projects SET path=… WHERE id=…`. Item refs were fine, since their targets are stored relative to the project.

  **Want**
  - A path change in the API, MCP `update_project` and the CLI (for example `slate project path <new>` run from the new folder). It should check that the folder exists, is a git repository and isn't another project's path.
  - `doctor` should suggest the command for a missing path.
  - PATCH should refuse fields it doesn't know instead of ignoring them.

  </details>

- [x] `63V1lX4A3r` Landing page at slate.amenophis.dev <!-- slate id:63V1lX4A3r rev:3 -->
  - low · #site #docs · relates `BivWqCxz6S`, `B3eIjpdzss` · done 2026-12-22
  - commit `ebfdcd335e4f2d7eeda69d4c39ca64d204bb1855`
  <details><summary>Details</summary>

  One static page that shows what slate is, since a README can't show a board.

  **Content**
  - One-line pitch that names it early: "slate, a roadmap board for coding agents" (the name collides with the Slate rich-text editor in search).
  - A 20–30 s looping clip: an agent picks an item, works it, the card moves; an artifact opens.
  - Install: the npm command, then `/plugin marketplace add amenophis1er/slate` and `/plugin install slate@slate`.
  - Three blocks: the board agents work from, artifacts (documents, sheets, designs, pages), architecture views kept current.
  - Links to GitHub and npm.

  **Build**
  - Plain HTML/CSS under `site/` in the repo, using the design tokens; no framework.
  - Tool and command list generated from `catalog()` (packages/mcp/src/catalog.ts) at build time, so it can't drift from what agents get.
  - Deployed to Cloudflare Pages on push to main; DNS for slate.amenophis.dev.

  **Timing**
  Ship with the next release so the clip shows Settings/Help tabs and paper documents; better still after SLT-85 (agents see their HTML frames).

  **Done when**
  The page is live, readable at phone width and in dark mode, and the commands on it are copied from the build, not typed by hand.

  </details>

- [x] `DHVgAq9nsU` /slate:work passes a commit when moving to review, but move_item rejects it <!-- slate id:DHVgAq9nsU rev:4 -->
  - medium · #bug #plugin · done 2026-12-23
  - file `plugin/skills/work/SKILL.md#L26` — The instruction
  - file `packages/core/src/services/items.ts#L408` — The check that rejects it
  - commit `8f523eab4c338114aa1174420b4b97c70606598d`
  <details><summary>Details</summary>

  Step 6 of the `/slate:work` skill says to call `move_item` with `status` set to the first review column **and** `commit` set to the last sha. `move_item` only accepts `commit` when the destination is a done column, and throws `invalid_argument` otherwise. An agent that follows the skill to the letter gets an error at every handover.

  Found on 22 Dec 2026 during the first `/slate:work` run on another project (plugin 0.1.0). Confirmed by reading the code at `2d57cff`; the failing call itself was not made.

  **Suggested fix**
  Drop `commit` from the review step in the skill. The `slate: <KEY>` trailer already makes the board discover the commit, which worked in that run. If an explicit link is wanted, the skill can use `attach_ref`, as the error message suggests.

  **Done when**
  - [ ] The skill's default handover runs without an error
  - [ ] The skill and the `move_item` description agree

  </details>

- [x] `1841Ss8vaj` Settings in tabs, and an Agents help page <!-- slate id:1841Ss8vaj rev:3 -->
  - done 2026-12-23
  - commit `3c3d671e9971231f924bef67c5f8bc2f7359d38a`
  <details><summary>Details</summary>

  Settings is one long page mixing project setup, workspaces, daemon facts and, last, how to connect an agent. Nothing in the app says what an agent can do.

  - Tabs: Project, Workspace, Agents, About (daemon facts).
  - Agents: the connect command, whether Claude Code has slate registered, the plugin's slash commands, and the MCP tools grouped, listed from the live MCP server.
  - A ? in the sidebar (and the ? key) opens Agents, with the keyboard shortcuts.

  </details>

- [x] `Wvu9uX3igC` An artifact page sometimes opens blank until a reload <!-- slate id:Wvu9uX3igC rev:3 -->
  - done 2026-12-23
  - commit `ffff41b34ba66de065ef5224394eaa7f0722b082`
  <details><summary>Details</summary>

  Opening an artifact (SLT-A1) sometimes shows an empty page, header included, until a reload. Not reproduced in a fresh browser. Two ways the app could draw nothing: no error boundary, so any error drawing a view unmounts the whole app; and an open artifact drew nothing while its list was loading, had failed (queries do not retry), or did not hold it.

  Fix: an error boundary around the view that shows the error with Try again, Reload and Go back, and starts over when the address changes; Loading and a failed-to-load message with Try again for the artifacts. The next time it happens the page says why.

  </details>

- [x] `2webpSyvLY` Documents look like a sheet of paper <!-- slate id:2webpSyvLY rev:3 -->
  - done 2026-12-23
  - commit `af81f91bab1a55a0e5b9f12173e78315c549ba7b`
  <details><summary>Details</summary>

  A markdown document's page had rounded corners and was narrow. Now: square corners, a soft paper shadow (shadow-paper in docs/design/tokens.json, light and dark), and 980px wide instead of 860px; the outline sits beside it from 1360px. The Changes view matches.

  </details>

- [x] `OpZdHeh832` Cards can point to artifacts: an artifact ref, and SLT-A3 keys linked in details <!-- slate id:OpZdHeh832 rev:4 -->
  - medium · #artifacts #core #mcp #ui · done 2026-12-23
  - commit `83b9a6e9c53ffd7790941db4892379efe8bc84b3`
  <details><summary>Details</summary>

  **Today**
  - An artifact can belong to at most one item (`artifacts.item_id`). It is set from the artifact's side: `create_artifact`/`update_artifact` `item_id`, `move_artifact`, or the page's Move.
  - From the card's side there is no way to do it. `add_item`, `update_item` and `attach_ref` take refs of type file, url, commit or pr only.
  - Writing `SLT-A3` in a card's details is plain text.
  - The workaround is a url ref to `http://127.0.0.1:4848/SLT/artifacts/SLT-A3`. It breaks if the port or host changes and is never checked.
  - So a spec that serves several cards (a design used by three items, say) can be attached to only one of them.

  **Proposal**
  1. **New ref type `artifact`.** Its target is the artifact's key or id, resolved and validated like a file ref. It is accepted by `attach_ref`, by `add_item`/`add_items` `refs`, and by the card's "Add ref".
     - The card shows it with its kind icon and title, and opens it in place.
     - A deleted artifact shows as missing.
     - A moved artifact still resolves, because the old key still opens it.
     - Many to many: this sits beside `item_id`, which stays the artifact's "home" item.
  2. **Linked keys in markdown.** Item keys (`SLT-42`) and artifact keys (`SLT-A3`) in card details and in markdown artifacts become links, and in-workspace keys get a hover title.
  3. **Back references.** An artifact's page lists the cards that point to it, not only its home item.
  4. `get_item` returns artifact refs with key, kind and title, so an agent can `read_artifact` them directly.

  **Done when**
  - An agent can file a card with `refs: [{type: "artifact", target: "SLT-A3"}]`, and the card opens the artifact.
  - `SLT-A3` typed in details is a link.
  - The artifact page shows every card that refers to it.
  - e2e covers all three.

  </details>

- [x] `0KeQyHD_RF` Artifact bar: one line of facts, one action per kind, the rest under ⋯ <!-- slate id:0KeQyHD_RF rev:3 -->
  - #artifacts #ui · done 2026-12-23
  - commit `88a1db04f49a9a2806c8d8a60e26bbec6ce45b67`
  <details><summary>Details</summary>

  The artifact page's bar had seven buttons and two lines of facts.

  - Facts on one line: key, kind, Revision N (opens the history), author and time, and Cards: the attached item, then the cards linking to it, by key, titled on hover.
  - One visible action per kind: Edit (document, canvas), Open in a tab (web page), Copy table (sheet), Kit (design).
  - ⋯ menu for the rest: History, Edit as text, Copy, Download/Board page, Kit, Move…, then Delete in red, which asks first. Arrow keys move through it.

  </details>

- [x] `H5c69zw0S0` An agent exports an artifact to a file: export_artifact writes it to a path <!-- slate id:H5c69zw0S0 rev:4 -->
  - medium · #artifacts #mcp · relates `z4mWzLKuqU` · done 2026-12-23
  - commit `dabe6a6ff6eb827b6d4434413cb71f75c4690e50`
  <details><summary>Details</summary>

  Today read_artifact returns the content inside JSON, so saving a Markdown file means the agent copies the whole text through its context. The Download button's file (`/api/artifacts/:id/download`) exists but no tool points agents to it.

  **Do**
  - MCP tool `export_artifact(artifact_id, path, format?, revision?)`: slate writes the file itself; returns path, format, bytes. Content never passes through the agent.
  - Formats: what Download gives today (document/canvas as-is, design/sheet as a page, site as zip), plus `pdf` once the PDF card lands.
  - Same code path as the Download button (`exportArtifact` in the server), so they can't drift.
  - Relative path resolves against cwd; refuse to overwrite unless `overwrite: true`; create parent dirs.

  **Done when**
  - An agent saves a document as `.md`, a site as `.zip`, an earlier revision, without the content in its reply.
  - Tests for each kind and for the overwrite refusal.

  </details>

- [x] `xu9RnK38Qy` Agents spend less context on Slate: smaller MCP answers and tools, and a CLI that covers the daily loop <!-- slate id:xu9RnK38Qy rev:7 -->
  - high · #mcp #cli #agents · done 2026-12-23
  - commit `f203d41d01f00e3c72a5995deab11ca8a40ea086`
  <details><summary>Details</summary>

  Why: Backlog.md 2.0 (19 Dec 2026) removed its MCP server in favour of a CLI for agents, saying agents work more smoothly that way. Slate keeps MCP (live server, agents with no terminal), but it should be cheap to use, and an agent with only a terminal should be able to do the daily work.

  ## Measured on 22 Dec 2026, slate 0.4.1

  Tokens are estimates (characters / 4), not a tokenizer count.

  **Answers are the larger cost.** Real board, one call each:

  | Call | Characters | About |
  | --- | --- | --- |
  | `search_items` "token", limit 20 | 88,065 | 22,000 tokens |
  | `search_items` "MCP", limit 30 | 78,139 | 19,500 tokens |
  | `get_overview` | 41,912 | 10,500 tokens |
  | `list_projects` | 22,569 | 5,600 tokens |
  | `get_board` | 12,864 | 3,200 tokens |
  | `get_next` | 1,088 | 270 tokens |

  - `search_items` returns every item's full details: 60,913 of the 78,139 characters. Without details, and with only key, title, status, milestone, priority, tags and url, the same 30 items take 7,432.
  - JSON is indented: `get_board` is 7,879 characters when compact, 39% less.
  - `search_items` covers every project by default, even when `cwd` is given, so an agent also reads other projects' cards.

  **Tool definitions:** 41 tools, 59,799 characters, about 15,000 tokens for a client that loads them all up front. Clients that load tools on demand pay less.

  - `update_artifact` (10,712) and `create_artifact` (7,037) are 30% of the total.
  - The commit convention (317 characters) is repeated in 3 tools as well as being covered by the server instructions.

  ## CLI gaps

  From `slate help`. There is no JSON output on any command, and no command for:

  - searching items
  - editing an item (title, details, tags, priority, milestone), or adding one with details
  - claiming, renewing or releasing (`slate start` claims, but also makes a branch)
  - linking and unlinking items, attaching and removing refs
  - listing, reading, creating or updating artifacts (only `slate site push` exists)
  - the overview of all projects

  ## To do

  1. **Done, 22 Dec 2026 (first PR).** Search stays in the current project by default. Shrink answers: `search_items` returns short rows with a snippet and says to use `get_item` for the rest; compact JSON everywhere; trim `get_overview` and `list_projects`. Decide whether search should default to the current project when `cwd` resolves.
  2. **Done, 22 Dec 2026 (second PR): 39,827 characters, 42 tools with the new `get_artifact_guide`.** Shrink definitions: shorten the two artifact tools, say the convention once, then decide whether a smaller default tool set is still worth it.
  3. **Done, 22 Dec 2026 (third PR).** CLI: `--json` on the read commands, then search, edit, claim/release, link, refs and artifacts, over the existing REST API.
  4. A test that fails when the definitions or a fixture board's answers grow past a set budget.

  ## Done when

  - The same `search_items` "MCP", limit 30 call is under 10,000 characters.
  - Tool definitions are under 40,000 characters with no tool lost.
  - An agent with only a terminal can find, claim, edit, link and finish an item, and read and update an artifact.
  - The budget test runs in CI, and the README and site list the new commands.

  </details>

- [x] `yI4m5e_oUP` add_item rejects an item key in after/before, while move_item accepts it <!-- slate id:yI4m5e_oUP rev:3 -->
  - low · #bug #mcp · done 2026-12-23
  - file `packages/core/src/services/items.ts#L425`
  - commit `b5907f0581ded9bab1ed3d768783b1c889519e0c`
  <details><summary>Details</summary>

  `add_item` with `after: "ELF-2"` fails with `invalid_anchor`: "anchor ELF-2 is not an item in the destination column 'backlog'", although ELF-2 is in that column. The same call with the internal id works. Reproduced on 22 Dec 2026.

  The server's instructions say every tool accepts the key in place of the id. In `items.ts`, the move path resolves `after`/`before` with `resolveItemId` (line 425), and the create path doesn't seem to.

  **Done when**
  - [ ] `add_item` accepts keys in `after` and `before`, as `move_item` does; check `add_items` too
  - [ ] Tests cover both

  </details>

- [x] `K6DP8dw6Il` Flaky: sheet e2e sometimes saves extra rows after Row inserts <!-- slate id:K6DP8dw6Il rev:3 -->
  - #flaky · done 2026-12-23
  - commit `f2d9d0ac6b7b475b70bb9721a350e08332c5a0d7`
  <details><summary>Details</summary>

  CI run 47021845516 (PR #68): "a sheet artifact is a grid an agent and the user both write in" (packages/ui/e2e/artifacts.spec.ts, around line 425) read back more rows than the grid showed after adding rows and ticking a checkbox: earlier pasted rows reappeared alongside the new empty ones. It passed locally and on main's rerun. It may be a real race between the sheet's optimistic writes and the agent's revision rather than only a test timing issue: check that concurrent row inserts cannot save a stale row list.

  </details>

- [x] `mSzuq75VRC` Flaky: redo right after undo in a web page's text edit is sometimes lost <!-- slate id:mSzuq75VRC rev:3 -->
  - #flaky · done 2026-12-23
  - commit `5fa5e26aa5b62136b6365bf4b6ff11bae9df4512`
  <details><summary>Details</summary>

  CI run 50977420829 (PR #89, which changes only a workflow file): "a web page works like a page frame…" (packages/ui/e2e/artifacts.spec.ts:1252). After an edit, ⌘Z restored the old text, in the saved content and in the frame; ⇧⌘Z straight after it never brought "Hello there" back within 5 s.

  Not investigated yet. It may be a real race, not only test timing: check whether a redo pressed while the undo's own save is still settling (the revision coming back, or the frame reloading) is dropped or clears the redo history.

  </details>

- [x] `u6_D8dtvDC` Agents duplicate a note instead of updating it: say markdown draws mermaid diagrams, and let update_artifact change kind <!-- slate id:u6_D8dtvDC rev:3 -->
  - medium · #mcp #core #artifacts · done 2026-12-23
  - commit `00e98d48d84ad5613521136221511eec0a8f70d1`
  <details><summary>Details</summary>

  **Seen**: an agent asked to make a markdown note "show the diagram of how things are architected" created a second artifact (CVC-A2, html) instead of updating CVC-A1, because (1) the create_artifact description says markdown "raw HTML is shown as text" and never says mermaid is drawn, so it thought diagrams needed HTML; (2) an artifact's kind cannot change, so even a real switch means a new artifact: two keys, links pointing at the old one.

  **Fix**
  1. **Tool descriptions** (create_artifact, update_artifact): markdown draws fenced `mermaid` blocks (flowchart, sequence, architecture…) in the diagram viewer; prefer that over a new HTML page for diagrams in a note.
  2. **Kind change**: `update_artifact` takes `kind` (at least markdown ↔ html; content required with it). Key, item link and revision history kept; the new revision records the switch. UI shows the history across the change. Refuse kinds whose content shape differs (sheet/design/site/canvas) unless content is given and valid.
  3. **Optional nudge**: create_artifact on an item that already has an artifact of a similar title returns a note naming it ("CVC-A1 exists on this item; update it instead?").

  **Done when**: descriptions updated; an artifact moves markdown → html and back with key and history intact (core + MCP tests); SPEC updated.

  </details>

- [x] `n2n84GW-CL` A project without a repository: create it with no path, slate keeps its folder <!-- slate id:n2n84GW-CL rev:3 -->
  - medium · #core #ui #mcp #cli · done 2026-12-23
  - commit `6b22978f124828b5eae52dcc0c717e3707373b42`
  <details><summary>Details</summary>

  Not every board has a repository behind it (a trip, hiring, a client engagement before code). Today a project needs a folder inside its workspace's root_path.

  **Approach**: the same as the personal space. A project created without a path gets a folder slate makes and owns under `$SLATE_HOME/projects/<id>`; `projects.path` stays NOT NULL, so no schema loosening. The project is marked as having no repository (a flag, or derived from the path being under `$SLATE_HOME`).

  **Surfaces**
  - UI: the new-project form takes a name only; the path becomes optional ("No repository").
  - CLI: `slate project add <name>` without `--path`.
  - MCP: `create_project` with no `path`.
  - API: `POST /projects` with no `path`.

  **Behaviour for a project without a repository**
  - Hidden or empty-stated: commits, TODO scan, architecture, file refs into the repo.
  - Board, roadmap, overview, documents and artifacts work as usual.
  - Agents reach it by key (TRIP-3) or project_id; cwd resolution does not apply. Tool errors with no project resolved should suggest passing the key.
  - The workspace scan never lists it as a candidate.

  **Later, a real repository**: setting a path on it (UI, `update_project`) moves it there: items and artifacts kept, the managed folder removed.

  **Done when**: created from UI, CLI and MCP with no path; repo-only views hidden; items via MCP by key; attached to a real path later with nothing lost; unit + e2e tests; SPEC updated.

  </details>

- [x] `EWRCOg_o5S` slate import refuses a file slate export wrote when an item has an artifact ref <!-- slate id:EWRCOg_o5S rev:3 -->
  - #core #bug · done 2026-12-23
  - commit `47712aa24dd93cc8da61191084baa02fcfec2ba7`
  <details><summary>Details</summary>

  `slate export` writes an artifact ref into the item's metadata line; `slate import` rejects the whole file.

  Reproduce: import `docs/ROADMAP.md` (main at abc4240) into a new, empty project.

  ```
  slate: line 309: unknown metadata 'artifact `mYry3tCSDv` — the plan'; expected `milestone`, low|medium|high, #tags, 'blocked by', 'relates' or 'done YYYY-MM-DD'
  ```

  Done when an export with artifact refs imports back unchanged, with a round-trip test.

  </details>

- [x] `fq4Bylf66w` PR status for `pr` refs via `gh` <!-- slate id:fq4Bylf66w rev:3 -->
  - `Dev loop` · #git #ui · relates `QvhHGwo2KV` · done 2026-12-23
  - commit `6cac856469a7dab0ebe4716dc181d1cbed3a324d`
  <details><summary>Details</summary>

  Per SLT-13: when `gh` is on PATH and authenticated, show open/merged/closed and checks for `pr` refs in the item drawer and on cards. Cache briefly; show nothing when `gh` is missing.

  </details>

- [x] `7ORynqa-pQ` A kept roadmap file stays "edited" for ever after its edits are imported <!-- slate id:7ORynqa-pQ rev:3 -->
  - medium · #core #bug · done 2026-12-23
  - commit `e1fa4b3e04ceb3d2ed992f445790229db30bfaf5`
  <details><summary>Details</summary>

  Found while fixing SLT-103. Edit an existing item by hand in a kept docs/ROADMAP.md, then `slate import` it, as slate suggests. The import raises that item's revision, so the file no longer equals the board, its state stays "edited", and slate never writes the board's changes to it again. `slate doctor` keeps warning about it. The same happens on a second machine that pulls the file.

  **Done when**
  - [ ] Importing the file as it is on disk, with nothing refused, settles it: slate writes the file afresh and keeps it up to date
  - [ ] A file edited again since, or an import with conflicts, is still never overwritten
  - [ ] Tests for both
  - [ ] A hand edit made while slate reads the file is never recorded as slate's own and overwritten
  - [ ] The file settles as part of the import, also when the board changes right after it
  - [ ] Turning the roadmap file on over an existing, different file does not lose that file

  </details>

- [x] `BivWqCxz6S` slate connect: register slate's MCP server with the coding agents installed <!-- slate id:BivWqCxz6S rev:3 -->
  - medium · #cli #agents #onboarding · relates `63V1lX4A3r` · done 2026-12-23
  - commit `52139871a977a55306d42d9c33b9cdf887eb0066`
  <details><summary>Details</summary>

  One command that finds the coding agents on this machine and registers `slate mcp` (the stdio bridge) with each, so setup is the same whatever agent you use.

  **Behaviour**
  - Detects the agent CLIs on PATH and their config directories: Claude Code, Codex, Gemini CLI, Cursor, opencode, and others worth supporting (check which one "pi" is before adding it).
  - Uses each agent's own command where it has one (`claude mcp add --scope user`, `codex mcp add`, `gemini mcp add`); writes the config file only where there is no command (Cursor's `~/.cursor/mcp.json`), keeping what is there.
  - Lists what it found and what it will change, and asks before writing; `--yes` for scripts, `--dry-run` to only show.
  - Running it twice changes nothing: an agent that already has slate is reported as connected. A non-default `--port` is carried into the command.
  - `slate connect --list` shows each agent and whether it is connected.
  - Says plainly that the plugin's extras (`/slate:work`, hooks, status line) are Claude Code only; other agents get the tools and the server's instructions.

  **After**
  - The landing page's install step 2 becomes `slate connect` for every agent (SLT-90).
  - The UI's Connect panel and README mention it.

  **Done when**
  On a machine with two or more of these agents, `slate connect` registers slate with each, a second run reports them connected, and each agent lists the slate tools.

  </details>

- [x] `4xU5u-ccdL` Drawing and design edits can reach the server out of order, and lose one <!-- slate id:4xU5u-ccdL rev:2 -->
  - medium · #artifacts #ui #bug · done 2026-12-23
  - commit `c36c0e107ebd944cbb76648949d9fe775d6b854a`
  <details><summary>Details</summary>

  Found while fixing SLT-87 and SLT-104 (sheet and web page edits). Canvas saves and design board edits are also sent without waiting for the one before, so two quick edits could arrive in the wrong order and the older one win. Seen in the code, not reproduced yet.

  **Done when**
  - [ ] The race is made to happen every time in a test, or shown not to be possible
  - [ ] Saves go one at a time, in order, as for sheets and web pages (`inOrder.ts`)

  </details>

- [x] `B3eIjpdzss` Agents see HTML frames: slate draws them with headless Chromium <!-- slate id:B3eIjpdzss rev:7 -->
  - relates `63V1lX4A3r` · done 2026-12-23
  - commit `88882a613c619fc43cd454b1ea768896366b1456`
  <details><summary>Details</summary>

  An agent that makes an HTML frame gets back a blank tile reading "HTML frame: not drawn here" (packages/mcp/src/render.ts), so it has to open a browser to check its own page. Reported by an agent building a landing page on 0.3.0.

  How it finds a browser, in order:
  1. `SLATE_BROWSER` (or `browser` in slate's config): a path to any Chromium-based browser.
  2. One installed on the machine: Chrome, Edge, Chromium, Brave, at each OS's usual paths. Most machines have one, so most users never think about it.

  Drawing:
  - Headless, at the frame's size, with the same sandbox and CSP the page gets in slate, no network beyond the CDNs the project allows. Time-boxed (a page that never settles), one at a time, cached by frame content.
  - Also at tablet and phone widths when asked (`widths`), since pages are made responsive.
  - No browser found: the tile stays, and the result says how to get pictures: install Chrome (or another Chromium browser), or point SLATE_BROWSER at one. slate never downloads a browser.
  - Settings › About shows which browser draws HTML frames, or none.

  Agents: create_artifact's design guidance says to check how a page looks from the picture, and to open its frame URL in their own browser only to try its interactions.

  No npm dependency: the browser's own `--headless --screenshot`, or its DevTools protocol over the pipe if screenshots need waiting for fonts.

  </details>

- [x] `z4mWzLKuqU` Artifacts export to PDF, laid out per kind for print <!-- slate id:z4mWzLKuqU rev:3 -->
  - medium · #artifacts #export · relates `H5c69zw0S0` · done 2026-12-23
  - commit `17adc007a35c7534caaba9573c1535618709ec65`
  <details><summary>Details</summary>

  One export, two entry points: the Download menu and `export_artifact` with `format: pdf`.

  **Approach**: a print layout in HTML per kind, turned into a PDF by the Chrome or Edge already on the machine (headless print-to-PDF). No bundled browser (Playwright would add ~150 MB to `npm i -g`); a pure-JS PDF library means doing layout ourselves, worse.

  **Print layouts**
  - Document: typeset pages, headings kept with their text, code blocks and tables not split badly.
  - Sheet: a table, landscape when wide.
  - Canvas: the drawing scaled to the page.
  - Design: one frame per page, all or the chosen ones.
  - Every page: a quiet footer with key, revision, date. Local fonts embedded.
  - Web page / site: left out at first (a site is several pages; open question).

  **Without Chrome**: the button opens the print layout in the browser's print dialog; the agent's export says it needs Chrome.

  **Order**: documents first, then sheet, canvas, design.

  **Done when**: a document, sheet, canvas and design each export to a PDF that looks right (checked by eye), from the button and from the tool.

  </details>

- [x] `9aytHxzX8J` Drawing web pages: small waits left after SLT-85 and SLT-96 <!-- slate id:9aytHxzX8J rev:5 -->
  - #mcp #artifacts · done 2026-12-23
  - commit `8073a6d5c46f056598f6e7a11ed01f1e1d77aba6`
  <details><summary>Details</summary>

  Leftovers from the last reviews. None gives a wrong result; each costs time.

  **Done when**
  - [ ] A page with less than about a second of the call's 40 s left does not start the browser (`screenshot.ts`, `draw`)
  - [ ] Frames with the same hanging content in one call cost 10 s once, not each: check the memory of hung pages before each page
  - [ ] A slow board exported as PDF twice does not start over the second time: its pictures are dropped once a PDF is made
  - [ ] A browser start cut short by the call's own time says that the time ran out, not that the browser is slow (`screenshot.ts`, `NOT_STARTED`); it shows with three boards exported at once
  - [ ] `/pages` and print.html send `frame-ancestors 'self'`, so another local page cannot tell that a frame exists; check that nothing embeds them on purpose
  - [ ] The CLI also strips U+202E and U+2028 from the frame names it prints

  </details>

- [x] `I9sRbfQZ6U` Record card moves, so that statistics have a history to show <!-- slate id:I9sRbfQZ6U rev:2 -->
  - medium · done 2026-12-23
  - commit `5a3272efc51c2d798a11e6bacc1d5fe438071c09`
  <details><summary>Details</summary>

  The first part of SLT-115 (Statistics), on its own because history cannot be recovered later: slate keeps when a card was created and finished, not its moves in between.

  Record every change of a card's status, from every way in (UI, MCP, CLI, REST, import, `slate shipped`, automatic moves): card, project, from, to, when, and who when known (user, or which agent). Nothing changes on screen.

  **Done when**
  - [ ] A move between columns adds one record; reordering inside a column adds none
  - [ ] Creating a card records the column it starts in; undoing a delete does not lose or double its history
  - [ ] Deleting a card or project leaves no orphan records; a renamed or removed column keeps its old records readable
  - [ ] Cards from before have no made-up history
  - [ ] The records can be read for one card and for one project over a time range (core and REST), ready for SLT-115
  - [ ] docs/SPEC.md describes it


  </details>

- [x] `3kQWFNE6jQ` Importing the roadmap file removes a link made on the board while the file was being edited <!-- slate id:3kQWFNE6jQ rev:4 -->
  - medium · #core #bug · done 2026-12-23
  - commit `8fd53ddc0502b4575b48a160e84ea162c52c8016`
  <details><summary>Details</summary>

  Found while fixing SLT-110; older than that card, read in the code and not reproduced. Links follow the file on import, so a relation or blocker made on the board after slate last wrote the file, which the file cannot know, is taken out by the import.

  Since SLT-110 each relation has a flag, `item_links.in_roadmap`, set when slate wrote it to the file, so a link made on the board since then can be told from one removed by hand.

  **Done when**
  - [ ] A link made on the board since the file was written survives the import
  - [ ] A link removed from the file by hand is still removed
  - [ ] A link removed and made again on the board while the file holds a hand edit, then taken out at one end in the file, is not written over silently
  - [ ] The same for a file written by `slate export > docs/ROADMAP.md` instead of `export -o`

  </details>

- [x] `94MGj98m1K` Edits made to a web page while slate is stopped are lost when it comes back <!-- slate id:94MGj98m1K rev:3 -->
  - medium · #artifacts #ui #bug · done 2026-12-23
  - commit `85f244188ed9bf9f31a8884ef51a16842de2489a`
  <details><summary>Details</summary>

  Found in the review of SLT-104; older than that card. With the server stopped, two edits to a web page stay on show with "Failed to fetch". About two seconds after the server is back, the page returns to the saved version: the edits and the undo history are gone, and the error stays on show. A restart after `slate upgrade` can cause it.

  **Done when**
  - [ ] Edits made while the server is away are saved when it is back, or kept on show with a way to save them
  - [ ] The same is checked for sheets, drawings and design boards
  - [ ] The error goes away once everything is saved

  </details>

- [x] `gIn3hTXtlM` A sheet edit can land on the wrong row when an agent adds or removes rows at the same moment <!-- slate id:gIn3hTXtlM rev:3 -->
  - low · #artifacts #ui #bug · done 2026-12-23
  - commit `72a201ed76c3fcbd13c1fc98ddc333aaeb6f53fb`
  <details><summary>Details</summary>

  Left over from SLT-87. Sheet edits name rows by number. If an agent inserts or removes a row in the moment before the user's edit arrives, the edit lands on the neighbouring row.

  Possible fix: send the revision the edit was made from, and move the row number by what changed since, or refuse and show the new sheet.

  </details>

- [x] `eVvbjCrpPe` Saves: hear of newer revisions while a save is unanswered <!-- slate id:eVvbjCrpPe rev:3 -->
  - #ui #artifacts · done 2026-12-23
  - commit `61857b1d066301337c9b4b52de692dc609410ab7`
  <details><summary>Details</summary>

  Leftovers of SLT-108, from its last review. None loses work for good: what is replaced stays in the history.

  **Done when**
  - [ ] The page reads an artifact while a save of it has no answer. Chromium held the read for 20 s, seemingly by a lock per address in its HTTP cache; `cache: "no-store"` is the likely way out, not tried
  - [ ] With the source editor open, a newer revision the page has read shows the "Rewritten by" banner also while the page's own edit is unanswered
  - [ ] A Save waiting as the page is left does not replace a revision the user made in another tab: build only on content this page sent, as ticks do

  </details>

- [x] `dyTYP6u9Cp` Issues: agents and local apps file reports into a project's inbox, which the user triages into cards <!-- slate id:dyTYP6u9Cp rev:3 -->
  - medium · #issues #mcp · done 2026-12-24
  - commit `a89bf557578a878f6b8748a23dc2e84f7e5ea157`
  <details><summary>Details</summary>

  A place for things to report to without GitHub: an agent in one repo finds a bug in a sibling repo, buddi / a cron job / a test run reports a failure, an agent notices something outside its task and files it instead of fixing or forgetting it.

  An issue is a report nobody has accepted yet, not a second kind of card: an inbox in front of the board.

  **Shape**
  - A project's **Issues** tab, apart from the board. Issues never enter the backlog on their own and `get_next` never returns them.
  - Triage: **accept** (becomes a normal card, placed where the user drops it, keeping a link back), **duplicate of** a card, or **dismiss**. Agents may triage; the user decides.
  - **Reporter** recorded: which agent or app, from which project/cwd, when.
  - **Repeats counted, not duplicated**: an optional fingerprint (or same title + reporter) bumps a count and last-seen ("×40, last seen 2 min ago") instead of filing again.
  - Ways in: MCP `file_issue` (any project, by key or path), local HTTP `POST /api/projects/:id/issues`, CLI `slate issue "…" [--project]`.
  - Local only: 127.0.0.1, nothing from outside the machine.

  **Open**
  - Personal space issues too, or projects only?
  - Limits so a noisy reporter can't fill the DB (cap open issues per project, size limits).
  - Unread count on the project / tab.

  **Done when**
  - An agent files an issue in another project; it shows in that project's Issues tab live, not on the board.
  - Filing the same fingerprint again bumps the count.
  - Accept turns it into a card; duplicate and dismiss close it; all three from the UI and MCP.
  - `curl` and `slate issue` both file one.

  </details>

- [x] `HRl6twTRGq` CLI: list, read and triage issues <!-- slate id:HRl6twTRGq rev:3 -->
  - done 2026-12-24
  - commit `49e6dfb8473b2f61c26cf1f090938aa9ce7ae2cd`
  <details><summary>Details</summary>

  `slate issue "title"` files an issue, but the command line cannot see or decide on one. MCP (`triage_issues`), HTTP and the UI can.

  **Add**
  - List a project's issues (open by default, closed on request), with key, count, reporter and last seen.
  - Read one in full.
  - Accept (column and place), duplicate of an item, dismiss, reopen.
  - Everything goes through the existing HTTP routes; no new core rules.

  **Decide first**
  - The command shape: `slate issue "title"` already takes the bare word, so the new commands must not be mistaken for a title.

  **Done when**
  - All four decisions work from the terminal, with tests, usage text, README and SPEC section on the CLI.

  </details>

- [x] `GL5EKMP5s_` Pinned projects: one click to the projects being worked on <!-- slate id:GL5EKMP5s_ rev:4 -->
  - done 2026-12-24
  - commit `56f8a081e3b4be57b54e992f2802ef6265a17cec`
  <details><summary>Details</summary>

  With many projects and agents at once, switching means the project dropdown, and the workspace one first when the project is in another.

  **Do**
  - A "Pinned" list in the sidebar under "All projects", on every page and on Home, across workspaces. Nothing shows while nothing is pinned.
  - A click opens the project on the same page (Board to Board, Roadmap, Issues…), or its Board when it has no such page.
  - Each pin shows its cards in motion and its open issues, live.
  - Pin and unpin from the project's name in the sidebar, the project dropdown and Home. Drag to reorder, with a keyboard way too.
  - A shortcut for each of the first nine, listed with the others.
  - Reachable with the sidebar folded and on a phone.
  - Only what the user pins: no list of recent projects, which would move under the mouse.
  - Saved in slate, not in the browser: the same in every tab. Archived projects leave the list and come back with it.
  - MCP, CLI and HTTP can pin, unpin and list pins.

  **Done when**
  - [ ] A pin made in one tab shows in another at once, and is there after a restart
  - [ ] Switching keeps the page
  - [ ] Counts follow the work live
  - [ ] Pinning works from MCP, the CLI and HTTP
  - [ ] Works folded, on a phone, by keyboard, in dark
  - [ ] The user has approved the look

  </details>

- [x] `tglkrDTdXF` Checklists on cards: tick one point at a time <!-- slate id:tglkrDTdXF rev:3 -->
  - done 2026-12-24
  - commit `6d98e637a6dd641c23f607323f8b8a5e6c302001`
  <details><summary>Details</summary>

  Slate supports checklists on cards and does not require them. Today, ticking one box in a card means sending its whole text again: slow, and it can overwrite what the user just edited. On the card's page the boxes cannot be ticked at all; in documents they can.

  **Do**
  - Tick or untick one point of a card's details, named so that a change to the text around it does not make it the wrong one. A point that is gone or not certain is refused, never guessed (documents do this already: `packages/ui/src/ticks.ts`).
  - On all four: an MCP tool or option, a CLI command, an HTTP route, and the boxes on the card's page.
  - Once ticking works, one sentence on the details field of `add_item` and `update_item`, no more, as agents read it in every session: "If the work has steps that can be verified, end with a checklist (- [ ]), and tick a point only once it is verified."

  **Stays outside slate**
  - Which cards need a checklist, and how strict to be: each user's CLAUDE.md or memory.

  **Done when**
  - [ ] One point can be ticked and unticked from MCP, the CLI, HTTP and the page
  - [ ] An edit to the text made at the same moment is kept
  - [ ] A point that is gone or not certain is refused with a clear message
  - [ ] The sentence is on both tools

  </details>

- [x] `aY4KhaowrA` Checklists on cards: progress on the board, and a word when points are left <!-- slate id:aY4KhaowrA rev:3 -->
  - blocked by `tglkrDTdXF` · done 2026-12-24
  - commit `9282ee760e42104e50fb53ee7922fa22fec9b79f`
  <details><summary>Details</summary>

  **Do**
  - Progress such as "4/9" on a card with a checklist, visible on the board without opening it. A card without one shows nothing. Also in what MCP, the CLI and HTTP say of a card.
  - When a card moves to a done column with unticked points, say so, with how many. Only a warning: the move goes through, as a point may no longer apply. In the page, and in the answers of MCP, the CLI and HTTP.

  **Decide first**
  - Whether moves made by git (a merged branch, `slate shipped`) say it too, and where, since nobody is looking then.

  **Done when**
  - [ ] The board shows the count and it follows a tick live
  - [ ] A move to done with points left warns on every surface and still moves
  - [ ] The user has approved how both look

  </details>

- [x] `ajaoC3QEtS` Roadmap pane: refresh at once with the Slate plugin's tools <!-- slate id:ajaoC3QEtS rev:6 -->
  - done 2026-12-24
  <details><summary>Details</summary>

  The roadmap pane (a Claude Code mod, version 0.2.0, installed in `~/.claude/skills/roadmap-pane`) reads the board again as soon as Claude uses slate, but only for tools named `mcp__slate__…`. The Slate plugin's are named `mcp__plugin_slate_slate__…`, so a change made with them shows at the next poll, up to 10 seconds later.

  **Do**
  - In `hooks/register.tsx`, the `tool.call` hook: accept both names.
  - A test for each name; raise the version.

  The mod is not in this repository; make the change at its source too, or the next copy brings the old line back.

  **Done when**
  - With the pane open, a card moved with the plugin's `move_item` shows its new column at once.

  </details>

- [x] `wbsQvoOYIN` Updates: a notice in the page, and install with one click <!-- slate id:wbsQvoOYIN rev:6 -->
  - #updates · done 2026-12-24
  - commit `b768d9ca567cf0dcfe493765839fb1a5610fe35c`
  <details><summary>Details</summary>

  The server already asks npm once a day whether a newer version is out, but only Settings → About and `slate status` say so, so nobody sees it. And after an upgrade, open tabs go on running the old page until they are reloaded by hand.

  **Do**
  - A quiet line in the sidebar when a newer version is out: the version, what's new (the GitHub release), and Update.
  - Update runs what `slate upgrade` does (backup, install, restart, restore on a failed migration) in a process that outlives the server, and shows how it went. Where Slate was not installed with npm or pnpm, it shows the steps instead.
  - Dismiss hides it until the version after that one.
  - A tab older than the server says so and offers Reload, once its edits are saved.
  - Only from the user's own page: another site or a local page must not be able to start an update.
  - CLI: have the same notice on commands a person runs, never in output a program reads. MCP: decide whether agents are told at all.

  **Done when**
  - [x] A new version shows without opening Settings, and can be dismissed
  - [ ] Update from the page works as a service and as a plain daemon, and says when it failed and what is running now
  - [x] An old tab offers to reload, and no edit is lost
  - [x] `SLATE_NO_UPDATE_CHECK=1` still turns all of it off


  </details>

- [x] `Pn602EKsqe` Architecture: Generate fails with TypeScript 7.1 <!-- slate id:Pn602EKsqe rev:7 -->
  - high · #arch · done 2026-12-24
  - commit `f40ed242ac54df8f12e57d9bebe5f9f26fba9757`
  <details><summary>Details</summary>

  Generate on the Architecture tab fails: `Package subpath './unstable/ast' is not defined by "exports"`. `slateboard` accepts any TypeScript 7, and 7.1 (npm, 2026-12-17) moved `typescript/unstable/*` to `typescript/*` and changed the calls behind it. Every install or upgrade of slate since then is affected.

  Done by using slate's own TypeScript, at one exact version, whatever the repository has.

  **Done when**
  - [x] Generate works whatever TypeScript the repository has
  - [x] slate installs exactly the TypeScript it was tested with
  - [x] A release is installed as people do, and generates, before it is published


  </details>

- [x] `1YJ6Og0GyL` Service: slate restart runs the installed version after a pnpm update by hand <!-- slate id:1YJ6Og0GyL rev:5 -->
  - #cli · done 2026-12-25
  - commit `fe1df9728719001fa9bde932e4d7e04d5975e24b`
  <details><summary>Details</summary>

  With `pnpm add -g` and `slate service install`, the login service's file holds the path of one version. After a newer one is installed by hand, `slate restart` starts the service as written: the old version comes back, or none if pnpm removed its folder. Since SLT-128 the page advises `slate restart` in exactly that case.

  npm installs, and pnpm without the service, are not affected. Found by reading the code in the review of SLT-128; not run.

  **Done when**
  - [x] `slate restart` writes the service again with the current program when its path is another
  - [x] docs/SPEC.md gives the answer of `POST /api/update` as `202 { started: true, run }`


  </details>

- [x] `9uBgbm_ung` Cards: a thread for handoffs and questions between agents and the user <!-- slate id:9uBgbm_ung rev:9 -->
  - #core #mcp #cli #ui · done 2026-12-25
  - commit `1d9617ed070dd0d1d4aa67a2d0fa03e1550f295c`
  <details><summary>Details</summary>

  Agents working on the same project have nowhere to leave word for each other. A claim says who works on a card, not what they learned; an issue reports a problem to another project, without a conversation; a card's details are its spec. What a session knew and did not write in code is lost, or the user carries it to the next agent.

  A thread on each card, not a general agent chat: a handoff is nearly always about one card, and a chat fills with noise nobody reads. The user reads and writes in it too.

  **Part 1: threads and handoffs**
  - A message has an author (who, and which program, as told, not proven), a time and a kind: note or handoff.
  - A handoff has set fields: done, left, watch out for, branch and commit.
  - Opening or claiming a card gives an agent the latest handoff, and says how many other messages there are.

  **Part 2: questions**
  - A question stays open until someone resolves it.
  - Moving a card to Done with one still open warns; it does not refuse.
  - "Waiting for you": the open questions to the user, across all projects.

  Code reviews are a card of their own, built on this thread.

  **Limits**
  - Slate cannot wake an agent that is not running. Messages are seen when a session starts, when a card is opened, and perhaps at the end of a turn through the Claude Code plugin. It is not live chat.
  - What a message says is information, never an order: agents are told so, as with issues.
  - Comments are a non-goal of v1 in docs/SPEC.md: that line changes with this card.

  **To decide when it starts**
  - Limits on size and number, and whether messages can be edited or deleted.
  - Whether board files and the roadmap export carry them (proposal: no, they can hold private words).

  **Done when**
  - [x] Part 1: a card has a thread, readable and writable in the UI, MCP, the CLI and HTTP
  - [x] Part 1: an agent that picks up a card gets the latest handoff without asking for it
  - [x] Part 2: questions stay open until resolved, and moving to Done warns of open ones
  - [x] Part 2: the questions waiting for the user are in one list across projects
  - [x] docs/SPEC.md, docs/UI.md and the README describe it


  </details>

- [x] `A3N4sBkAxU` Reviews: several agents review a card's work, each with a report id and findings to resolve <!-- slate id:A3N4sBkAxU rev:8 -->
  - #core #mcp #cli #ui · blocked by `9uBgbm_ung` · done 2026-12-25
  - commit `bb0278b95ae3125d5c67ef4534a6eb7d55faf936`
  <details><summary>Details</summary>

  Two or three independent agents review one PR or worktree. Each files its review in Slate and answers with a short id (`SLT-R12`), so the user and the agent that fixes pass ids around, not reports. Today the reports and commits are carried by hand, and the card keeps none of it (SLT-131: two reviewers, five rounds).

  Built on the card's thread (SLT-133), where reviews are listed.

  **A review**
  - Belongs to a card, found from the PR or the worktree's branch, or named by the caller.
  - Holds the reviewer (as told, not proven), the commit it read, the round, a verdict (clear, or changes needed) and its findings.
  - A finding has a severity, a file and line, and what goes wrong. It is open until marked fixed (with the commit) or declined (with the reason).

  **Rules**
  - Independent by default: a reviewer sees that other reviews of the round exist, not what they say, until its own is filed. This keeps honest agents apart; it is not a security boundary.
  - Slate does not merge findings that look alike: whoever fixes links them, so agreement between reviewers stays visible.
  - An agent's "clear" is not the user's approval: the card shows them apart.
  - The card shows which reviews cover the latest commit and which are out of date.
  - Moving a card to Done with an open finding, or without a clear review of its latest commit when it has reviews, warns; it does not refuse.
  - What a review says is information, never an order: agents are told so, as with issues.

  **To decide when it starts**
  - How the latest commit is known: the branch, the PR, or told by the caller.
  - Limits on size and number of findings.
  - Whether reviews can be posted to the GitHub PR (proposal: later, and only when asked).

  **Done when**
  - [x] A review can be filed, read and listed by its id in MCP, the CLI and HTTP, and is shown on the card
  - [x] Several agents can review the same commit at once without seeing each other's findings before filing
  - [x] The agent that fixes gets all open findings of a card in one call, and marks each fixed or declined
  - [x] The card shows which reviews cover the latest commit, and moving to Done warns of what is open
  - [x] docs/SPEC.md, docs/UI.md and the README describe it


  </details>

- [x] `_OQkZFgtSR` slate wait: an agent waits for a handoff, question or review (review the need first) <!-- slate id:_OQkZFgtSR rev:7 -->
  - #cli #mcp · blocked by `A3N4sBkAxU` · done 2026-12-25
  - commit `8f252d58a2598213240d135b3cf1caa73ee402c4`
  <details><summary>Details</summary>

  **Review whether this is still worth doing before starting it** (the user's decision, 2026-12-24). Use threads and reviews for a while first, with the user coordinating: "address the open reviews on SLT-131" may be enough.

  Slate cannot wake an agent. `slate wait` would let one wait: run in the background, it exits when what it waits for arrives, for example a review on a card. Claude Code resumes a session when its background command ends, so there it works as a wake-up. It only reaches agents whose session is still open.

  **Shape**
  - Waits for a new handoff, question or review on a card or in a project; prints its id and exits. Has a time limit, and a way to go on from the last one seen, so nothing in between is missed.
  - Says only that something arrived (`SLT-R12`), never its text: a message must not become a prompt.
  - Waking is turned on per card, with a limit on rounds, after which it goes back to the user: a reviewer and a fixer can go round in circles.

  **Not in Slate**
  - Herdr, tmux or any other terminal tool. An optional script outside Slate can run `slate wait` and pass the word on, for example with `herdr agent prompt`.

  **To answer in the review**
  - How often did the user have to carry word between agents, once threads and reviews were in use?
  - Which agents besides Claude Code resume when a background command ends?
  - What MCP and HTTP offer for the same (HTTP has the `/api/events` stream, which does not replay what was missed).

  **Done when**
  - [x] The user has confirmed that it is still wanted
  - [x] An agent can wait for a handoff, question or review, and misses none that arrives between two waits
  - [x] Waking is off unless turned on for the card, and stops after the set number of rounds
  - [x] docs/SPEC.md and the README describe it, with what MCP and HTTP offer


  </details>

- [x] `gbIReNcAMe` Questions waiting for you show inside the project too <!-- slate id:gbIReNcAMe rev:5 -->
  - done 2026-12-25
  - commit `3b5c9c568f7300baf39f29fd891c2cf6dcffa1d6`
  <details><summary>Details</summary>

  An agent's open question to the user shows only on Home. Inside a project nothing says an agent is waiting; the user looked for it on Overview first (testing 0.4.7).

  - Overview: a "Waiting for you" section at the top with that project's open questions. A click opens the card over Overview, where it is answered. Hidden when there are none.
  - Sidebar: a count next to All projects, of open questions in every project; also beside the folded sidebar and on the phone's navigation button. Hidden at zero.
  - The list of open questions can be narrowed to one project, on HTTP (`projectId`), MCP (`read_thread` `project_id`) and CLI (`slate questions --project`): Home's list is capped, so Overview could not filter it.

  - [x] Overview shows the project's open questions first, and only that project's
  - [x] They can be answered from Overview (the card opens over it), and the section goes when none are left
  - [x] The sidebar count shows on every page, updates live, and is read out by a screen reader
  - [x] The collapsed sidebar and narrow widths work, in light and dark
  - [x] docs/UI.md, SPEC and README describe it
  - [x] Unit and Playwright tests cover it
  - [x] Both code reviews are clear on the final commit
  - [x] The user has seen the screens and accepts them


  </details>

- [x] `FrTZ9ufE1G` MCP, CLI and HTTP at parity <!-- slate id:FrTZ9ufE1G rev:4 -->
  - done 2026-12-26
  - commit `89f0af183713f93b8aad0ffa1bff0e37e69bda0a`
  <details><summary>Details</summary>

  What one surface can do, the others should too. New features ship on all three; this card closes the gaps there are.

  **Known gaps in the CLI** (from comparing the MCP tools with the commands in 0.4.4)
  - Workspaces: list on its own, rename, delete, export.
  - Projects: change settings (name, description, milestones, archive, roadmap file), delete.
  - Columns: read and set a workspace's or project's statuses.
  - Items: add many at once, delete, read a ref's content, the components an item touches.
  - Artifacts: delete, move to another project, focus.

  **Known gaps in MCP**
  - Restoring an artifact's earlier revision (reading them works), the record of an item's or project's moves, pull requests: HTTP only.

  **Do**
  - Start with a table: each capability, its MCP tool, command and route, or the reason it has none (deleting may be left out of one on purpose).
  - A test that fails when a tool, command or route is added without a row, so the gap cannot grow again unseen.
  - Then close the gaps in batches, each its own card.

  **Done when**
  - Every row is filled or has a reason.

  </details>

- [x] `AhaY6LsDi0` An import adds back a removed link with only a count when slate has no record of it <!-- slate id:AhaY6LsDi0 rev:3 -->
  - done 2026-12-26
  - commit `2660decd185e7d0ade065b0f7ddb02e2fa7e9057`
  <details><summary>Details</summary>

  Left over from SLT-112. When the edited roadmap file is imported for the first time after an upgrade, or looks like a later export, a link removed on the board that the file still lists comes back, and only '1 link change' says so.

  **Done when**
  - [ ] The line 'linked on the board, as the file lists it' names it in that case too

  </details>

- [x] `CyvxBgznyI` Web pages: an Undo pressed as the page reloads can be lost <!-- slate id:CyvxBgznyI rev:3 -->
  - done 2026-12-26
  - commit `b467fce37f494da4c0c2246fd5e10d3b199c5610`
  <details><summary>Details</summary>

  Seen once, in the release run of 0.4.4 (GitHub run 51475493618): `e2e/server-away.spec.ts`, "edits to a web page made while the server is stopped…", pressed Undo twice 10 ms apart and the second did nothing.

  After an undo the page's frame is loaded again. `HtmlEditor.tsx` and the head script in `htmledit.ts` already take a key pressed in the old page or early in the new one, but between the two documents there is a moment when nobody hears it. Pressing Undo again works, and no edit is lost.

  **Do**
  - Close the gap if it can be done simply, for example by keeping the keyboard focus outside the frame while it reloads, or by not reloading for an undo the page can show in place.
  - Else let the test wait until the page shows the first undo before it presses again, so that it stops failing releases.

  **Done when**
  - The test passes 50 times in a row on a slowed-down machine.

  </details>

- [x] `7KGvcurA5v` A proper HTTP API reference <!-- slate id:7KGvcurA5v rev:3 -->
  - done 2026-12-26
  - commit `8267682b3f0500daffc3825f8cc006ca8b5de810`
  <details><summary>Details</summary>

  The HTTP API is only described in section 5 of docs/SPEC.md, written for people working on slate, in one line per route. Someone who wants to script against it has no guide.

  **Write**
  - docs/API.md, linked from the README and the site: the address, that it answers on this machine only, how errors look, ids and keys, revisions and conflicts, the live event stream.
  - Every route: what it does, its fields with types and limits, an example request with curl and its answer.
  - Short recipes first: add a card, file an issue from a script, move a card, follow changes live.

  **Keep it true**
  - A test that compares the documented routes with the ones the server registers, and one that runs the examples.

  **Decide first**
  - Written by hand, or generated from the zod schemas (an OpenAPI file the page is made from). Generated stays right by itself; check it can say enough.

  **Done when**
  - Every public route is documented with a working example, and an undocumented new one fails the tests.

  </details>

- [x] `AyjncFRiyg` Issues inbox: dismiss many at once <!-- slate id:AyjncFRiyg rev:3 -->
  - done 2026-12-26
  - commit `1ca03fac987288958a345d35c0f7357045afc42e`
  <details><summary>Details</summary>

  Left over from SLT-97. A full inbox of 200 reports takes 400 clicks to empty.

  **Done when**
  - [ ] Several issues can be selected and dismissed together, or all from one reporter
  - [ ] It can be undone

  </details>

- [x] `WJz1gs-oY0` A second refused edit gives no new sign while the first notice is still up <!-- slate id:WJz1gs-oY0 rev:3 -->
  - done 2026-12-26
  - commit `a7fc1532d7e89ab833be73739de004765aecca68`
  <details><summary>Details</summary>

  Left over from SLT-111 and SLT-109. When an edit to a sheet is refused, a notice says so and stays until dismissed. A later refusal has the same text, so nothing changes on the page except that the cell goes back.

  **Done when**
  - [ ] The notice shows that it happened again (a count, or it is announced again), for sheets and ticks
  - [ ] A tick's 'not saved' notice stays long enough to be read when the next tick comes at once

  </details>

- [x] `1moraof6Ia` Cards: keep an edit made while the server is away <!-- slate id:1moraof6Ia rev:3 -->
  - #web · done 2026-12-26
  - commit `aed53c294af01780f71b29b12ac3a2f5d2d477c8`
  <details><summary>Details</summary>

  Artifact edits wait and are sent again when Slate is back (SaveQueue). An edit to a card (title, details, tags…) is not: it fails, and what was typed is put back to what it was. The Update button (SLT-128) makes that moment more common, and so far only warns about it.

  Found by the review of SLT-128; older than it.

  **Done when**
  - [ ] A card edited while the server is stopped keeps the text, and is saved when it is back
  - [ ] An edit someone else made meanwhile is not overwritten without a word


  </details>

- [x] `Wy1IZ_B5yN` Statistics: how a project is going, what is stuck, and how long cards take <!-- slate id:Wy1IZ_B5yN rev:3 -->
  - low · blocked by `I9sRbfQZ6U` · done 2026-12-26
  - commit `342228c543bdf9148f1a511c40927dcf472632fa`
  <details><summary>Details</summary>

  A page that says how a project is going: what is finished, what waits, and what is stuck. Asked by the user on 2026-12-23, after seeing Backlog.md's Statistics view (terminal and web): project health, activity over time, open tasks by age, stale and blocked tasks, and which task unblocks the most others.

  **What Slate can show with the data it has**
  - Cards created and finished per week, and how the number of open ones changes
  - Time from created to done (median, and the slow end), age of the open cards
  - Open cards by column, priority, tag and milestone
  - Blocked cards, and the card that would unblock the most
  - Cards nobody has touched for a while

  **What it cannot show yet**

  Slate keeps when a card was created and when it was finished, not its moves in between. Time in each column, and time from start to done, need every move recorded, and only count from the day that starts. So record the moves first, even if the page comes later.

  **Shape (proposal)**
  1. Record each status change: card, from, to, when, and who (user or which agent), if known.
  2. A Statistics tab per project, and the same for all projects in the overview.
  3. `slate stats [--json]` for the terminal. No new MCP tool: the tool definitions are at their size limit, and agents rarely need this.

  **Keep it useful**
  - Each figure leads somewhere: a click opens the cards behind it.
  - A few answers first ("3 cards stuck, 2 waiting for your test"), charts after.
  - No ranking of people or agents.

  **Open**
  - Show which agent finished what, as plain facts, or leave it out?
  - What counts as stale: a fixed number of days, or a setting?

  **Done when**
  - [ ] Moves are recorded, and the drawer or the page says how long a card was in each column
  - [ ] The Statistics tab shows the figures above for one project: light, dark and narrow
  - [ ] The overview shows them across projects
  - [ ] `slate stats` prints the same numbers
  - [ ] A new project, and cards from before moves were recorded, show no wrong or made-up numbers


  </details>

- [x] `zyIOwxTAsf` Messages on a project, not only on a card <!-- slate id:zyIOwxTAsf rev:8 -->
  - #core #mcp #cli #ui · done 2026-12-31
  - commit `e2aad3b5a651fb445a9342b4ced25b91d4ba5548`
  <details><summary>Details</summary>

  Agents can leave notes, handoffs and questions on a card, and report problems to a project's Issues tab. What concerns the project as a whole has no place: "the staging server moved", "I changed the shared config, pull before you start". Let a message belong to a project as well as to a card.

  **How**
  - A message has a card or only a project. The project's take notes and questions (to the user or to an agent); a handoff stays a card's. Same keys (`SLT-M12`), authors, limits and rules: never edited, only the user deletes.
  - Whoever opens the board or takes the next card is given what is current: notes of the last 14 days, the newest 5, long ones cut, and the open questions to agents. The rest is read by asking.
  - Questions to the user join the list that Home shows, with the project where the card would be.
  - Naming the project is explicit, so that a forgotten card is an error and not a message to everybody.
  - Out of scope: waiting on a project (`slate wait`), and read marks.

  **Done when**
  - [x] A migration lets a message have no card, and keeps every message, answer and arrival there is
  - [x] MCP, CLI and HTTP write, read and settle a project's messages
  - [x] The board and the next card give an agent the current ones
  - [x] The project's page shows them, and the user can write, answer and delete there
  - [x] Questions on a project show in the list of those waiting for the user
  - [x] docs/SPEC.md, docs/API.md, docs/PARITY.md, docs/UI.md, README and the plugin's skill say so


  </details>
