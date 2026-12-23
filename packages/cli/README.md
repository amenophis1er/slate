# slateboard

The `slate` command: a local roadmap board for developers and their coding agents. One server on your machine
serves a web UI, a REST API and an MCP server over the same SQLite database, so you and Claude Code (or any MCP
client) read and move the same cards. Workspaces group your repositories, projects hold ordered items that move
through a configurable workflow, items can block each other and link to their spec, and the board finds the
commits that mention an item.

The full documentation is in the [repository](https://github.com/amenophis1er/slate#readme).

## Quick start

You need Node 22.13 or newer, on macOS or Linux.

**1. Install slate and keep it running**

```sh
npm i -g slateboard && slate service install
```

**2. Connect your agent**

```sh
slate connect
```

It finds the coding agents on this machine (Claude Code, Codex, Gemini CLI, Cursor, opencode, GitHub Copilot CLI and
Pi), shows what it will change and asks before it adds `slate mcp` to each. Run it again after installing another
agent; `slate connect --list` says which are connected.

In Claude Code you can install [the plugin](#the-claude-code-plugin) instead: the same tools, plus `/slate:work`,
`/slate:arch` and your branch's item as session context.

Any other MCP client takes this in its configuration:

```json
{ "mcpServers": { "slate": { "command": "slate", "args": ["mcp"] } } }
```

**3. Ask, in a new session inside one of your projects**

> Add the folder with my repos to slate, and break down what's next for this one.

The board is at http://127.0.0.1:4848. To set it up by hand instead, open it, add the folder that holds your
repositories, scan it and register the projects.

## The Claude Code plugin

In Claude Code, the plugin can replace step 2. It registers the same server and adds
`/slate:work` (takes an item from the board to a commit), `/slate:arch` (maps the architecture), and the current
branch's item as context when a session starts:

```
/plugin marketplace add amenophis1er/slate
/plugin install slate@slate
```

Use one or the other: with both, the tools can be listed twice. `slate connect` leaves Claude Code alone when the plugin
is installed; if slate was added before it, undo that with `claude mcp remove --scope user slate`. See [plugin README](https://github.com/amenophis1er/slate/blob/main/plugin/README.md) for the details.

## Good to know

- `slate` alone runs the server in the foreground, without the service. On Windows that is the way to run it:
  `slate service install` supports macOS and Linux only.
- `slate mcp` is a stdio bridge to the running server, and starts one if none is listening, so every agent shares
  the board you see.
- Tools find the project from the directory the agent was started in.
- Clients that speak streamable HTTP can use `http://127.0.0.1:4848/mcp` directly.
- Data lives in `~/.slate`, unless `SLATE_HOME` points elsewhere.

## Features

- A board, a roadmap by milestone and a workspace view, live as agents change things.
- Readable item keys such as `SLT-42`, accepted everywhere an item id is.
- Commit discovery: commits whose message names an item show in its drawer, from every repository in the workspace.
- `slate start SLT-42` makes a `slate/SLT-42-…` branch and moves the item to an active column;
  `slate hooks install` adds the `slate: SLT-42` trailer to commits on that branch.
- Claims, optional git-driven moves, and TODO comments turned into backlog items.
- Board files: the board as a markdown checklist you can edit and import back, optionally kept in your repository.
- An architecture map of a TypeScript or JavaScript repository (`slate arch`).
- Runs as a launchd or systemd user service, binds to 127.0.0.1 only, and upgrades with `slate upgrade`.

Run `slate help` for every command. See the [repository](https://github.com/amenophis1er/slate#readme) for the
details, and [the specification](https://github.com/amenophis1er/slate/blob/main/docs/SPEC.md).

## License

MIT
