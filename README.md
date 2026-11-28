# slate

A local roadmap board for developers, with a web UI and an MCP server over the same core.
Workspaces group projects, projects hold ordered items that move through a configurable
workflow, items can block each other, and every item can link to its spec or
implementation plan. Runs as a user service and upgrades in one command.

See [docs/SPEC.md](docs/SPEC.md) for the specification and [docs/UI.md](docs/UI.md) with
[docs/design/](docs/design/) for the interface.

## Install

Requires Node 22.13 or newer (for the built-in `node:sqlite`).

```sh
npm i -g slateboard        # or: pnpm add -g slateboard
slate                      # starts on http://127.0.0.1:4848 and opens the browser
```

With no workspace yet, the UI opens on settings: create a workspace for a directory that
holds your repositories, scan it, and register the projects. The same from the terminal:

```sh
slate ws add code ~/code
slate ws scan code --register
cd ~/code/my-app && slate add "Ship the importer" --milestone v1
slate next
```

Data lives in `~/.slate` (database, lock file, logs, backups) unless `SLATE_HOME`
points elsewhere. `--port <n>` or `SLATE_PORT` picks another port.

## Run as a service

```sh
slate service install     # macOS launchd agent or Linux systemd --user unit; starts now and at login
slate status              # version, pid, port, uptime, db, schema, service state, update available
slate stop | restart      # go through the service when one is installed
slate service uninstall
```

The unit runs the absolute paths of the current `node` and the installed `slate`, with
your `SLATE_HOME` and `PATH`; output goes to `$SLATE_HOME/logs/server.log`. No
`sudo` anywhere. Without a service, `slate start --daemon` runs it detached.

`slate doctor` checks the database, schema version, lock file, port, project paths and
that the service unit points at the binary you are running.

## Upgrade

```sh
slate upgrade --check     # compare with the latest version on npm
slate upgrade             # stop, back up the database, install, migrate, start again
```

Backups go to `$SLATE_HOME/backups/` (the last five are kept). If a migration fails
on the first boot of the new version, the server restores that backup and exits with the
migration's name. `upgrade` handles global npm and pnpm installs and prints manual steps
otherwise. The server also checks for a newer version once a day; `status` shows it (set
`SLATE_NO_UPDATE_CHECK=1` to turn that off).

## Claude Code

Add the stdio bridge as an MCP server at user scope, so it is available in every directory
rather than only the project you ran the command in. It talks to the running server and
starts one if none is listening, so the board is shared with the UI and updates live:

```sh
claude mcp add --scope user slate -- slate mcp
```

or in `.mcp.json` / your Claude Code settings:

```json
{ "mcpServers": { "slate": { "command": "slate", "args": ["mcp"] } } }
```

Tools resolve the project from the directory Claude Code was started in. Clients that speak
streamable HTTP can use `http://127.0.0.1:4848/mcp` directly.

## Working from the board

