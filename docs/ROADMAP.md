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

- [ ] `x9CCJTUJJO` Add `slate arch check` to CI <!-- slate id:x9CCJTUJJO rev:1 -->
  - `Architecture map` · #arch #ci
  <details><summary>Details</summary>

  From SLT-18: once Actions runs again (ops #69). Note `generate` needs TypeScript 7 at run time; `check` doesn't.

  </details>

## Planned

- [ ] `ZIQsrqNL84` Exercise a real `slate upgrade` end to end <!-- slate id:ZIQsrqNL84 rev:2 -->
  - `v0.1 release` · medium · #cli · blocked by `LwuQ3WjIVK` · relates `WTBzBb1LUC`
  <details><summary>Details</summary>

  Needs two published versions. Check: backup written, service restarted, migrations run, version printed, backups rotated to 5.

  </details>

- [ ] `fq4Bylf66w` PR status for `pr` refs via `gh` <!-- slate id:fq4Bylf66w rev:1 -->
  - `Dev loop` · #git #ui · relates `QvhHGwo2KV`
  <details><summary>Details</summary>

  Per SLT-13: when `gh` is on PATH and authenticated, show open/merged/closed and checks for `pr` refs in the item drawer and on cards. Cache briefly; show nothing when `gh` is missing.

  </details>

- [ ] `rDdo0aqGwh` Run /slate:arch in a real Claude Code session <!-- slate id:rDdo0aqGwh rev:1 -->
  - `Architecture map` · low · #arch #plugin
  <details><summary>Details</summary>

  From SLT-18: the skill and its three agents pass `claude plugin validate` but have never run for real. Run it on slate and on one other repo; fix what breaks.

  </details>

## In motion

- [ ] `S8kbnqoAIv` Daemon keeps architecture views current (opt-in per project) <!-- slate id:S8kbnqoAIv rev:3 -->
  - `Architecture map` · #arch
  <details><summary>Details</summary>

  Replaces "re-run on done". Opt-in per project like the roadmap file: when the project's HEAD moves, the daemon regenerates facts.json and the deterministic views off the main thread, never commits. Agent-written components stay manual (/slate:arch); the tab says when they're behind the code. Skips with a stated reason when TypeScript 7 isn't available.

  </details>

## To test

- [ ] `3dS_6whm7t` Redesign: tokens, Atkinson Hyperlegible fonts and type scale <!-- slate id:3dS_6whm7t rev:1 -->
  - `Redesign` · medium · #ui #design
  <details><summary>Details</summary>

  New design system on the `redesign` branch. `docs/design/tokens.json` keeps the old token names with the redesign's values; new status tokens (done, doing, check-fill, left, blocked-soft). Atkinson Hyperlegible Next/Mono replace IBM Plex. Type: title 28, display 20, heading 17, body 15, caption 13; labels are no longer uppercase. Radii 6/10/12/14 and pill.

  Uncommitted on `redesign`; installed on the local daemon for testing.

  </details>

- [ ] `jB5okUpsm9` Project Overview view: ribbon, Doing now, Ready to check, Up next <!-- slate id:jB5okUpsm9 rev:1 -->
  - `Redesign` · high · #ui
  <details><summary>Details</summary>

  Overview is the default project view. Summary line, milestone ribbon (equal segments in a grid, finished milestones before the current one fold into "N finished"), Doing now (left out when empty), Ready for you to check with Mark done and Send back, Up next in the current milestone (or the open work without a milestone), Where everything stands, Then in the next milestone.

  Mark done moves to the first done column; Send back to the first active column, else the first backlog column.

  </details>

- [ ] `Ynqkb32Qae` Board and Roadmap restyle: milestone strip, kind dots, vertical roadmap path <!-- slate id:Ynqkb32Qae rev:1 -->
  - `Redesign` · medium · #ui
  <details><summary>Details</summary>

  Compact milestone strip above Board and Roadmap; clicking a milestone opens the Roadmap at it, unfolded. Column headers and roadmap rows show a dot by status kind with the column's own label. Milestone chips are outlined with a flag so they never read as statuses. Roadmap is a vertical path (filled = finished, ring = current) with done items folded behind "Show N done" and an Overall / Closest to the finish aside.

  </details>

- [ ] `6QbSFPUzPT` Item panel: next-step actions, labelled fields, click-to-edit details, one Add row <!-- slate id:6QbSFPUzPT rev:1 -->
  - `Redesign` · medium · #ui
  <details><summary>Details</summary>

  Buttons for the next step by status kind (Start; Ready to check / Mark done; Send back / Mark done; Reopen). Status, Milestone, Priority as labelled outlined selects. Details render as markdown by default; a click or Write edits in the body font. Empty refs, commits and link sections fold into one "Add: + ref + blocker + blocks + related" line. Delete is quiet until hovered.

  </details>

- [ ] `cwVtaSTzWR` Single-project workspaces: no sidebar, name once, no Workspace tab <!-- slate id:cwVtaSTzWR rev:1 -->
  - `Redesign` · low · #ui

- [ ] `SugZFskm89` Board: keyboard-hint bar overlaps the last card of a long column <!-- slate id:SugZFskm89 rev:2 -->
  - medium · #bug #ui
  - url `https://github.com/amenophis1er/slate/issues/1` — issue #1
  <details><summary>Details</summary>

  GitHub issue #1 (labeled `bug`).

  **Confirmed.** `.main` (`packages/ui/src/components/App.module.css:10`) is `position: relative` and the hint (`Board.module.css:12`) is absolutely positioned at `bottom: var(--space-4)`. The scrolling region is `.view` (`overflow: auto`); its only bottom clearance is the board's `padding-bottom: var(--space-8)`. When the hint wraps to two lines it exceeds that and paints over the last card, so its title/metadata can't be read or clicked.

  **Fix:** reserve the hint's height in the scroll container's bottom padding, or make the hint a static grid row so the scroll area ends above it.

  **Tests:** e2e assertion in `packages/ui/e2e/board.spec.ts` (scroll a long column to the bottom, hint does not intersect the last card).

  **Severity:** low (cosmetic, but blocks reading/clicking the last card). ~30 min.

  </details>

- [ ] `vKE0Ljggw2` Commit index: show linked commits on cards, roadmap rows and Overview <!-- slate id:vKE0Ljggw2 rev:2 -->
  - `Redesign` · medium · #core #ui #git · relates `UGCLcTfJze`, `Hmv3_dWb6l`
  <details><summary>Details</summary>

  Today discovered commits only show in the item panel, computed per item by walking up to 500 commits per repository. Build a cached per-repository index (one git pass, keyed by item id, refreshed when HEAD moves) so the board payload can carry a commit count and latest commit date per item.

  Then: a small commit mark on cards and roadmap rows, and a "Recently shipped" list on Overview.

  Usage today: deputy 162/378 commits carry `slate:`, tally 143/233, Sideora 7/413, slate 6/53.

  </details>

- [ ] `nZPAaOiijQ` Readable item keys: project key + sequence number (`SLT-42`) <!-- slate id:nZPAaOiijQ rev:3 -->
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

- [ ] `WgjiCoAoc0` Claude Code plugin: `/slate:work` skill, SessionStart context hook, status line <!-- slate id:WgjiCoAoc0 rev:2 -->
  - `Dev loop` · high · #plugin #mcp · blocked by `ryp4sRdsKH` · relates `Hmv3_dWb6l`, `zii73q-HpL`
  <details><summary>Details</summary>

  Bundle the MCP server with the habits agents need.

  - **`/slate:work`** gets the next item (or a given one), starts its branch, reads its spec refs and implements it. It commits with the trailer, then moves the item to review with the sha.
  - **SessionStart hook** adds the current item (title, details, spec refs) to the session context.
  - **Status line** shows `slate: <id> · <title> · <column>`.

  </details>

- [ ] `pM8kIZcDVH` Architecture tab in the slate UI <!-- slate id:pM8kIZcDVH rev:3 -->
  - `Architecture map` · low · #ui #arch · blocked by `KTkyJHumLL`
  - commit `4346821`
  <details><summary>Details</summary>

  Render a project's `docs/architecture/*.md` Mermaid views. Clicking a node opens its files or refs. The tab updates live when the files change.

  </details>

- [ ] `U9ilu9UiYm` Component touch map: which components an item or milestone changes <!-- slate id:U9ilu9UiYm rev:3 -->
  - `Architecture map` · #arch #core #ui · blocked by `pM8kIZcDVH`
  - commit `232af49`
  <details><summary>Details</summary>

  Map the files in an item's commits to the components in the architecture model. Show the touched components in the item drawer, and a per-milestone heat map on the Architecture tab.

  </details>

- [ ] `UEg6EAYme7` Architecture diagrams: port sideora's diagram viewer (Diagram/Code, zoom, pan, Fit, Expand) <!-- slate id:UEg6EAYme7 rev:4 -->
  - `Architecture map` · #ui #arch
  - commit `fe518f3`
  <details><summary>Details</summary>

  Amen's review of SLT-19: the tab's diagrams feel unpolished next to sideora's notes renderer (`sideora/extension/src/panel/Diagram.tsx`, `lib/diagram.ts`). Port it: Diagram/Code switch, − + Fit 100% Expand, drag/shift-scroll pan, ctrl/pinch zoom, fit by default. Restyle on slate's tokens; keep node clicks opening the path panel. Also: shorter tab label on mobile.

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
  - `v0.1 release` · high · #core #server #mcp #ui · relates `vKE0Ljggw2` · done 2026-10-01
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

- [x] `aNjQ8-SCA5` Round-trip markdown format: `slate export` and `slate import` <!-- slate id:aNjQ8-SCA5 rev:5 -->
  - `Dev loop` · medium · #core #cli #mcp · relates `nZPAaOiijQ` · done 2026-11-28
  - commit `384e6155ece7a45ead05f36cb8d469400c981beb`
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
  - commit `bf7bd5262ea7c686e466ef533383369fc3075599`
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
  - commit `a712243ca7636a344e8d9fc26cdd593b7a3281ab`
  <details><summary>Details</summary>

  Home has no sidebar. Needs you: one row per project with items to check or blocked, most waiting first. Projects: one grid, a card per project (description, progress by kind, counts that are not zero, next item, "updated … ago"), most recently changed first. Projects with no items fold into one line.

  Core: `OverviewProject.lastActivity`, the latest `updated_at` of the project or any of its items (database activity, not git).

  </details>

- [x] `nYVUpejNQA` Logo, favicon, app icons and web manifest <!-- slate id:nYVUpejNQA rev:2 -->
  - `Redesign` · low · #ui #design · done 2026-11-28
  - commit `a712243ca7636a344e8d9fc26cdd593b7a3281ab`
  <details><summary>Details</summary>

  Mark: three milestones on a rising path in a done-blue tile, the last an orange ring (you are here). Source `packages/ui/public/favicon.svg`; `Logo.tsx` draws the same paths in the header. `node scripts/icons.mjs` regenerates favicon.ico, apple-touch-icon, 192/512 and maskable icons.

  </details>

- [x] `ovqX4uw1SA` Run the systemd user-service path on a real Linux machine <!-- slate id:ovqX4uw1SA rev:2 -->
  - `v0.1 release` · medium · #cli · done 2026-11-28
  - commit `668de2541d61426d08498dfb4d7c6525e688971d`
  <details><summary>Details</summary>

  Unit generation, `systemctl --user enable --now`, `StandardOutput=append:` to the log file, stop/restart/uninstall. Currently unit-tested only.

  </details>

- [x] `nz7qx9uhGr` get_next accepts an optional milestone filter <!-- slate id:nz7qx9uhGr rev:3 -->
  - `Later` · low · #core #mcp · done 2026-11-28
  - commit `84e8e3185b29de2a58fa1c281b8507f31b60a3a2`
  <details><summary>Details</summary>

  Open question from SPEC section 12, leaning yes. Lets an agent stay inside a phase.

  </details>

- [x] `Q8KuypMX7x` Batch blocker titles into the board payload <!-- slate id:Q8KuypMX7x rev:3 -->
  - `Later` · low · #core #server #ui · done 2026-11-28
  - commit `9d0d3e19bcf8b6e371adca3cd488f1bb7187df9a`
  <details><summary>Details</summary>

  Board summary carries only `blocked: boolean`, so blocked cards fetch item detail for the tooltip. Add blocker ids/titles to items.board so the UI needs no per-card fetch.

  </details>

- [x] `UUK_QFiCYR` e2e coverage for Overview Mark done / Send back and the panel's next-step buttons <!-- slate id:UUK_QFiCYR rev:2 -->
  - `Redesign` · medium · #ui #test · done 2026-11-28
  - commit `44d389b949fc85c853f87087bd86476549d84e73`

- [x] `pqKWMetb_X` Check the redesigned screens at phone width <!-- slate id:pqKWMetb_X rev:2 -->
  - `Redesign` · medium · #ui #mobile · done 2026-11-28
  - commit `1a88c08edce17c40014a9573eaec39fdb3cb8241`
  <details><summary>Details</summary>

  Home and Overview were checked at 390px; Board, Roadmap and the item panel were not after the latest changes.

  </details>

- [x] `ryp4sRdsKH` Current item from the branch, and `slate start <key>` <!-- slate id:ryp4sRdsKH rev:5 -->
  - `Dev loop` · high · #core #cli #mcp · blocked by `nZPAaOiijQ` · done 2026-11-28
  - commit `4306ce1b4a1010317087012e7240774e86ac0c9e`
  <details><summary>Details</summary>

  `slate start <key>` creates a branch `slate/<key>-<slug>` (for example `slate/SLT-42-ship-importer`) and moves the item to the first active column.

  The current item is read from the branch name. `resolve_context` and `slate status` return it alongside the project.

  **Done when**
  - `start` accepts a key, a bare number or a nanoid. It creates and checks out the branch, and fails cleanly when the working tree is dirty or the branch already exists.
  - `resolve_context` returns `item` (or null) for the cwd's branch, worktrees included.
  - `slate current` prints the key and title.

  </details>

- [x] `Hmv3_dWb6l` `slate hooks install`: prepare-commit-msg adds the `slate: <key>` trailer <!-- slate id:Hmv3_dWb6l rev:4 -->
  - `Dev loop` · medium · #cli #git · blocked by `nZPAaOiijQ`, `ryp4sRdsKH` · relates `vKE0Ljggw2`, `WgjiCoAoc0` · done 2026-11-28
  - commit `c7166ca28e88007dc14b1139b1e8c3ab24a6ec19`
  <details><summary>Details</summary>

  Install a `prepare-commit-msg` hook in the project's repository. When the branch maps to an item, the hook appends `slate: SLT-42` (the item's key), unless the message already mentions that key or the item's id.

  **Done when**
  - The hook is idempotent, leaves merge, squash and amend messages alone, and chains an existing hook instead of overwriting it.
  - `slate hooks uninstall` removes it.
  - `slate doctor` reports whether the hook is installed.

  </details>

