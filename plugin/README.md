# slate for Claude Code

A Claude Code plugin that brings the slate board into every session:

- **MCP server**: registers `slate mcp` as the `slate` server (`plugin:slate:slate` in `/mcp`).
- **`/slate:work [item]`**: takes an item (a key like `SLT-42`, a bare number, or none for `get_next`)
  from the board to a commit: `slate start`, read its details and spec refs, implement, commit with
  `slate: <KEY>`, and move it to the first review column (or `slate done --commit HEAD` when you say
  it is finished).
- **SessionStart hook**: on a `slate/<KEY>-…` branch, adds the item (`slate show`: key, title,
  column, details, refs, commits) to the session's context. Silent otherwise.
- **Status line script**: `slate: SLT-42 · Ship the importer · in_motion` on an item branch.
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

Both scripts are POSIX `sh` and need only `git` and `slate`:

- They never start a slate server: they run slate with `SLATE_NO_START=1`, so with no server running
  they print nothing.
- They always exit 0 and print nothing on any failure: no `slate` on `PATH`, not a git repository, a
  branch naming no item of the project, or an error.
- They kill slate after a timeout: `SLATE_HOOK_TIMEOUT` (default 3 s) for the hook,
  `SLATE_STATUS_TIMEOUT` (default 2 s) for the status line. The hook also has a 5 s `timeout` in
  `hooks/hooks.json` as a backstop.

## Layout

```
plugin/
├── .claude-plugin/plugin.json   manifest
├── .mcp.json                    the slate MCP server (slate mcp)
├── hooks/hooks.json             SessionStart → scripts/session-start.sh
├── skills/work/SKILL.md         /slate:work
└── scripts/
    ├── lib.sh                   shared helpers (timeout, branch key, cwd from stdin JSON)
    ├── session-start.sh
    └── statusline.sh
```

The marketplace that lists it is `.claude-plugin/marketplace.json` at the repository root. Check
both with `claude plugin validate ./plugin` and `claude plugin validate .`; the scripts are tested in
`packages/cli/test/plugin.test.ts`.
