---
description: Map the architecture of this repository - regenerate the deterministic fact graph and views (slate arch), then have read-only explorer agents (one per package) propose components, a synthesizer group them, and a verifier keep only the edges the fact graph supports. Use when asked to map, document, refresh or check the architecture, the architecture docs or components, or which architecture views are stale.
argument-hint: "[refresh]"
---

Map this repository's architecture. The extractor is deterministic and decides what is true; agents only propose names,
purposes and groupings on top of it. Pass `refresh` (`$ARGUMENTS`) to redo the components even when everything is current.

Files (under the output directory, `docs/architecture` unless `.slate/arch.json` sets `outDir`):
- Generated, never edit by hand: `facts.json`, `system.md`, `packages.md`, and any `flow-*.md`.
- Proposed by agents, rendered by slate: `components.json` (edit this one) and `components.md` (rendered from it).

1. **Check.** Run `slate arch check` at the repository root.
   - It needs the `slate` CLI (`npm i -g slateboard`); if it is missing, say so and stop.
   - Exit 0 ("architecture docs are current") and no `refresh`: say so and stop.
   - Otherwise tell the user which files it reports and why (stale sources, a components edge the code no longer supports).
     If only `components.json`/`components.md` are reported, skip to step 5 with the current file.

2. **Generate.** Run `slate arch generate`. It rewrites facts.json and the views and prints what it wrote; when the
   repository has no `.slate/arch.json` it says which config it derived. It needs TypeScript 7 or later (the repository's,
   or the one slate installs with itself); if it says TypeScript is missing, tell the user to reinstall slate and stop.
   Report unresolved imports it prints. If it exits 1, show the problems (usually a flow spec in `.slate/arch.json` whose evidence moved) and stop: those need a person.

3. **Explore, in parallel.** List the packages: the `"kind":"package"` nodes of facts.json (`grep '"kind":"package"' <outDir>/facts.json`).
   Spawn one `slate:arch-explorer` agent per package, all in one message so they run in parallel. Give each:
   the package name and directory, the path of facts.json, and the existing `components.json` if there is one (to keep its
   ids stable). Collect each agent's JSON reply.

4. **Synthesize.** Spawn one `slate:arch-synthesizer` agent with every explorer reply (verbatim), the path of facts.json and
   the output directory. It writes `<outDir>/components.json` and nothing else.

5. **Verify.** Spawn one `slate:arch-verifier` agent with the output directory. It runs `slate arch verify`, repairs what
   it can in `components.json` (globs, ids, evidence), runs `slate arch verify --write` (which drops every edge facts.json does
   not support and renders `components.md`), and finishes with `slate arch check`. It reports what it dropped and why.

6. **Report.** `slate arch check` must exit 0. Tell the user: the files written, how many components and edges were kept,
   the edges dropped with their reasons, and anything the verifier could not fix. Do not commit unless the user asks; if
   they do, commit the generated files and the components files together.
