# slateboard

The `slate` command: a local roadmap board for developers and their coding agents. One server on your machine
serves a web UI, a REST API and an MCP server over the same SQLite database, so you and Claude Code (or any MCP
client) read and move the same cards. Workspaces group your repositories, projects hold ordered items that move
through a configurable workflow, items can block each other and link to their spec, and the board finds the
commits that mention an item.

The full documentation is in the [repository](https://github.com/amenophis1er/slate#readme).

## Install

Requires Node 22.13 or newer (for the built-in `node:sqlite`). The package has no dependencies.

```sh
npm i -g slateboard        # or: pnpm add -g slateboard
slate service install      # run it as a user service, now and at login (or just `slate` to run it in the foreground)
```

Open http://127.0.0.1:4848. With no workspace yet, the UI opens on settings: add a workspace for a directory that
holds your repositories, scan it, and register the projects. Data lives in `~/.slate` unless `SLATE_HOME` points
elsewhere.

## Connect Claude Code

Install the plugin, which adds the MCP server, the `/slate:work` and `/slate:arch` skills, and the current
branch's item as session context:

```
/plugin marketplace add amenophis1er/slate
/plugin install slate@slate
```

Or register only the MCP server:

```sh
claude mcp add --scope user slate -- slate mcp
```

Clients that speak streamable HTTP can use `http://127.0.0.1:4848/mcp` directly.

## Features

- A board, a roadmap by milestone and a workspace view, live as agents change things.
- Readable item keys such as `SLT-42`, accepted everywhere an item id is.
- Commit discovery: commits whose message names an item show in its drawer, from every repository in the workspace.
- `slate start SLT-42` makes a `slate/SLT-42-…` branch and moves the item to an active column;
  `slate hooks install` adds the `slate: SLT-42` trailer to commits on that branch.
- Claims, optional git-driven moves, and TODO comments turned into backlog items.
- Board files: the board as a markdown checklist you can edit and import back, optionally kept in your repository.
- An architecture map of a TypeScript or JavaScript repository (`slate arch`; in the release after 0.1.0).
- Runs as a launchd or systemd user service, binds to 127.0.0.1 only, and upgrades with `slate upgrade`.

Run `slate help` for every command. See the [repository](https://github.com/amenophis1er/slate#readme) for the
details, and [the specification](https://github.com/amenophis1er/slate/blob/main/docs/SPEC.md).

## License

MIT
