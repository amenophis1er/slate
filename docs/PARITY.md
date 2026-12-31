# What each surface can do

Slate has three ways in: the MCP server for agents, the `slate` command for a terminal, and the HTTP API for scripts and
Slate's own page. What one can do, the others can too, unless a row says why not.

A test (`packages/cli/test/parity.test.ts`) reads this file. It fails when a tool, a command or a route is missing from
it, when one it names does not exist, and when an empty cell (—) has no reason beside it; a new command is noticed by
its type check. So a new capability starts with a row here. The test sees names, not options or the variants of one
command (`archive` and `unarchive`, `link` and `unlink`): those are the reviewer's to notice.

Routes are under `/api`, but for `/mcp`, `/sites` and `/pages`, which are at the root. Details are in [SPEC.md](SPEC.md), sections 5, 6 and 8.

## Workspaces and projects

| To | MCP | CLI | HTTP | Left out, and why |
|---|---|---|---|---|
| list workspaces | `list_workspaces` | `slate ws ls` | `GET /workspaces` `GET /workspaces/:id` | |
| create one | `create_workspace` | `slate ws add` | `POST /workspaces` | |
| rename one | `update_workspace` | `slate ws rename` | `PATCH /workspaces/:id` | |
| follow its folder to another place | `update_workspace` | `slate ws path` | `PATCH /workspaces/:id` | |
| delete one | `delete_workspace` | `slate ws rm` | `DELETE /workspaces/:id` | |
| find its repositories | `scan_workspace` | `slate ws scan` | `POST /workspaces/:id/scan` | |
| export all its projects as one text | — | `slate ws export` | `GET /workspaces/:id/export.md` | MCP: it can be far larger than an agent can read; `export_board` gives one project. |
| see every project at a glance | `get_overview` | `slate overview` | `GET /overview` | |
| see how it is going, over time | — | `slate stats` | `GET /stats` `GET /projects/:id/stats` | MCP: it says how the work went, not what to do next, and tool definitions are near their size limit; an agent runs `slate stats --json`. |
| list projects | `list_projects` | `slate project ls` `slate project pins` | `GET /projects` | |
| read one's settings | `list_projects` | `slate project show` | `GET /projects/:id` | |
| create one | `create_project` | `slate project add` | `POST /projects` | |
| change its settings and milestones | `update_project` | `slate project set` | `PATCH /projects/:id` | |
| follow its repository to another place | `update_project` | `slate project path` | `PATCH /projects/:id` | |
| pin and unpin it | `update_project` | `slate project pin` `slate project unpin` | `PATCH /projects/:id` | |
| archive it and bring it back | `update_project` | `slate project archive` | `PATCH /projects/:id` | |
| delete it | `delete_project` | `slate project rm` | `DELETE /projects/:id` | |
| know where a directory is | `resolve_context` | `slate current` `slate project show` | `GET /context` | |
| read a project's columns | `get_board` | `slate columns` | `GET /projects/:id/statuses` | |
| read a workspace's own | — | `slate columns` | `GET /workspaces/:id/statuses` | MCP: an agent works in a project, and `get_board` gives the workspace's where the project has none of its own. |
| change the columns | `set_statuses` | `slate columns set` `slate columns reset` | `PUT /projects/:id/statuses` `PUT /workspaces/:id/statuses` | |

## Items

