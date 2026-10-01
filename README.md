# roadboard

A local roadmap board for developers, with a web UI and an MCP server over the same core.
Workspaces group projects, projects hold ordered items that move through a configurable
workflow, items can block each other, and every item can link to its spec or
implementation plan. Runs as a user service and upgrades in one command.

See [docs/SPEC.md](docs/SPEC.md) for the specification and [docs/UI.md](docs/UI.md) with
[docs/design/](docs/design/) for the interface.

## Run it

Requires Node 22.12+ and pnpm.

```sh
pnpm install
pnpm -r build                          # builds core, mcp, server, cli and the UI
node packages/cli/dist/bin.js start    # serves UI, REST API and MCP at http://127.0.0.1:4848
```

Open http://127.0.0.1:4848. With no workspace yet, the UI opens on settings: create a
workspace for a directory that holds your repositories, scan it, and register the projects.

`roadboard start --daemon` detaches and writes `$ROADBOARD_HOME/server.lock`. Data lives in
`~/.roadboard` unless `ROADBOARD_HOME` points elsewhere; `--port <n>` picks another port.

For Claude Code, add the stdio bridge (it starts the server if none is running):

```json
{ "mcpServers": { "roadboard": { "command": "node", "args": ["/path/to/roadboard/packages/cli/dist/bin.js", "mcp"] } } }
```

## Develop

```sh
pnpm dev          # server from source in watch mode on :4848, plus Vite with HMR on :5173
pnpm -r typecheck
pnpm -r test
```

`pnpm dev` runs `roadboard start` through tsx (restarting on changes to core, mcp, server or
cli) and the Vite dev server, which proxies `/api`, `/events` and `/mcp` to port 4848. Use
http://127.0.0.1:5173 while developing; port 4848 serves the last production build of the UI.
Set `ROADBOARD_HOME` to keep development data away from your real board.

The UI's design tokens are generated from `docs/design/tokens.json` into
`packages/ui/src/styles/tokens.css` by `packages/ui/scripts/tokens.mjs`, which runs before
every UI dev, build and typecheck.

## Layout

```
packages/core     store, services, schemas, events
packages/mcp      MCP tools, resources and prompts over core
packages/server   Hono app: REST /api, SSE /events, /mcp, static UI
packages/ui       React + Vite board UI
packages/cli      roadboard binary: start, mcp
```