- [x] `_gC1WcYusc` CLI: `ls`, `show`, `mv`, `done [--commit HEAD]`, `current` <!-- slate id:_gC1WcYusc rev:3 -->
  - `Dev loop` · medium · #cli · blocked by `ryp4sRdsKH` · done 2026-11-28
  - commit `6f8fd17e928ad25aa8fb10c661a206a03df01ed0`
  <details><summary>Details</summary>

  Enough commands to work from the terminal without opening the UI.

  With no id, `done` acts on the item for the current branch. `--commit HEAD` resolves to the sha, as `move_item` with `commit` does.

  </details>

- [x] `zii73q-HpL` Item claims so parallel agents don't pick the same item <!-- slate id:zii73q-HpL rev:3 -->
  - `Dev loop` · medium · #core #mcp #ui · relates `WgjiCoAoc0` · done 2026-11-28
  - commit `a736468a886b727a4781a637ed862e6823ab5c35`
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
  - commit `4e12e6eabeb8ca79be09867b90917bac543ae8be`
  <details><summary>Details</summary>

  - replace `workspace:*` devDependencies or publish with `pnpm publish` which rewrites them
  - drop or guard the `prepack` script
  - add `license` (MIT?) and `repository`
  - confirm `files` = dist + migrations and the README is included

  </details>