| To | MCP | CLI | HTTP | Left out, and why |
|---|---|---|---|---|
| read the board | `get_board` | `slate ls` | `GET /projects/:id/board` | |
| read one item | `get_item` | `slate show` | `GET /items/:id` | |
| search | `search_items` | `slate search` | `GET /items` | |
| get the next one | `get_next` | `slate next` | `GET /projects/:id/next` | |
| add one | `add_item` | `slate add` | `POST /items` | |
| add many at once | `add_items` | `slate add --from` | `POST /items` | |
| edit one | `update_item` | `slate edit` | `PATCH /items/:id` | |
| read and tick its checklist | `tick_item` | `slate tick` | `GET /items/:id/checklist` `POST /items/:id/checklist` | |
| move it, or finish it | `move_item` | `slate mv` `slate done` | `POST /items/:id/move` | |
| delete it | `delete_item` | `slate rm` | `DELETE /items/:id` | |
| claim it and let it go | `claim_item` `release_item` | `slate claim` `slate release` | `POST /items/:id/claim` `POST /items/:id/release` | |
| begin it on a branch of its own | — | `slate start <item>` | — | It works in a checkout with git. An agent runs it in its terminal, or makes the branch and calls `move_item` and `claim_item`. |
| link items | `link_items` `unlink_items` | `slate link` | `POST /items/:id/links` `DELETE /items/:id/links/:toId/:kind` | |
| attach and detach a file, page, commit, pull request or artifact | `attach_ref` `remove_ref` | `slate ref add` `slate ref rm` | `POST /items/:id/refs` `DELETE /items/:id/refs/:refId` | |
| read an attached file | `read_ref` | `slate ref show` | `GET /items/:id/refs/:refId/content` | |
| see its commits | `get_item_commits` | `slate show` | `GET /items/:id/commits` | |
| see the state of its pull requests | `get_item` | `slate show` | `GET /items/:id/prs` | |
| see when it changed column | `get_item` | `slate moves` | `GET /items/:id/moves` | |
| see a whole project's changes of column | — | `slate moves` | `GET /projects/:id/moves` | MCP: a long list that says what the user did, not what to do next. |
| see which components were changed | `get_touched_components` | `slate touched` | `GET /items/:id/components` `GET /projects/:id/touch` | |
| see the commits and pull requests of every item | — | — | `GET /projects/:id/commits` `GET /projects/:id/prs` | They draw the marks on the page's cards. Elsewhere one item is asked for at a time, and `git log` has the rest. |
| export and import the board as a file | `export_board` `import_board` | `slate export` `slate import` | `GET /projects/:id/export.md` `POST /projects/:id/import` | |
| know whether the roadmap file is up to date | — | `slate doctor` | `GET /projects/:id/roadmap-file` | MCP: an agent edits that file; slate warns the user when the two differ. |
| find TODO comments | `scan_todos` | `slate scan todos` | `POST /projects/:id/scan-todos` | |
| finish what a release contains | — | `slate shipped` | — | It reads the tags of a checkout. An agent runs it in its terminal. |

## Working together

| To | MCP | CLI | HTTP | Left out, and why |
|---|---|---|---|---|
| read an item's thread | `read_thread` | `slate thread` | `GET /items/:id/messages` `GET /messages/:id` | |
| write in it | `post_message` | `slate thread note` | `POST /items/:id/messages` | |
| read what is on a project itself | `read_thread` | `slate thread` | `GET /projects/:id/messages` | |
| leave a message on a project | `post_message` | `slate thread note` | `POST /projects/:id/messages` | |
| settle a question | `resolve_question` | `slate thread resolve` | `POST /messages/:id/resolve` | |
| delete a message | — | `slate thread rm` | `DELETE /messages/:id` | MCP: what was left for others is the user's to remove; an agent writes another. |
| see the questions waiting for the user | `read_thread` | `slate questions` | `GET /questions` | |
| wait for the next word on an item | `wait_for_item` | `slate wait` | `POST /items/:id/wait` | |
| allow that waiting | — | `slate wait allow` | `PUT /items/:id/wakes` | MCP: only the user decides how often agents may wake each other. |
| read reviews | `read_reviews` | `slate review` `slate review show` | `GET /items/:id/reviews` `GET /reviews/:id` | |
| start and file one | `start_review` `file_review` | `slate review start` `slate review file` | `POST /reviews` `POST /reviews/:id/file` | |
| settle its findings | `settle_findings` | `slate review fixed` | `POST /findings/settle` | |
| delete a review | — | `slate review rm` | `DELETE /reviews/:id` | MCP: as for messages. A finding that is wrong is declined, with the reason. |
| file an issue | `file_issue` | `slate issue` | `POST /projects/:id/issues` | |
| read the inbox | `triage_issues` | `slate issues` `slate issues show` | `GET /projects/:id/issues` `GET /issues/:id` | |
| decide on an issue | `triage_issues` | `slate issues accept` | `POST /issues/:id/triage` | |
| dismiss or reopen several at once | `triage_issues` | `slate issues dismiss` | `POST /projects/:id/issues/triage` | |

