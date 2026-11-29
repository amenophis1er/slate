# slate for Claude Code

A Claude Code plugin that brings the slate board into every session:

- **MCP server**: registers `slate mcp` as the `slate` server (`plugin:slate:slate` in `/mcp`).
- **`/slate:work [item]`**: takes an item (a key like `SLT-42`, a bare number, or none for `get_next`)
  from the board to a commit: `slate start`, read its details and spec refs, implement, commit with
  `slate: <KEY>`, and move it to the first review column (or `slate done --commit HEAD` when you say
  it is finished).
- **`/slate:arch [refresh]`**: maps the repository's architecture (below). `slate arch` regenerates a
  deterministic fact graph and views; explorer agents, one per package, propose components; a
  synthesizer composes them; a verifier keeps only the edges the fact graph supports. Works in any
  TypeScript or JavaScript repository, no board needed.
- **SessionStart hook**: on a `slate/<KEY>-…` branch, adds the item (`slate show`: key, title,
  column, details, refs, commits) to the session's context. Silent otherwise.
- **Stop hook**: in a repository that asked for it (`slate hooks install --shipped-check`), when the
  newest tag names items that are not done, Claude is told before it ends its turn, so it runs
  `slate shipped <tag>` once that release is out. Silent otherwise.
- **Status line script**: `slate: SLT-42 · Ship the importer · In motion` on an item branch.
  Plugins cannot set the status line, so you opt in (below).

It needs the `slate` CLI on your `PATH` (`npm i -g slateboard`) and a project registered on the board.

## Install

```
/plugin marketplace add amenophis1er/slate
/plugin install slate@slate
```

Or from a shell: `claude plugin marketplace add amenophis1er/slate && claude plugin install slate@slate`.
To try a checkout without installing: `claude --plugin-dir ./plugin`.

If you added the server by hand before (`claude mcp add slate -- slate mcp`), remove it
(`claude mcp remove slate`) so the tools are not listed twice.

## Status line

Set the script as the `statusLine` command in `~/.claude/settings.json` (or a project's
`.claude/settings.json`). The plugin's install path changes with each version, so point at a stable
copy, for example:

```sh
mkdir -p ~/.claude/slate && cp plugin/scripts/statusline.sh plugin/scripts/lib.sh ~/.claude/slate/
```

```json
{
  "statusLine": {
    "type": "command",
    "command": "sh ~/.claude/slate/statusline.sh"
  }
}
```

It reads the directory from the status line's JSON input. Off `slate/<KEY>-…` branches it costs one
`git` call and never runs slate; on one it runs `slate current` once per update (Claude Code
debounces updates at 300 ms). The column shown is the column key. To combine it with an existing
status line, call the script from yours and print its line.

## Behaviour of the scripts

The scripts are POSIX `sh` and need only `git` and `slate`:

- They never start a slate server: they run slate with `SLATE_NO_START=1`, so with no server running
  they print nothing.