- [x] `gqqVBAF963` Sidebar: show the total item count next to the active count <!-- slate id:gqqVBAF963 rev:2 -->
  - medium · #enhancement #ui · done 2026-11-28
  - url `https://github.com/amenophis1er/slate/issues/2` — issue #2
  - commit `5a86b78f77d2a8d619922ed671fa59a5037fd827`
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
  - commit `157ab184f1410ba915b0a964456b28bf1f3b637e`

- [x] `Zh8lKrrAJu` Decide: Atkinson's slashed zero in body text <!-- slate id:Zh8lKrrAJu rev:2 -->
  - `Redesign` · low · #ui #design · done 2026-11-28
  - commit `dd77c27b3938aed75a862840f55d8a2714abe978`
  <details><summary>Details</summary>

  Atkinson Hyperlegible draws 0 with a slash everywhere ("0.3.0", "2026"). Fine in mono; odd in prose. Check whether the variable font has a plain-zero alternate, or keep it.

  </details>

- [x] `TZCg_LnxrJ` Optional git-driven transitions (first commit → active, reaches default branch → review) <!-- slate id:TZCg_LnxrJ rev:3 -->
  - `Dev loop` · low · #core #git · blocked by `ryp4sRdsKH` · done 2026-11-28
  - commit `1f48247c42898c303d741d2e92c5e6fb79cb1c02`
  <details><summary>Details</summary>

  A per-project setting, off by default.

  - The first commit that mentions an item in the backlog moves it to the first active column.
  - When that commit is reachable from the default branch, the item moves to the first review column.

  This reuses the commit discovery walk and also checks the default branch's ref. Moves are made as the system and emit SSE events as usual.

  </details>