## Artifacts

| To | MCP | CLI | HTTP | Left out, and why |
|---|---|---|---|---|
| list them | `list_artifacts` | `slate artifact ls` | `GET /projects/:id/artifacts` | |
| read one | `read_artifact` | `slate artifact show` | `GET /artifacts/:id` | |
| learn how to write a kind | `get_artifact_guide` | `slate artifact guide` | `GET /artifact-guides/:kind` | |
| create one | `create_artifact` | `slate artifact create` `slate site push` | `POST /projects/:id/artifacts` | |
| change it | `update_artifact` | `slate artifact update` `slate site push` | `PATCH /artifacts/:id` | |
| see its earlier revisions | `read_artifact` | `slate artifact revisions` | `GET /artifacts/:id/revisions` | |
| go back to one | `update_artifact` | `slate artifact restore` | `POST /artifacts/:id/restore` | |
| save it as a file, a PDF or a kit | `export_artifact` | `slate artifact export` | `GET /artifacts/:id/download` `GET /artifacts/:id/zip` `GET /artifacts/:id/pdf` `GET /artifacts/:id/kit` | |
| move it to another project | `move_artifact` | `slate artifact mv` | `POST /artifacts/:id/move` | |
| delete it | `delete_artifact` | `slate artifact rm` | `DELETE /artifacts/:id` | |
| know which frame the user has open | `get_focus` | `slate artifact focus` | `GET /focus` | |
| use the personal space | `create_artifact` | `slate artifact ls` | `GET /personal` `POST /personal` | |
| draw one in a browser | — | — | `POST /artifacts/:id/focus` `POST /artifacts/:id/fonts` `GET /artifacts/:id/print` `GET /sites/:ref` `GET /sites/:ref/*` `GET /pages/:ref` `GET /pages/:ref/:frame` | What Slate's own page asks for to show, print and draw artifacts. |

## The architecture map

| To | MCP | CLI | HTTP | Left out, and why |
|---|---|---|---|---|
| make it, check it | — | `slate arch` | `GET /projects/:id/architecture-status` `POST /projects/:id/architecture-generate` | MCP: the map is files of the repository; an agent runs the command, or the plugin's /slate:arch. |
| read it | — | — | `GET /projects/:id/architecture` `GET /projects/:id/architecture/:name` | It is markdown in `docs/architecture`, which a terminal and an agent read as files. |

## Slate itself

| To | MCP | CLI | HTTP | Left out, and why |
|---|---|---|---|---|
| know that it runs, and which version | — | `slate status` `slate version` | `GET /health` | MCP: an agent whose tools answer knows it. |
| follow changes as they happen | — | — | `GET /events` | A stream: MCP has `wait_for_item`, a terminal `slate wait`. |
| update it | — | `slate upgrade` | `GET /update` `POST /update` | MCP: an update restarts the server under every agent, so the user starts it. |
| connect agents to it | — | `slate connect` | `GET /agents` | MCP: an agent that asks is connected. HTTP only tells what there is; the command changes the agents' own files. |
| serve MCP | — | `slate mcp` | `POST /mcp` `GET /mcp` `DELETE /mcp` | This is the MCP server. |
| start it, stop it, look after it | — | `slate start` `slate stop` `slate restart` `slate service` `slate doctor` | — | A server that is not running cannot be asked, and one that is should not be stopped by what it serves. |
| have commits name their item | — | `slate hooks` | — | It changes the git configuration of a checkout. |
| get help | — | `slate help` | — | MCP has its own instructions, and the API [its reference](API.md). |
