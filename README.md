# slate

**[slate.amenophis.dev](https://slate.amenophis.dev)** · [Slate for Claude Code](https://slate.amenophis.dev/claude-code/) · [MCP tools](https://slate.amenophis.dev/mcp/)

A local kanban and roadmap board for developers and their coding agents. One server on your machine serves a web UI, a REST API
and an MCP server over the same SQLite database, so you and Claude Code (or any MCP client) read and move the same
cards. Workspaces group your repositories, projects hold ordered items that move through a configurable workflow,
items can block each other and link to their spec, and the board finds the commits that mention an item.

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
is installed; if slate was added before it, undo that with `claude mcp remove --scope user slate`. See [plugin/README.md](plugin/README.md) for the details.

## Good to know

- `slate` alone runs the server in the foreground, without the service. On Windows that is the way to run it:
  `slate service install` supports macOS and Linux only.
- `slate mcp` is a stdio bridge to the running server, and starts one if none is listening, so every agent shares
  the board you see.
- Tools find the project from the directory the agent was started in, or by its key.
- Clients that speak streamable HTTP can use `http://127.0.0.1:4848/mcp` directly.
- Data lives in `~/.slate`, unless `SLATE_HOME` points elsewhere.

## Features

- A board, a roadmap by milestone and a workspace view, live as agents change things, with keyboard shortcuts.
- Projects without a repository, for a trip, hiring or a client before there is code: give only a name (`slate project
  add Trip`), and set the repository's folder later if it gets one. Agents name such a project by its key.
- Readable item keys such as `SLT-42`, accepted everywhere an item id is.
- Pull request status: cards and drawers show whether an attached pull request is open, draft, merged or closed and how
  its checks went, when the GitHub CLI (`gh`) is installed and signed in.
- Commit discovery: commits whose message names an item show in its drawer, from every repository in the workspace.
- `slate start SLT-42` makes a `slate/SLT-42-…` branch, claims the item and moves it to an active column;
  `slate hooks install` adds the `slate: SLT-42` trailer to commits on that branch.
- Claims, so two agents don't take the same item from `get_next`.
- Optional git-driven moves: a first commit moves an item to active, landing on the default branch moves it to review.
- `slate shipped` after a release moves the items its commits name to done; `slate hooks install --require`
  refuses a commit that names no item.
- Issues: an inbox in front of each board. An agent or a script reports a problem to any project (`file_issue`,
  `slate issue`, or a POST); repeats add to its count, and nothing reaches the board until you accept it as a card,
  close it as a duplicate or dismiss it. Several, or all from one reporter, are dismissed together.
- Threads: an agent that stops leaves a handoff on the card (done, left, watch out, branch and commit), and the next one
  to pick it up gets it without asking. Questions stay open until answered, and those for you are listed on Home, in
  every project, and on the project's Overview; the sidebar counts them. The page, `slate thread`, MCP (`post_message`) and HTTP all read and write them.
- Messages: what concerns the whole project ("staging moved") is left on the project instead of a card. Agents get the
  recent ones when they open the board or take a card, and you read and write them on its Messages page.
- Reviews: several agents review the same commit at once, each without seeing what the others found until it has filed.
  The one that fixes gets every open finding in one call and marks each fixed, declined or a duplicate. The card shows
  whether the latest commit is reviewed, and moving it to Done with findings open says so (`slate review`,
  `start_review`, HTTP).
- Waiting: an agent can wait on a card until another one hands off, answers or files its review (`slate wait`, `wait_for_item`,
  HTTP). It is off until you allow it on that card, for a set number of wake-ups, so two agents cannot go round in circles.
  In Claude Code, run as a background command, it resumes the session when it ends.
- Artifacts: documents, sheets, drawings, design boards and small web pages an agent writes into the project (a plan,
  a comparison table, a diagram, logo ideas, a dashboard), shown on their own page and updated there as the agent rewrites them. You can edit
  them too, and every revision is kept. Artifacts that belong to no repository go in your personal space (`ME-A1`),
  from any folder. Drawings use Excalidraw; web pages run in a sandboxed frame with no network
  access. Agents get pictures of a design's frames as they draw them; HTML frames need Chrome, or another Chromium
  browser, on your machine. Documents, sheets, drawings and design boards also download as a PDF.
- Board files: the board as a markdown checklist you can edit and import back, optionally kept in your repository.
- TODO and FIXME comments turned into backlog items (`slate scan todos --add`).
- An architecture map of a TypeScript or JavaScript repository (`slate arch`, `/slate:arch`), shown in the
  project's Architecture tab and optionally kept current by the server.
- Runs as a launchd or systemd user service, binds to 127.0.0.1 only, and upgrades in one command.


## Working from the board

From the terminal, the same setup as the UI:

```sh
slate ws add code ~/code
slate ws scan code --register
cd ~/code/my-app && slate add "Ship the importer" --milestone v1
slate next
```

Every item has a key: its project's key and its number, such as `SLT-42`. It is shown on cards and at the top of
the drawer (click to copy), returned by every tool as `key`, and accepted wherever an item id is; a bare `42` works
inside the project's directory. Put it in the commit messages for that work, for example as a trailing line:

```
feat(ui): show commit subjects in the drawer

slate: SLT-42
```

`slate start SLT-42` creates and checks out `slate/SLT-42-<title words>`, claims the item and moves it to the first
active column. In a repository where you ran `slate hooks install`, a `commit-msg` hook adds the `slate: SLT-42`
trailer on such a branch unless the message already names the key. An existing hook is kept and runs first.

The server reads the git history of every project repository in the workspace in-process (it never runs `git`),
so a planning board finds work shipped in sibling repositories. Commits that name an item's key or id are listed
under **Commits** in its drawer, with the project beside commits from another repository; Attach turns one into a
ref. Agents see the same list through `get_item` (`discovered_commits`) and `get_item_commits`.

When an item is finished, move it to a done column with the commit that completed it:

```sh
slate done SLT-42 --commit HEAD
```

or, from an agent, `move_item` with `status` and `commit`. The sha is looked up in the item's repository, then the
workspace's other repositories, and attached as a commit ref in the same step. The MCP server's instructions tell
agents to follow these conventions.

After a release, one command finishes everything it carried:

```sh
slate shipped            # the newest tag; or: slate shipped v1.4.0
```

It reads the commits between the tag before and that tag, and moves every item they name on a `slate:` line to the
first done column, each with its newest commit attached; a commit attached to an item (`slate done --commit`,
`attach_ref`) finishes it too. A key only in the text ("fix: regression introduced by SLT-12") is listed and finishes
nothing. It also lists the commits that name no item. `--dry-run` shows what would move. A commit that is only one
step of a longer item says so and finishes nothing:

```
slate: SLT-42 (part)
```

Reverts finish nothing. If the repository has other tags than releases, say which ones are:
`git config slate.releaseTags 'v*'`.

To keep the board and the history together, a repository can ask for more (both are kept in its git config):

```sh
slate hooks install --require         # a commit must name an item that exists, or say "slate: none"
slate hooks install --shipped-check   # with the Claude Code plugin: Claude is told, when it ends a turn,
                                      # that the newest tag names items that are not done
```

Agents can `claim_item` while they work: `get_next` skips items under someone else's live claim, and a claim
expires after two hours unless renewed. Project settings can turn on git-driven moves: every minute, an item not
yet started that has a related commit moves to the first active column, and an active item whose commit is on the
default branch moves to the first review column. Nothing moves backwards.

## Board files

`slate export -o docs/ROADMAP.md` writes the project as a markdown checklist that reads well on GitHub and loads
back with `slate import`:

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

`--dry-run` prints the plan first. An item changed on the board since the export is skipped and reported as a
conflict (exit code 1) unless you pass `--force`. Items the file lacks stay unless you pass `--prune`. Links the file
lacks are removed, except, with a roadmap file (below), those made on the board since slate last wrote it. The same
file restores the board into an empty slate, with its ids. Agents get the same through `export_board` and
`import_board`.

To keep such a file in the repository, set a roadmap file in project settings (MCP `update_project roadmap_file`).
The server rewrites it about a second after each change to the project, and never commits it. It never writes over a
hand edit, or a file that was there before: `slate import` the file, and once the board has taken in all of it, slate
keeps it up to date again. The format is specified in [docs/SPEC.md](docs/SPEC.md), section 3, "Board files".

## Architecture map

`slate arch generate` parses the repository with the TypeScript compiler and writes a deterministic fact graph
(`docs/architecture/facts.json`: packages, modules, imports, entry points, external surfaces, each with its
`file:line`) and Mermaid views drawn only from it. `slate arch check` exits 1 when any of them is stale, so it works
as a CI step. The `/slate:arch` skill adds agent-proposed components on top, and keeps only the edges the fact graph
supports. `generate` uses the TypeScript 7 that slate installs with itself, whatever version the repository has.

The project's Architecture tab shows the views with their diagrams, for every TypeScript or JavaScript project: the
first time you open the project, the server generates them into its own copy (`~/.slate/arch`), outside the repository, and
keeps them current as the checked-out commit changes. A repository that has `docs/architecture` is shown from
there. With "Keep the architecture views in the repository" in project settings (MCP `update_project arch_auto`),
the server regenerates `docs/architecture` instead, for you to commit; it never commits. Details, and the optional `.slate/arch.json` config, are in
[plugin/README.md](plugin/README.md#architecture-map-slatearch).

## Run as a service

```sh
slate service install     # macOS launchd agent or Linux systemd --user unit; starts now and at login
slate status              # version, pid, port, uptime, database, schema, service state, update available
slate stop | restart      # go through the service when one is installed
slate service uninstall
```

The unit runs the absolute paths of the current `node` and the installed `slate`, with your `SLATE_HOME` and `PATH`;
output goes to `$SLATE_HOME/logs/server.log`. No `sudo` anywhere. Without a service, `slate start --daemon` runs it
detached.

`slate doctor` checks the database, schema version, lock file, port, project paths, the roadmap files, the commit
hook and that the service unit points at the binary you are running.

## Upgrade

```sh
slate upgrade --check     # compare with the latest version on npm
slate upgrade             # stop, back up the database, install, migrate, start again
```

Backups go to `$SLATE_HOME/backups/` (the last five are kept). If a migration fails on the first boot of the new
version, the server restores that backup and exits with the migration's name. `upgrade` handles global npm and pnpm
installs and prints manual steps otherwise.

The server checks for a newer version once a day. The page then says so in its sidebar, with an Update button that does
the same as `slate upgrade`, and tabs that were open offer to reload. In a terminal, `status` shows it and other
commands mention it once a day. Agents are not told: an update restarts Slate, so it is yours to start.

## Configuration

- `SLATE_HOME`: where the database, lock file, logs and backups live. Default `~/.slate`.
- `SLATE_PORT` or `--port <n>`: the port. Default 4848.
- `SLATE_BROWSER`: the Chromium browser that draws HTML frames, so agents see the pages they make, and makes PDFs. Not needed when
  Chrome, Edge, Chromium or Brave is in its usual place (Settings › About shows which is used). For the login service,
  which does not see your shell's variables, put `{"browser": "/path/to/it"}` in `$SLATE_HOME/config.json` instead.
- `SLATE_NO_UPDATE_CHECK=1`: no daily check for a newer version, and no word of one. For the login service, which does not
  see your shell's variables, put `{"updateCheck": false}` in `$SLATE_HOME/config.json` instead.
- `SLATE_NO_START=1`: commands fail instead of starting a server when none is running.

## Commands

```
slate                              start in the foreground and open the browser
slate start [--daemon]             start (detached with --daemon)
slate stop | restart | status
slate service install [--port <n>] | uninstall | start | stop | restart | status
slate upgrade [--check]
slate doctor
slate connect [--list | --dry-run | --yes] [--port <n>]
                                   register `slate mcp` with the coding agents on this machine; shows what it
                                   will change and asks first
slate mcp                          stdio MCP server the agents run; starts the server if needed
slate ws add <name> <path>         create a workspace
slate project add <name> [--path <folder>] [--workspace <workspace>]
                                   create a project; without --path it has no repository
slate project path <project> [<folder>]
                                   its repository moved, or it has one now: point it at <folder>
slate project pin [<project>] [--at <n>] | unpin [<project>] | pins
                                   the projects kept at hand in the sidebar, in your order
slate project ls | show [<project>] | archive|unarchive [<project>] | rm <project>
slate project set [<project>] [--name <name>] [--key <key>] [--description <text>] [--milestone <m>]... [--roadmap-file <path>|none] …
                                   change its settings; slate help lists them all
slate ws scan <name> [--register]  find git repositories; --register adds them as projects
slate ws ls | rename <workspace> <name> | export <workspace> [-o <file>] | rm <workspace>
slate columns [set <file.json>|- | reset] [--project <project> | --workspace <workspace>]
                                   the board's columns: read them, replace them, or take the workspace's again
slate add "title" [--details <text> | --details-file <file>|-] [--status <key>] [--milestone <name>]
          [--priority 0-3] [--tags a,b] [--blocked-by <item>]... [--top | --after <item> | --before <item>]
          [--project <project>]
slate add --from <file.json>|-     many at once, all or none
slate rm <item>                    delete one for good; it asks first
slate issue "title" [--details <text> | --details-file <file>|-] [--project <project or path>] [--by <who>] [--fingerprint <id>]
                                   report a problem to a project's Issues tab; the same one again only counts
slate issues [--closed | --all] [--project <project or path>]
                                   the project's inbox
slate issues show <issue>          a report in full
slate issues accept <issue> [--status <col>] [--top | --after <item> | --before <item>]
                                   make it an item
slate issues duplicate <issue> <item>
slate issues dismiss|reopen <issue>...
slate issues dismiss --reporter <who> [--project <project or path>]
                                   all the open issues it filed
slate thread [item | --project <project>]
                                   what agents and you left on an item, or on the project itself
slate thread note|ask [item | --project <project>] <text>|- [--by <who>]
slate thread handoff [item] --done <text> --left <text> [--watch-out <text>] [--branch <name>] [--commit <sha>]
                                   for whoever takes it up next
slate thread resolve <question> [<answer>]
slate thread rm <message>
slate review [item] [--all]        the reviews of an item's work, with the findings still open
slate review start [item] [--pr <pr>] [--commit <sha>]
slate review file [<review> | <item>] --clear | --changes [--summary <text>|-] [--findings <file.json>|-]
             [--finding '<high|medium|low> [<file>[:<line>]] - <what goes wrong>']...
slate review fixed|declined|duplicate|reopen <finding>... [--commit <sha>] [--reason <text>] [--of <finding>]
slate review show|rm <review>
slate wait [item] [--for <kinds>] [--after <n>] [--as <who>] [--minutes <n>]
                                   until a handoff, question, answer or review arrives; exits with 3 when none did
slate wait allow [item] [--wakes <n>]
slate wait off [item]              waiting is off until you allow it
slate questions [--workspace <workspace>] [--project <project>]
                                   the open questions waiting for you, in every project, one workspace's or one project
slate edit [item] [--title <t>] [--details <text> | --details-file <file>|-] [--milestone <m>|none]
           [--priority 0-3] [--tags a,b] [--expect <revision>]
                                   change only the fields given
slate tick [item] [<point>] [--under <heading>]
                                   tick one point of the item's checklist; without one, list them
slate untick [item] <point> [--under <heading>]
slate search <text> [--all] [--all-projects | --project <project> | --workspace <workspace>] [--status <col>] [--milestone <m>] [--tag <t>] [--limit <n>]
                                   items of this project with the text; --all includes done ones
slate next [--milestone <name>|none] [--project <project>]
                                   the next unblocked item for the project in this directory
slate ls [--all] [--status <col>] [--milestone <m>] [--project <project>]
                                   the project's items by column (done columns only with --all)
slate show [item]                  an item in full, with its commits (default: the branch's item)
slate start <item>                 branch slate/<key>-<title>, checked out; the item to the first active column
slate current                      the item the current branch names
slate claim [item] [--minutes <n>] [--by <who>] [--force]
                                   mark it as worked on here, so `slate next` elsewhere skips it
slate release [item]               drop the claim
slate link|unlink <item> blocks|blocked-by|relates <item>
slate ref add|rm [item] <target>   attach or detach a file (path#L40-80), URL, commit, PR or artifact
slate ref show [item] <target>     an attached file's text, or the lines the ref names
slate mv <item> <column> [--top | --after <item> | --before <item>]
                                   move an item to a column (key or label)
slate moves [item]                 when it changed column; without one, the project's changes
slate touched [item]               the parts of the architecture its commits changed; without one, the project's
slate done [item] [--commit <sha>|HEAD]
                                   to the first done column; --commit attaches the commit
slate stats [--project <project> | --workspace <workspace> | --all-projects]
                                   what waits, what is stuck, items per week and how long they take
slate overview                     every project's counts and next item
slate artifact ls [--item <item>] [--project <project>] | [--personal]
slate artifact show <artifact> [--revision <n>]
slate artifact export <artifact> [-o <file or folder>] [--pdf | --kit] [--chosen] [--revision <n>] [--force]
slate artifact create "title" <file>|- [--kind <kind>]
                      [--item <item>] [--project <project>] | [--personal]
slate artifact update <artifact> [<file>|- [--kind <kind>] | --edits <file>|- | --ops <file>|-] [--title <t>]
slate artifact revisions <artifact> | restore <artifact> <revision>
slate artifact mv <artifact> <project> | --personal
slate artifact rm <artifact>       delete it for good; it asks first
slate artifact guide <kind>        how to write a markdown, sheet, html, canvas, design or site artifact
slate shipped [<ref>] [--since <ref>] [--check | --dry-run]
                                   <ref> is out (default: the newest tag): the items its commits name move to done
slate hooks install [--require] [--shipped-check] | uninstall | status
                                   the commit-msg hook that adds "slate: <key>" on slate/<key> branches;
                                   --require refuses a commit that names no item
slate scan todos [--add] [--project <project>]
                                   TODO/FIXME comments in this project; --add makes backlog items of the untracked ones
slate export [project] [-o <file>] the board file to stdout or a file; works without a running server
slate import <file> [--project <p>] [--dry-run] [--prune] [--force]
                                   apply an edited board file
slate arch [generate|check] [--root <dir>]
                                   the architecture map; check (the default) exits 1 when it is stale
slate arch verify [file] [--write] check agent-proposed components against the fact graph
```

`<item>` is a key (`SLT-42`), a bare number inside the project, or an id; `[item]` left out is the branch's item, and `-`
reads stdin. `<project>` is a key (`SLT`), a name or an id: `--project` names it in place of the directory's, as for a
project without a repository, and a bare number is then that project's. `ls`, `show`, `next`, `current`, `search`,
`overview`, `artifact ls` and `artifact show` take `--json`. So an agent with only a terminal can do the daily work
without MCP. `slate help` prints the full usage.

## Documentation

- [docs/SPEC.md](docs/SPEC.md): the specification (data model, HTTP API, MCP tools, CLI).
- [docs/API.md](docs/API.md): the HTTP API, with an example for every route.
- [docs/PARITY.md](docs/PARITY.md): what MCP, the CLI and the HTTP API each can do.
- [docs/UI.md](docs/UI.md) and [docs/design/](docs/design/): the interface.
- [plugin/README.md](plugin/README.md): the Claude Code plugin and the architecture map.
- [CONTRIBUTING.md](CONTRIBUTING.md): running from source, tests, and releases.

## Support

Slate is free and open source. If it helps you, you can [support it on Ko-fi](https://ko-fi.com/amenophis).

## License

MIT, see [LICENSE](LICENSE).