- [x] `sPILANyPob` Line ranges on file refs (`path#L40-80`) <!-- slate id:sPILANyPob rev:2 -->
  - `Dev loop` · low · #core #ui #mcp · done 2026-11-28
  - commit `7c1bf705181eb8e66bd33088563865aeca61458d`
  <details><summary>Details</summary>

  Accept `#L<n>` and `#L<n>-<m>` on file refs.

  - `read_ref` returns only that range.
  - The UI shows the range and opens the file at that line.

  </details>

- [x] `1FIWsNWKlS` Import TODO/FIXME comments as backlog items with file refs <!-- slate id:1FIWsNWKlS rev:2 -->
  - `Dev loop` · low · #cli #core · blocked by `sPILANyPob` · done 2026-11-28
  - commit `60bae83eed178a5561c310ab56b1c381873fb817`
  <details><summary>Details</summary>

  `slate scan todos [--add]` lists the TODO and FIXME comments in the project, skipping ignored files. With `--add`, it creates backlog items with a file ref and line range for each. Running it again does not create duplicates.

  </details>

- [x] `IBpNi4TNVU` Auto-written ROADMAP.md per project (opt-in), in the round-trip format <!-- slate id:IBpNi4TNVU rev:5 -->
  - `Later` · #core · blocked by `aNjQ8-SCA5` · done 2026-11-28
  - commit `fe158f1358fcc83925d42abd597263888cc1d591`
  <details><summary>Details</summary>

  A project setting, off by default. When it's on, the server rewrites the project's roadmap file (default `docs/ROADMAP.md`, configurable) in the round-trip markdown format after each change, debounced.

  - Writes only when the content changes, so `exported_at` alone doesn't produce a diff.
  - Never commits. Committing stays your choice, or a hook's.
  - `slate doctor` warns when the file was edited by hand since it was last written, and suggests `slate import`.

  This replaces the v1 decision to export on demand only (SPEC §12).

  </details>