Every item has a readable key, such as `SLT-42`: its project's key and its number. It is shown on
cards and at the top of the drawer (click to copy), returned by every tool as `key`, and accepted
wherever an item id is (a bare `42` works too inside the project's directory). Put it in the commit
messages for that work, for example as a trailing line:

```
feat(ui): show commit subjects in the drawer

slate: SLT-42
```

The item's id (`UGCLcTfJze`) still works in commit messages and everywhere else.

The board reads the git history of every project repository in the workspace in-process (no
`git` is run), so a planning board finds work shipped in sibling repositories, and lists commits
that mention the id under **Commits** in the item's drawer, with the project name beside commits
from another repository; Attach turns one into a ref. Agents see the same list through `get_item`
(`discovered_commits`) and `get_item_commits`.

When an item is finished, move it to a done column with the sha that completed it:

```
move_item  item_id: UGCLcTfJze  status: done  commit: 5f4f377
```

The sha is looked up in the item's project repository, then the workspace's other project
repositories (a sha none of them has fails with `invalid_argument`), and attached as a commit
ref in the same step; passing it again is a no-op.
The MCP server's instructions tell agents to follow this convention.

## Board files

`slate export -o docs/ROADMAP.md` writes the project as a markdown checklist that reads well on
GitHub and loads back with `slate import`:

```markdown
## Backlog

- [ ] `pNPWQkmJL0` Design schema <!-- slate id:pNPWQkmJL0 rev:3 -->
  - `v1` · high · #db · blocked by `5ylfZMblA2`
  - file `docs/SPEC.md` — spec
  <details><summary>Details</summary>

  The item's details.

  </details>
```

Frontmatter holds the columns and milestones. Edit the file and run `slate import docs/ROADMAP.md`:

- Renamed, retagged, moved or reordered items are updated to match.
- A new line such as `- [ ] Write the docs` creates an item.
- Ticking a box moves the item to done.

`--dry-run` prints the plan first. An item changed on the board since the export is skipped
and reported as a conflict (exit code 1) unless you pass `--force`. Items the file lacks stay
unless you pass `--prune`. The same file restores the board into an empty slate, with its ids.
Agents get the same through the `export_board` and `import_board` tools. The format is
specified in [docs/SPEC.md](docs/SPEC.md), section 3, "Board files".

## Commands

```
slate                              start in the foreground and open the browser
slate start [--daemon]             start (detached with --daemon)
slate stop | restart | status
slate service install [--port <n>] | uninstall | start | stop | restart | status
slate upgrade [--check]
slate doctor
slate mcp                          stdio MCP server for Claude Code
slate ws add <name> <path>
slate ws scan <name> [--register]
slate add "title" [--status <key>] [--milestone <name>] [--blocked-by <id>]...
slate next                         next unblocked item for the project in this directory
slate export [project] [-o <file>] the board file to stdout or a file; works without a running server
slate import <file> [--project <p>] [--dry-run] [--prune] [--force]
                                   apply an edited board file
```

## Run from source

```sh
pnpm install
pnpm -r build                          # builds core, mcp, server, the UI, then bundles the cli
node packages/cli/dist/bin.js start    # serves UI, REST API and MCP at http://127.0.0.1:4848
```

Until the package is on npm, `slate` is not on your PATH, so `claude mcp add slate --
slate mcp` fails with ENOENT. Install the local build globally first:

```sh
cd packages/cli && npm pack && npm i -g ./slateboard-*.tgz   # puts `slate` on PATH
claude mcp add --scope user slate -- slate mcp                     # then register it with Claude Code
```

`slate mcp` is only a proxy to the running server, so a global snapshot keeps working while
the server itself runs from source under `pnpm dev`. Re-run the two `npm` commands after
changing the cli package. To try the package without touching your global prefix:

```sh
npm i -g --prefix /tmp/rb ./slateboard-*.tgz && /tmp/rb/bin/slate --version
```

## Claude Code plugin

`/plugin marketplace add amenophis1er/slate` then `/plugin install slate@slate` adds the slate MCP
server, a `/slate:work [item]` skill that takes an item from the board to a commit, and a
SessionStart hook that puts the current branch's item in context. See
[plugin/README.md](plugin/README.md), including how to show the item in the status line.

## Develop

```sh
pnpm dev          # server from source in watch mode on :4848, plus Vite with HMR on :5173
pnpm -r typecheck
pnpm -r test
```

`pnpm dev` runs `slate start` through tsx (restarting on changes to core, mcp, server or
cli) and the Vite dev server, which proxies `/api`, `/events` and `/mcp` to port 4848. Use
http://127.0.0.1:5173 while developing; port 4848 serves the last production build of the UI.
Set `SLATE_HOME` to keep development data away from your real board.

The UI's design tokens are generated from `docs/design/tokens.json` into
`packages/ui/src/styles/tokens.css` by `packages/ui/scripts/tokens.mjs`, which runs before
every UI dev, build and typecheck.

## Layout

```
packages/core     store, services, schemas, events
packages/mcp      MCP tools, resources and prompts over core
packages/server   Hono app: REST /api, SSE /events, /mcp, static UI
packages/ui       React + Vite board UI
packages/cli      slate binary and the published package (esbuild bundle of everything above)
```