- They exit 0 and print nothing on any failure (the Stop hook's one exit 2 is its message): no `slate` on `PATH`, not a git repository, a
  branch naming no item of the project, or an error.
- They kill slate after a timeout: `SLATE_HOOK_TIMEOUT` (default 3 s) for the hooks,
  `SLATE_STATUS_TIMEOUT` (default 2 s) for the status line. The hooks also have a 5 s `timeout` in
  `hooks/hooks.json` as a backstop.

The Stop hook (`stop.sh`) does nothing unless the repository's git config has
`slate.shippedCheck` true. Then it runs `slate shipped --check`: when the newest tag reachable from
HEAD names items that are not in a done column, it exits 2 with the list, which Claude Code hands to
Claude in place of ending the turn. It blocks a stop once: on the retry (`stop_hook_active`) it lets
Claude stop, and later stops of the same session stay silent until the list changes, so a release
that is not out yet, or an item rightly still open, costs one sentence per session.

Without the plugin (the MCP server added by hand, say), the Stop hook works from a copy too, like
the status line: copy `stop.sh` and `lib.sh` to `~/.claude/slate/` and add to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "sh ~/.claude/slate/stop.sh", "timeout": 5 }] }]
  }
}
```

## Architecture map (`/slate:arch`)

Two layers, kept apart. The **fact graph** is deterministic: `slate arch generate` parses every module
with the TypeScript compiler and writes `docs/architecture/facts.json` (packages, modules, imports,
HTTP calls, entry points, external surfaces, each with its `file:line`) and views drawn only from it
(`system.md`, `packages.md`, and any flow views). **Components** are proposed by agents: names,
one-line purposes and groupings, in `docs/architecture/components.json`, rendered to `components.md`.
Agents only propose; `slate arch verify` keeps a component edge only when facts.json has a fact edge
between members of its two ends, and a cited `file:line` only when it is on such an edge.

The skill runs:

1. `slate arch check`; if everything is current it says so and stops (unless you pass `refresh`).
2. `slate arch generate`.
3. One `slate:arch-explorer` agent per package, in parallel and read-only (`Read`, `Grep`, `Glob`).
   Each replies with JSON: components (`id`, `label`, `purpose`, `files` globs) and edges with
   `file:line` evidence copied from facts.json.
4. A `slate:arch-synthesizer` agent merges the replies into `components.json`, resolving cross-package
   edges to components. It writes nothing else.
5. A `slate:arch-verifier` agent runs `slate arch verify`, fixes component problems (globs, ids,
   packages), runs `slate arch verify --write` (drops unsupported edges, corrects evidence, renders
   `components.md`) and ends with `slate arch check`.

Never edit the generated files by hand; edit `components.json` and run `slate arch verify --write`.
`slate arch check` also re-checks components.json, so an edge the code stops supporting fails it.

### `slate arch`

```
slate arch generate|check [--root <dir>]      regenerate, or exit 1 when anything is stale or unsound
slate arch verify [file] [--write] [--root]   check components (default docs/architecture/components.json)
```

The root is `--root`; else, from the current directory up to the top of its git work tree, the
nearest directory with `.slate/arch.json`, `pnpm-workspace.yaml` or `package.json` workspaces; else
the top of the work tree. `generate` needs TypeScript 7 or later (`check` and `verify` do not): the
repository's own `typescript`, or one installed next to slate (`npm i -g typescript@7` beside a global
slate, `npx -p slateboard -p typescript@7 slate arch generate` with npx); it is not bundled because it
is a native binary.

**Self-updating views.** Every TypeScript or JavaScript project's Architecture tab works without setup: the
first time the project is opened in slate, the server generates the views into its own copy (`~/.slate/arch/<project>`), outside the
repository, and regenerates them as the checked-out commit changes. A repository that has `docs/architecture` is
shown from there instead.

To keep the views in the repository, project settings, "Keep the architecture views in the repository" (MCP
`update_project arch_auto: true`), has the running slate server run `slate arch generate` for the
project in a child process whenever its checked-out commit changes, and once when turned on. It
writes facts.json and the views and flows, never commits, and never touches `components.json` or
`components.md`: when those fall behind the facts, the Architecture tab says so and `/slate:arch`
refreshes them. Without TypeScript 7 it records the skip, and the settings show how to install it.

### Config: `.slate/arch.json`

Optional. Without it, slate derives a config from the layout:

- packages: the `packages` of `pnpm-workspace.yaml`, else the `workspaces` of `package.json`, else
  the repository as one package (`!` globs become ignores);
- modules: `<package>/src/**`, or the whole package when it has no `src/`, for the extensions present (`ts`, `tsx`, `mts`, `cts`, `js`, `jsx`, `mjs`, `cjs`);
- ignored: `node_modules`, `dist`, `build`, `coverage`, `*.d.ts`, tests (`*.test.*`, `*.spec.*`,
  `test/`, `tests/`, `__tests__/`) and `fixtures/`;
- migrations: `<package>/migrations/*.sql` when there are any;
- surfaces: a package `bin` whose source can be found from its `dist/` path (the CLI user), and imports of common
  drivers (SQLite, PostgreSQL, MySQL, Redis, git, the MCP server transports);
- no routes or other entry points; output in `docs/architecture`.

`slate arch generate` prints the derived packages and modules. A key in the file replaces the
derived value (`entries`, `views.system`, `views.packages` and `commands` merge key by key); with
`packages` or `ignore` set, the rest is derived from those. `ignore` replaces the default ignores, so
list the ones you keep (`node_modules` is never walked either way). A file can be as small as
`{ "outDir": "docs/arch" }`. The file is a source of facts.json: editing it makes `check` fail until
you regenerate. Keys: `packages`, `modules`, `migrations`, `extraSources`,
`ignore`, `entries` (`cli`, `routes`, `mcpTools`, `events`), `surfaces`, `outDir`, `views`, `flows`
(hand-authored sequence diagrams checked against the code), `commands` (what the generated files
say to run). The types are in `packages/arch/src/config.ts`; this repository's own config is
[`.slate/arch.json`](../.slate/arch.json).

### In CI

`slate arch check` exits 1 and names each stale file and why, so it works as a CI step. For example,
in GitHub Actions after the install step:

```yaml
      - run: npx -y slateboard arch check
```

(`check` reads only the committed files, so it needs no TypeScript; `slate arch` ships in the release
after slateboard 0.1.0). In this repository it is
`pnpm --filter @slate/arch arch:check`.

## Layout

```
plugin/
├── .claude-plugin/plugin.json   manifest
├── .mcp.json                    the slate MCP server (slate mcp)
├── hooks/hooks.json             SessionStart → scripts/session-start.sh, Stop → scripts/stop.sh
├── skills/work/SKILL.md         /slate:work
├── skills/arch/SKILL.md         /slate:arch
├── agents/
│   ├── arch-explorer.md         one package → components and edges (read-only)
│   ├── arch-synthesizer.md      explorer replies → components.json
│   └── arch-verifier.md         slate arch verify, fix, --write, check
└── scripts/
    ├── lib.sh                   shared helpers (timeout, branch key, cwd from stdin JSON)
    ├── session-start.sh
    ├── stop.sh
    └── statusline.sh
```

The marketplace that lists it is `.claude-plugin/marketplace.json` at the repository root. Check
both with `claude plugin validate ./plugin` and `claude plugin validate .`; the scripts are tested in
`packages/cli/test/plugin.test.ts`.