- [x] `Jecv2-22qi` Architecture fact extractor: TS import graph, packages, entry points, with evidence <!-- slate id:Jecv2-22qi rev:2 -->
  - `Architecture map` · medium · #arch · done 2026-11-28
  - commit `a58d3c8ddfaff15eaf70a4ee24f181e5ec18576f`
  <details><summary>Details</summary>

  A script with no LLM. It writes a JSON graph of:
  - modules and imports (TypeScript compiler API or dependency-cruiser)
  - workspace packages
  - entry points: CLI commands, HTTP routes, MCP tools, SSE events, database tables

  Every edge carries file:line evidence. Run it on slate first.

  </details>

- [x] `-G_GmrcbL4` System and package views (Mermaid, about 15 nodes each) <!-- slate id:-G_GmrcbL4 rev:2 -->
  - `Architecture map` · medium · #arch · blocked by `Jecv2-22qi` · done 2026-11-28
  - commit `cc794f10e91267270fcdd22fc551789407a7adcf`
  <details><summary>Details</summary>

  Generate `docs/architecture/system.md` and `packages.md` from the fact graph and the agents' grouping.

  - Every node links to its files with Mermaid `click` directives.
  - No edge appears that isn't in the fact graph.
  - Each view stays within its node limit.

  </details>

- [x] `1MwQB_qpL7` Stale check for architecture views (source globs + generation sha) <!-- slate id:1MwQB_qpL7 rev:2 -->
  - `Architecture map` · medium · #arch #git · blocked by `-G_GmrcbL4` · done 2026-11-28
  - commit `a58d3c8ddfaff15eaf70a4ee24f181e5ec18576f`
  <details><summary>Details</summary>

  Each view records the globs it was built from and the git sha it was built at. Running `git diff <sha>..HEAD` on those globs, plus a structural diff of the fact graph, decides whether to rebuild it.

  Changes inside a function don't count. A new package, a new import that crosses a component boundary, or a new route, tool or table does.

  </details>

- [x] `LwuQ3WjIVK` Publish slateboard 0.1.0 to npm <!-- slate id:LwuQ3WjIVK rev:3 -->
  - `v0.1 release` · high · #release · blocked by `TQvmrINE2W` · done 2026-11-28
  - commit `94a17ee918bf79f56c20bed20bd23f61ec209547`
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
  - commit `b18aa3846c7cd10ae60ff89ca64251e665b39e45`
  <details><summary>Details</summary>

  A sequence diagram covering: stdio proxy → `/mcp` → tool → `items.move` → sha resolved in git → transaction → SSE → UI.

  Use it to check that flow views are accurate before generating more of them.

  </details>

- [x] `KTkyJHumLL` Package as a reusable `/arch` skill with explorer, synthesizer and verifier agents <!-- slate id:KTkyJHumLL rev:3 -->
  - `Architecture map` · low · #arch #plugin · blocked by `-G_GmrcbL4`, `1MwQB_qpL7`, `TBQd1JqJ01` · done 2026-11-29
  - commit `59e0135fe06f1cd8d452988ce8126cb3e4b9c065`
  <details><summary>Details</summary>

  - **Orchestrator skill:** runs the extractor and finds stale views.
  - **Explorer agents**, one per package, read-only and in parallel. Each returns JSON with components, what they do, and edges with evidence.
  - **Synthesizer agent:** composes the views.
  - **Verifier agent:** drops any edge the fact graph doesn't support.

  Optionally run it when an item moves to done, or as a CI step that reports stale views.

  </details>
