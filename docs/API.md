<!-- Made by packages/server/test/reference. Change the words there, then:
     SLATE_WRITE_DOCS=1 pnpm --filter @slate/server exec vitest run test/reference -->

# The HTTP API

Slate's server answers HTTP on your own machine. Its page is made with this API, and your scripts can use all of it.

**The address** is `http://127.0.0.1:4848`, while slate runs (`slate status` tells the port if you chose another). It answers
this machine only. There is no password: whoever can run programs here can use it. A request whose `Host` is not
`127.0.0.1` or `localhost` with that port is refused with 403, and so is one from another website's page (its `Origin` is
not slate's), so a site you visit cannot reach your board.

**Requests and answers** are JSON, unless a route says otherwise. Send `content-type: application/json` with a body. A true or
false in the address is written `true` or `false`.

**Ids and keys.** Everything has an id that never changes. Projects, items and what they hold also have a key that people read:
`WEB`, `WEB-1` (an item), `WEB-A1` (an artifact), `WEB-I1` (an issue), `WEB-M1` (a message), `WEB-R1` (a review). `:id` in a
route takes either.

**Revisions.** Items and artifacts have a `revision` that goes up with each change. To be sure that you do not write over
what someone else did, send the one you read as `expectedRevision`: if it has changed since, nothing is written and you get
409 `conflict`, with what is there now in `data`. Without it, the last to write wins.

**Times** are ISO 8601, in UTC.

**Unknown fields.** Changing a workspace or a project, issues, threads, waiting and reviews refuse a field they do not know. The
other routes ignore it, so read the answer to see that what you meant was done. Answers may gain fields in a later version: skip those you do not know.

**Other ways in.** Agents have [MCP](SPEC.md#6-mcp-server), and a terminal has the `slate` command. [PARITY.md](PARITY.md) says what each can do.

## Errors

An error has a status of 400 or more, and says what is wrong in words and with a code. (`/sites` and `/pages`, which a browser opens, say it in plain text.)

```json
{
  "error": {
    "code": "not_found",
    "message": "item WEB-99 not found",
    "data": { "id": "WEB-99" }
  }
}
```

| Code | Status | |
|---|---|---|
| `not_found` | 404 | There is nothing with that id or key. |
| `invalid_argument` | 400 | A field is missing, unknown or out of its limits. `data.issues` says which. |
| `invalid_anchor` | 400 | The item in `after` or `before` is not in that column. |
| `conflict` | 409 | It changed since you read it, or it is not in the state this needs. |
| `claimed` | 409 | Someone else holds the item. `data` says who, and until when. |
| `containment` | 400 | The folder is not where it must be, such as a project outside its workspace. |
| `status_in_use` | 409 | A column that would go away still has items: say where they go in `remap`. |
| `milestone_in_use` | 409 | The same for a milestone. |
| `inbox_full` | 409 | The project has as many open issues as it takes. |
| `thread_full` | 409 | The item, or the project, has as many messages as it takes. |
| `reviews_full` | 409 | The item has as many reviews as it takes. |
| `wakes_off` | 409 | The user has not allowed waiting on the item, or its wake-ups are used up. |
| `link_cycle` | 409 | The items would block each other in a circle. |
| `no_project` | 400 | The directory is in a workspace, but in no project. 404 from `GET /api/context`. |
| `no_context` | 400 | The directory is in no workspace. 404 from `GET /api/context`. |
| `sandbox` | 400 | A file outside the project was asked for. |
| `browser` | 503 | There is no browser to print with, or it failed. |
| `too_large` | 400 | A file or a text is over its limit. |
| `schema_too_new` | 400 | The database was written by a newer slate. |
| `forbidden` | 403 | The request is not from this machine's own address, or only slate's page may ask this. |
| `internal` | 500 | Something failed in slate itself. The server's log says what. |

## The event stream

`GET /api/events` stays open and sends an event after each change, as [server-sent events](https://developer.mozilla.org/docs/Web/API/Server-sent_events).
`event:` is its type; `data:` is JSON with `type`, `workspaceId`, `projectId` (not when it concerns a whole workspace), `id` (of what changed),
`revision` when it has one, and `at`. It tells you *that* something changed; read the thing to know what it is now. A line that starts with `:` comes every
25 seconds, to keep the connection open. Events missed while you were away are not sent again: read what you need after you
connect.

| Type | The id is |
|---|---|
| `item.created` `item.updated` `item.moved` `item.deleted` | the item's |
| `item.messages` `item.reviews` `item.wakes` | the item's, whose thread, reviews or wake-ups changed |
| `ref.added` `ref.removed` | the reference's |
| `link.added` `link.removed` | the item linked to. Between two projects each gets one, with the other's item |
| `artifact.created` `artifact.updated` `artifact.deleted` | the artifact's |
| `issue.created` `issue.updated` | the issue's; the project's when several were dismissed or opened again at once |
| `project.created` `project.updated` `project.deleted` | the project's |
| `project.messages` | the project's, whose own messages changed |
| `workspace.created` `workspace.updated` `workspace.deleted` | the workspace's |
| `statuses.changed` | the project's or workspace's whose columns changed |
| `architecture.changed` | the project's |

## Recipes

### Add a card

The answer is the whole item. Its `key` is what you use from then on.

```bash
curl -s http://127.0.0.1:4848/api/items \
  -H 'content-type: application/json' \
  -d '{"projectId": "WEB", "title": "Renew the certificate", "tags": ["ops"]}'
```

```json
{
  "id": "eQJpmQsio5",
  "key": "WEB-1",
  "title": "Renew the certificate",
  "status": "backlog",
  "revision": 1,
  …
}
```

### File an issue from a script

For a program that finds a problem, here a `backup.sh` that fails. It goes to the project's Issues tab, not onto its board. With the same `fingerprint`, tomorrow's run counts it once more instead of filing it again.

```bash
./backup.sh || curl -s http://127.0.0.1:4848/api/projects/WEB/issues \
  -H 'content-type: application/json' \
  -d '{"title": "The backup failed", "reporter": "backup.sh", "fingerprint": "backup-failed"}'
```

```json
{
  "key": "WEB-I1",
  "title": "The backup failed",
  "state": "open",
  "count": 1,
  "outcome": "filed",
  …
}
```

### Move a card

`status` is the column's key; `GET /api/projects/WEB/statuses` lists them.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/move \
  -H 'content-type: application/json' \
  -d '{"status": "in_motion"}'
```

```json
{ "key": "WEB-1", "status": "in_motion", "revision": 2, … }
```

### List what is in motion

Any of the filters of *Search items* can be combined.

```bash
curl -s "http://127.0.0.1:4848/api/items?projectId=WEB&status=in_motion"
```

```json
[
  { "key": "WEB-1", "title": "Renew the certificate", "status": "in_motion", … }
]
```

### Follow changes live

Prints a line for each change to an item, until you stop it.

```bash
curl -sN "http://127.0.0.1:4848/api/events?projectId=WEB" | while read -r line; do
  case "$line" in
    "event: item."*) echo "$(date +%H:%M) ${line#event: }" ;;
  esac
done
```

## Every route

- [Workspaces](#workspaces): [create a workspace](#create-a-workspace), [list workspaces](#list-workspaces), [read a workspace](#read-a-workspace), [change a workspace](#change-a-workspace), [find the repositories in a workspace](#find-the-repositories-in-a-workspace), [export a workspace](#export-a-workspace), [see everything at a glance](#see-everything-at-a-glance), [delete a workspace](#delete-a-workspace)
- [Projects](#projects): [create a project](#create-a-project), [list projects](#list-projects), [read a project](#read-a-project), [find the project of a directory](#find-the-project-of-a-directory), [change a project](#change-a-project), [export a project](#export-a-project), [import a board file](#import-a-board-file), [find TODO comments](#find-todo-comments), [check the roadmap file](#check-the-roadmap-file), [delete a project](#delete-a-project)
- [Columns](#columns): [read a project's columns](#read-a-projects-columns), [change a project's columns](#change-a-projects-columns), [read a workspace's columns](#read-a-workspaces-columns), [change a workspace's columns](#change-a-workspaces-columns)
- [Items](#items): [add an item](#add-an-item), [search items](#search-items), [read an item](#read-an-item), [read the board](#read-the-board), [get the next item](#get-the-next-item), [change an item](#change-an-item), [read an item's checklist](#read-an-items-checklist), [tick a point](#tick-a-point), [move an item](#move-an-item), [claim an item](#claim-an-item), [let an item go](#let-an-item-go), [see an item's moves](#see-an-items-moves), [see a project's moves](#see-a-projects-moves), [see how a project is going](#see-how-a-project-is-going), [see how all projects are going](#see-how-all-projects-are-going), [see an item's commits](#see-an-items-commits), [see the commits of every item](#see-the-commits-of-every-item), [see which components an item changed](#see-which-components-an-item-changed), [see which components a milestone changed](#see-which-components-a-milestone-changed), [delete an item](#delete-an-item)
- [What an item points to](#what-an-item-points-to): [attach something](#attach-something), [read an attached file](#read-an-attached-file), [detach something](#detach-something), [see the state of an item's pull requests](#see-the-state-of-an-items-pull-requests), [see the state of every pull request](#see-the-state-of-every-pull-request), [link two items](#link-two-items), [unlink two items](#unlink-two-items)
- [Threads and waiting](#threads-and-waiting): [write in an item's thread](#write-in-an-items-thread), [read an item's thread](#read-an-items-thread), [leave a message on a project](#leave-a-message-on-a-project), [read a project's messages](#read-a-projects-messages), [read one message](#read-one-message), [see the questions waiting for the user](#see-the-questions-waiting-for-the-user), [settle a question](#settle-a-question), [delete a message](#delete-a-message), [allow waiting on an item](#allow-waiting-on-an-item), [wait for something on an item](#wait-for-something-on-an-item)
- [Reviews](#reviews): [start a review, or file one whole](#start-a-review-or-file-one-whole), [file a review](#file-a-review), [read an item's reviews](#read-an-items-reviews), [read one review](#read-one-review), [settle findings](#settle-findings), [delete a review](#delete-a-review)
- [Issues](#issues): [file an issue](#file-an-issue), [list a project's issues](#list-a-projects-issues), [read one issue](#read-one-issue), [decide on an issue](#decide-on-an-issue), [dismiss several issues](#dismiss-several-issues)
- [Artifacts](#artifacts): [create an artifact](#create-an-artifact), [read how to write a kind](#read-how-to-write-a-kind), [list a project's artifacts](#list-a-projects-artifacts), [read an artifact](#read-an-artifact), [change an artifact](#change-an-artifact), [list an artifact's revisions](#list-an-artifacts-revisions), [go back to a revision](#go-back-to-a-revision), [download an artifact](#download-an-artifact), [download a site](#download-a-site), [save an artifact as a PDF](#save-an-artifact-as-a-pdf), [save a design as pictures](#save-a-design-as-pictures), [say which frame is open](#say-which-frame-is-open), [read which frame is open](#read-which-frame-is-open), [move an artifact to another project](#move-an-artifact-to-another-project), [delete an artifact](#delete-an-artifact), [create the personal space](#create-the-personal-space), [read the personal space](#read-the-personal-space), [embed fonts in a picture](#embed-fonts-in-a-picture), [read what is printed](#read-what-is-printed), [open a site](#open-a-site), [open a page or a frame](#open-a-page-or-a-frame)
- [The architecture map](#the-architecture-map): [list the views](#list-the-views), [read a view](#read-a-view), [check the map](#check-the-map), [generate the map](#generate-the-map)
- [Slate itself](#slate-itself): [check that it runs](#check-that-it-runs), [follow changes](#follow-changes), [read about updates](#read-about-updates), [update slate](#update-slate), [see what agents get](#see-what-agents-get), [speak MCP](#speak-mcp), [MCP without sessions](#mcp-without-sessions)

## Workspaces

A workspace is a folder of repositories. They have no keys: use their ids.

### Create a workspace

`POST /api/workspaces`

Adds a folder that exists. It gets the default columns. Nothing in the folder is changed.

| In the body | Type | | What |
|---|---|---|---|
| `name` | text, up to 200 characters | required | What it is called. No two have the same name. |
| `rootPath` | text | required | The folder's absolute path. |

```bash
curl -s http://127.0.0.1:4848/api/workspaces \
  -H 'content-type: application/json' \
  -d '{"name": "Work", "rootPath": "/home/you/code"}'
```

Answers 201:

```json
{
  "id": "XzrZvIbzjZ",
  "name": "Work",
  "rootPath": "/home/you/code",
  "personal": false,
  "createdAt": "2026-03-02T09:05:00.000Z",
  "updatedAt": "2026-03-02T09:05:00.000Z",
  "missing": false
}
```

The examples below call its `id` `$WORKSPACE`.

### List workspaces

`GET /api/workspaces`

Every workspace, with how many projects it has. `missing` is true when its folder is gone.

```bash
curl -s http://127.0.0.1:4848/api/workspaces
```

```json
[
  {
    "id": "XzrZvIbzjZ",
    "name": "Work",
    "rootPath": "/home/you/code",
    "personal": false,
    "createdAt": "2026-03-02T09:05:00.000Z",
    "updatedAt": "2026-03-02T09:05:00.000Z",
    "missing": false,
    "projectCount": 0
  }
]
```

### Read a workspace

`GET /api/workspaces/:id`

One workspace.

```bash
curl -s "http://127.0.0.1:4848/api/workspaces/$WORKSPACE"
```

```json
{
  "id": "XzrZvIbzjZ",
  "name": "Work",
  "rootPath": "/home/you/code",
  "personal": false,
  "createdAt": "2026-03-02T09:05:00.000Z",
  "updatedAt": "2026-03-02T09:05:00.000Z",
  "missing": false
}
```

### Change a workspace

`PATCH /api/workspaces/:id`

Renames it, or follows its folder to another place.

| In the body | Type | | What |
|---|---|---|---|
| `name` | text, up to 200 characters |  | Another name. |
| `rootPath` | text |  | Where its folder is now. Its projects move with it, at the same places inside. |

```bash
curl -s -X PATCH "http://127.0.0.1:4848/api/workspaces/$WORKSPACE" \
  -H 'content-type: application/json' \
  -d '{"name": "Studio"}'
```

```json
{ "id": "XzrZvIbzjZ", "name": "Studio", "rootPath": "/home/you/code", … }
```

### Find the repositories in a workspace

`POST /api/workspaces/:id/scan`

Looks in the folder for repositories and changes nothing. `registered` says which are projects already.

```bash
curl -s -X POST "http://127.0.0.1:4848/api/workspaces/$WORKSPACE/scan"
```

```json
[
  { "path": "/home/you/code/app", "name": "app", "registered": false },
  { "path": "/home/you/code/tools", "name": "tools", "registered": false },
  { "path": "/home/you/code/website", "name": "website", "registered": false }
]
```

### Export a workspace

`GET /api/workspaces/:id/export.md`

All its projects as one markdown text, to read. To carry a board elsewhere, export one project.

```bash
curl -s "http://127.0.0.1:4848/api/workspaces/$WORKSPACE/export.md"
```

```markdown
# Studio

Root: `/home/you/code`
```

### See everything at a glance

`GET /api/overview`

Every workspace with its projects, and for each one its items counted by kind of column, the blocked ones, the open issues, the questions waiting for you and the next item.

```bash
curl -s http://127.0.0.1:4848/api/overview
```

```json
{
  "workspaces": [
    {
      "id": "XzrZvIbzjZ",
      "name": "Studio",
      "rootPath": "/home/you/code",
      "personal": false,
      "createdAt": "2026-03-02T09:05:00.000Z",
      "updatedAt": "2026-03-02T09:20:00.000Z",
      "missing": false,
      "projects": []
    }
  ]
}
```

### Delete a workspace

`DELETE /api/workspaces/:id`

Deletes it with its projects and all they have, for good. The files in its folder are not touched. `keptFolders` is there when slate kept folders for some that have files in them.

```bash
curl -s -X DELETE "http://127.0.0.1:4848/api/workspaces/$WORKSPACE"
```

```json
{ "ok": true }
```

## Projects

A project is usually a repository. Its key (`WEB`) begins the keys of all it has, and every `:id` below takes that key.

### Create a project

`POST /api/projects`

Adds a repository, or a project that has none.

| In the body | Type | | What |
|---|---|---|---|
| `workspaceId` | text |  | Its workspace. Default: the one `path` is in, or the only one there is. |
| `name` | text, up to 200 characters | required | What it is called. |
| `key` | text |  | 2 to 5 letters, for its keys. Default: made from the name. |
| `path` | text |  | The repository's absolute path, inside the workspace. Left out, the project has no repository. |
| `description` | text, up to 10,000 characters, or null |  | What it is, in a few words. |

```bash
curl -s http://127.0.0.1:4848/api/projects \
  -H 'content-type: application/json' \
  -d '{"name": "Website", "key": "WEB", "path": "/home/you/code/website"}'
```

Answers 201:

```json
{
  "id": "5bAEXdujbf",
  "personal": false,
  "noRepository": false,
  "key": "WEB",
  "gitTransitions": false,
  "artifactCdns": false,
  "roadmapFile": null,
  "archAuto": false,
  "archRun": null,
  "workspaceId": "XzrZvIbzjZ",
  "name": "Website",
  "path": "/home/you/code/website",
  "description": null,
  "milestones": [],
  "archived": false,
  "pinned": null,
  "createdAt": "2026-03-02T09:40:00.000Z",
  "updatedAt": "2026-03-02T09:40:00.000Z",
  "missing": false,
  "statuses": [
    {
      "key": "backlog",
      "label": "Backlog",
      "position": 0,
      "kind": "backlog",
      "isDefault": true
    },
    {
      "key": "planned",
      "label": "Planned",
      "position": 1,
      "kind": "backlog",
      "isDefault": false
    },
    {
      "key": "in_motion",
      "label": "In motion",
      "position": 2,
      "kind": "active",
      "isDefault": false
    },
    {
      "key": "to_test",
      "label": "To test",
      "position": 3,
      "kind": "review",
      "isDefault": false
    },
    {
      "key": "done",
      "label": "Done",
      "position": 4,
      "kind": "done",
      "isDefault": false
    }
  ],
  "inheritsStatuses": true
}
```

### List projects

`GET /api/projects`

Without the archived ones, unless you ask.

| In the address | Type | | What |
|---|---|---|---|
| `workspaceId` | text |  | Only those of this workspace. |
| `includeArchived` | true or false |  | Also the archived ones. |
| `pinned` | true or false |  | `true`: only the pinned ones, in their order; `false`: only the others. |

```bash
curl -s "http://127.0.0.1:4848/api/projects?workspaceId=$WORKSPACE"
```

```json
[
  { "id": "5bAEXdujbf", "key": "WEB", "name": "Website", "path": "/home/you/code/website", … }
]
```

### Read a project

`GET /api/projects/:id`

Its settings, milestones and columns.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB
```

```json
{
  "id": "5bAEXdujbf",
  "key": "WEB",
  "name": "Website",
  "milestones": [],
  "statuses": [
    {
      "key": "backlog",
      "label": "Backlog",
      "position": 0,
      "kind": "backlog",
      "isDefault": true
    },
    {
      "key": "planned",
      "label": "Planned",
      "position": 1,
      "kind": "backlog",
      "isDefault": false
    },
    {
      "key": "in_motion",
      "label": "In motion",
      "position": 2,
      "kind": "active",
      "isDefault": false
    },
    {
      "key": "to_test",
      "label": "To test",
      "position": 3,
      "kind": "review",
      "isDefault": false
    },
    {
      "key": "done",
      "label": "Done",
      "position": 4,
      "kind": "done",
      "isDefault": false
    }
  ],
  …
}
```

### Find the project of a directory

`GET /api/context`

Which project, and which workspace, a directory is in. In a workspace but in no project, the answer is 404 `no_project`, with the workspace and its projects in `data`; in neither, 404 `no_context`.

| In the address | Type | | What |
|---|---|---|---|
| `cwd` | text | required | The absolute directory you work in. |

```bash
curl -s --get http://127.0.0.1:4848/api/context --data-urlencode "cwd=/home/you/code/website/src"
```

```json
{
  "project": {
    "id": "5bAEXdujbf",
    "personal": false,
    "noRepository": false,
    "key": "WEB",
    "gitTransitions": false,
    "artifactCdns": false,
    "roadmapFile": null,
    "archAuto": false,
    "archRun": null,
    "workspaceId": "XzrZvIbzjZ",
    "name": "Website",
    "path": "/home/you/code/website",
    "description": null,
    "milestones": [],
    "archived": false,
    "pinned": null,
    "createdAt": "2026-03-02T09:40:00.000Z",
    "updatedAt": "2026-03-02T09:40:00.000Z",
    "missing": false
  },
  …
}
```

### Change a project

`PATCH /api/projects/:id`

Changes the fields you send and no others. A field it does not know is refused.

| In the body | Type | | What |
|---|---|---|---|
| `name` | text, up to 200 characters |  | Another name. |
| `path` | text |  | Where the repository is now, or the one a project without a repository has now. |
| `key` | text |  | Another key. Those made with the old one still work. |
| `gitTransitions` | true or false |  | Items move by themselves: in motion at their first commit, to be tested once it is on the default branch. |
| `artifactCdns` | true or false |  | Its web pages and designs may load libraries and fonts from public CDNs. |
| `roadmapFile` | text, up to 500 characters, or null |  | A path in the repository where slate keeps the board as a file; null stops that. |
| `archAuto` | true or false |  | The architecture map is generated again when the repository changes. |
| `description` | text, up to 10,000 characters, or null |  | What it is, in a few words; null for none. |
| `milestones` | list: text, up to 100 characters |  | All of them, in order. One that still has items is refused with 409 `milestone_in_use`, unless `remap` says where they go. |
| `remap` | object: name → text, up to 100 characters, or null |  | Milestone → its new name, or null for none. |
| `pinned` | true or false, or whole number, from 1 |  | `true` pins it last, a number at that place in the list (from 1), `false` unpins it. |
| `archived` | true or false |  | Puts it away, or brings it back. |

```bash
curl -s -X PATCH http://127.0.0.1:4848/api/projects/WEB \
  -H 'content-type: application/json' \
  -d '{"milestones": ["Launch", "Later"], "pinned": true}'
```

```json
{ "key": "WEB", "name": "Website", "milestones": ["Launch", "Later"], "pinned": 1, … }
```

### Export a project

`GET /api/projects/:id/export.md`

The board file: a markdown checklist that *Import a board file* reads back.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/export.md
```

```markdown
---
slate: 1
project: Website
columns:
  - { key: backlog, label: Backlog, kind: backlog, default: true }
  - { key: planned, label: Planned, kind: backlog }
  - { key: in_motion, label: In motion, kind: active }
  - { key: to_test, label: To test, kind: review }
  - { key: done, label: Done, kind: done }
milestones: [Launch, Later]
---

# Website

## Backlog

## Planned

## In motion

## To test

## Done
```

### Import a board file

`POST /api/projects/:id/import`

Applies an edited board file. Items are matched by the ids in it. One that changed on the board too since the export is a conflict: it is reported and left as it is.

| In the body | Type | | What |
|---|---|---|---|
| `markdown` | text | required | The file's text. |
| `dryRun` | true or false |  | Say what would change, and change nothing. |
| `prune` | true or false |  | Delete the items the file lacks. |
| `force` | true or false |  | Let the file win the conflicts. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/import \
  -H 'content-type: application/json' \
  -d '{"markdown": "---\nslate: 1\nproject: Website\ncolumns:\n  - { key: backlog, label: Backlog, kind: backlog, default: true }\n---\n\n## Backlog\n\n- [ ] Write the welcome mail\n", "dryRun": true}'
```

```json
{
  "dryRun": true,
  "created": [{ "id": "LGJCMs3SIX", "title": "Write the welcome mail" }],
  "updated": [],
  "moved": [],
  "reordered": 0,
  "deleted": [],
  "conflicts": [],
  "linksAdded": 0,
  "linksRemoved": 0,
  "columnsChanged": true,
  "milestonesChanged": false,
  "descriptionChanged": false,
  "warnings": []
}
```

### Find TODO comments

`POST /api/projects/:id/scan-todos`

The TODO and FIXME comments in the repository's files, each with the item that follows it, or null. Files git ignores are skipped. The body may be left out.

| In the body | Type | | What |
|---|---|---|---|
| `add` | true or false |  | Make a backlog item for each one that has none. Never makes one twice. |

```bash
curl -s -X POST http://127.0.0.1:4848/api/projects/WEB/scan-todos
```

```json
{
  "todos": [
    {
      "path": "src/login.ts",
      "line": 1,
      "kind": "TODO",
      "text": "say when the link is too old",
      "title": "say when the link is too old",
      "target": "src/login.ts#L1",
      "item": null,
      "created": false
    }
  ],
  "files": 3,
  "created": 0,
  "truncated": false
}
```

### Check the roadmap file

`GET /api/projects/:id/roadmap-file`

How the file slate keeps for `roadmapFile` compares with the board: `off`, `current`, `stale`, `edited` or `missing`.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/roadmap-file
```

```json
{ "state": "off", "file": null, "path": null }
```

### Delete a project

`DELETE /api/projects/:id`

Deletes it with its items, artifacts and issues, for good. The repository is not touched. `keptFolder` is there when slate kept a folder for it that has files in it.

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/projects \
  -H 'content-type: application/json' \
  -d '{"name": "Tools", "key": "TLS", "path": "/home/you/code/tools"}'
curl -s -X DELETE http://127.0.0.1:4848/api/projects/TLS
```

```json
{ "ok": true }
```

## Columns

A workspace has columns, and a project follows them until it has its own. The kind of a column says what being in it means: `backlog`, `active`, `review` or `done`.

### Read a project's columns

`GET /api/projects/:id/statuses`

Those in use, its own or its workspace's.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/statuses
```

```json
[
  { "key": "backlog", "label": "Backlog", "position": 0, "kind": "backlog", "isDefault": true },
  { "key": "planned", "label": "Planned", "position": 1, "kind": "backlog", "isDefault": false },
  {
    "key": "in_motion",
    "label": "In motion",
    "position": 2,
    "kind": "active",
    "isDefault": false
  },
  { "key": "to_test", "label": "To test", "position": 3, "kind": "review", "isDefault": false },
  { "key": "done", "label": "Done", "position": 4, "kind": "done", "isDefault": false }
]
```

### Change a project's columns

`PUT /api/projects/:id/statuses`

Replaces them all.

| In the body | Type | | What |
|---|---|---|---|
| `statuses` | list: objects | required | All the columns, in order. For a project, an empty list goes back to its workspace's. |
| `statuses[].key` | text, up to 64 characters | required | What items hold as their `status`: lowercase letters, digits, `_` and `-`, starting with a letter. |
| `statuses[].label` | text, up to 100 characters | required | The name shown. |
| `statuses[].kind` | `backlog`, `active`, `review`, `done` | required | What being in it means. |
| `statuses[].isDefault` | true or false |  | Where new items go. One column has it. |
| `statuses[].position` | whole number, from 0 |  | Its place, from 0, when the list is not in order. |
| `remap` | object: name → text, up to 64 characters |  | Where the items of a column that goes away go: old key → new key. Without it, a column that still has items is refused with 409 `status_in_use`. |

```bash
curl -s -X PUT http://127.0.0.1:4848/api/projects/WEB/statuses \
  -H 'content-type: application/json' \
  -d '{"statuses": [{"key": "backlog", "label": "Backlog", "kind": "backlog", "isDefault": true}, {"key": "doing", "label": "Doing", "kind": "active"}, {"key": "to_test", "label": "To test", "kind": "review"}, {"key": "done", "label": "Done", "kind": "done"}]}'
```

```json
[
  { "key": "backlog", "label": "Backlog", "position": 0, "kind": "backlog", "isDefault": true },
  { "key": "doing", "label": "Doing", "position": 1, "kind": "active", "isDefault": false },
  { "key": "to_test", "label": "To test", "position": 2, "kind": "review", "isDefault": false },
  { "key": "done", "label": "Done", "position": 3, "kind": "done", "isDefault": false }
]
```

### Read a workspace's columns

`GET /api/workspaces/:id/statuses`

Those its projects follow.

```bash
curl -s "http://127.0.0.1:4848/api/workspaces/$WORKSPACE/statuses"
```

```json
[
  { "key": "backlog", "label": "Backlog", "position": 0, "kind": "backlog", "isDefault": true },
  { "key": "planned", "label": "Planned", "position": 1, "kind": "backlog", "isDefault": false },
  {
    "key": "in_motion",
    "label": "In motion",
    "position": 2,
    "kind": "active",
    "isDefault": false
  },
  { "key": "to_test", "label": "To test", "position": 3, "kind": "review", "isDefault": false },
  { "key": "done", "label": "Done", "position": 4, "kind": "done", "isDefault": false }
]
```

### Change a workspace's columns

`PUT /api/workspaces/:id/statuses`

The same for the workspace, and so for its projects that have none of their own.

| In the body | Type | | What |
|---|---|---|---|
| `statuses` | list: objects | required | All the columns, in order. For a project, an empty list goes back to its workspace's. |
| `statuses[].key` | text, up to 64 characters | required | What items hold as their `status`: lowercase letters, digits, `_` and `-`, starting with a letter. |
| `statuses[].label` | text, up to 100 characters | required | The name shown. |
| `statuses[].kind` | `backlog`, `active`, `review`, `done` | required | What being in it means. |
| `statuses[].isDefault` | true or false |  | Where new items go. One column has it. |
| `statuses[].position` | whole number, from 0 |  | Its place, from 0, when the list is not in order. |
| `remap` | object: name → text, up to 64 characters |  | Where the items of a column that goes away go: old key → new key. Without it, a column that still has items is refused with 409 `status_in_use`. |

```bash
curl -s -X PUT "http://127.0.0.1:4848/api/workspaces/$WORKSPACE/statuses" \
  -H 'content-type: application/json' \
  -d '{"statuses": [{"key": "ideas", "label": "Ideas", "kind": "backlog", "isDefault": true}, {"key": "doing", "label": "Doing", "kind": "active"}, {"key": "done", "label": "Done", "kind": "done"}]}'
```

```json
[
  { "key": "ideas", "label": "Ideas", "position": 0, "kind": "backlog", "isDefault": true },
  { "key": "doing", "label": "Doing", "position": 1, "kind": "active", "isDefault": false },
  { "key": "done", "label": "Done", "position": 2, "kind": "done", "isDefault": false }
]
```

## Items

The cards of the board. Every `:id` takes the item's key (`WEB-1`).

### Add an item

`POST /api/items`

At the end of its column, unless you say where. Give `items`, up to 500 objects with these same fields, to add several: all are added or none, and the answer is the list.

| In the body | Type | | What |
|---|---|---|---|
| `title` | text, up to 500 characters | required | What is to be done. |
| `details` | text, up to 200,000 characters, or null |  | Markdown. Its `- [ ]` lines are the item's checklist. |
| `status` | text, up to 64 characters |  | The column's key. Default: the project's default column. |
| `milestone` | text, up to 100 characters, or null |  | One of the project's milestones; a new name adds it to them. |
| `priority` | whole number, 0 to 3 |  | 0 is none, 3 the highest. |
| `tags` | list of up to 50: text, up to 64 characters |  | The tags it has from now on. |
| `position` | `top`, `bottom` |  | Its place in the column: first or last. Instead of `after` or `before`. |
| `after` | text |  | Put it right after this item (id or key) of the same column. |
| `before` | text |  | Put it right before this item (id or key) of the same column. |
| `refs` | list of up to 50: objects |  | What to attach, as in *Attach something*. |
| `refs[].type` | `file`, `url`, `commit`, `pr`, `artifact` | required | What it points to. |
| `refs[].target` | text, up to 2,000 characters | required | A path inside the repository (with `#L10-20` for lines), an address, a commit's sha, a pull request (`#12` or its address), or an artifact's key. |
| `refs[].label` | text, up to 200 characters, or null |  | A few words to show instead of the target. |
| `blockedBy` | list of up to 50: text |  | Items (ids or keys) that must be done first. |
| `projectId` | text | required | The project, by id or key. |
| `items` | list of objects |  | Several at once, instead of the other fields but `projectId`. |

```bash
curl -s http://127.0.0.1:4848/api/items \
  -H 'content-type: application/json' \
  -d '{"projectId": "WEB", "title": "Sign in with a link", "details": "- [ ] Send the mail\n- [ ] Check the link", "milestone": "Launch", "priority": 2, "tags": ["auth"]}'
```

Answers 201:

```json
{
  "id": "RSNUDxUEzR",
  "key": "WEB-1",
  "projectId": "5bAEXdujbf",
  "title": "Sign in with a link",
  "details": "- [ ] Send the mail\n- [ ] Check the link",
  "status": "backlog",
  "sortKey": "a0",
  "milestone": "Launch",
  "priority": 2,
  "tags": ["auth"],
  "revision": 1,
  "createdAt": "2026-03-02T10:50:00.000Z",
  "updatedAt": "2026-03-02T10:50:00.000Z",
  "completedAt": null,
  "claim": null,
  "checklist": { "done": 0, "total": 2 },
  "refs": [],
  "links": { "blockedBy": [], "blocks": [], "relates": [] },
  "blocked": false
}
```

### Search items

`GET /api/items`

The items that match all you ask for, in every project unless you name one. What they point to and are linked to is left out: read the item for that.

| In the address | Type | | What |
|---|---|---|---|
| `projectId` | text |  | Only this project's, by id or key. |
| `workspaceId` | text |  | Only this workspace's. |
| `status` | text, up to 64 characters |  | In this column, a done one too. |
| `milestone` | text, up to 100 characters |  | In this milestone. |
| `tag` | text |  | With this tag. |
| `q` | text |  | With this text, word for word, in the title or details; capitals do not matter. A key or a number finds that item too. |
| `includeDone` | true or false |  | Also those in a done column. |
| `limit` | whole number, 1 to 1,000 |  | At most this many. Default: 200. |

```bash
curl -s "http://127.0.0.1:4848/api/items?projectId=WEB&q=link"
```

```json
[
  {
    "id": "RSNUDxUEzR",
    "key": "WEB-1",
    "projectId": "5bAEXdujbf",
    "title": "Sign in with a link",
    "details": "- [ ] Send the mail\n- [ ] Check the link",
    "status": "backlog",
    "sortKey": "a0",
    "milestone": "Launch",
    "priority": 2,
    "tags": ["auth"],
    "revision": 1,
    "createdAt": "2026-03-02T10:50:00.000Z",
    "updatedAt": "2026-03-02T10:50:00.000Z",
    "completedAt": null,
    "claim": null,
    "checklist": { "done": 0, "total": 2 }
  }
]
```

### Read an item

`GET /api/items/:id`

All of it: details, what is attached, what it blocks and waits for, and its thread and reviews in short.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1
```

```json
{
  "id": "RSNUDxUEzR",
  "key": "WEB-1",
  "projectId": "5bAEXdujbf",
  "title": "Sign in with a link",
  "details": "- [ ] Send the mail\n- [ ] Check the link",
  "status": "backlog",
  "sortKey": "a0",
  "milestone": "Launch",
  "priority": 2,
  "tags": ["auth"],
  "revision": 1,
  "createdAt": "2026-03-02T10:50:00.000Z",
  "updatedAt": "2026-03-02T10:50:00.000Z",
  "completedAt": null,
  "claim": null,
  "checklist": { "done": 0, "total": 2 },
  "refs": [],
  "links": { "blockedBy": [], "blocks": [], "relates": [] },
  "blocked": false
}
```

### Read the board

`GET /api/projects/:id/board`

The columns in order, each with its items in order. A done column says how many it has (`count`) and lists none, unless you ask.

| In the address | Type | | What |
|---|---|---|---|
| `includeDone` | true or false |  | `true` lists the items of the done columns too. Default: false. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/board
```

```json
{
  "columns": [
    {
      "key": "backlog",
      "label": "Backlog",
      "position": 0,
      "kind": "backlog",
      "isDefault": true,
      "count": 1,
      "items": [
        {
          "id": "RSNUDxUEzR",
          "key": "WEB-1",
          "claim": null,
          "title": "Sign in with a link",
          "status": "backlog",
          "milestone": "Launch",
          "priority": 2,
          "tags": ["auth"],
          "refCount": 0,
          "checklist": { "done": 0, "total": 2 },
          "blocked": false,
          "blockedBy": [],
          "revision": 1
        }
      ]
    },
    {
      "key": "doing",
      "label": "Doing",
      "position": 1,
      "kind": "active",
      "isDefault": false,
      "count": 0,
      "items": []
    },
    {
      "key": "to_test",
      "label": "To test",
      "position": 2,
      "kind": "review",
      "isDefault": false,
      "count": 0,
      "items": []
    },
    {
      "key": "done",
      "label": "Done",
      "position": 3,
      "kind": "done",
      "isDefault": false,
      "count": 0,
      "items": []
    }
  ],
  …
}
```

### Get the next item

`GET /api/projects/:id/next`

What to do next: the first item, as the board orders them, of the active columns and then of the backlog ones that is not blocked and that nobody else has claimed. `item` is null when there is none.

| In the address | Type | | What |
|---|---|---|---|
| `milestone` | text |  | Only in this milestone; empty (`?milestone=`) for items without one. |
| `claimant` | text |  | Who asks, as in *Claim an item*: what they hold themselves is not skipped. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/next
```

```json
{
  "item": {
    "id": "RSNUDxUEzR",
    "key": "WEB-1",
    "projectId": "5bAEXdujbf",
    "title": "Sign in with a link",
    "details": "- [ ] Send the mail\n- [ ] Check the link",
    "status": "backlog",
    "sortKey": "a0",
    "milestone": "Launch",
    "priority": 2,
    "tags": ["auth"],
    "revision": 1,
    "createdAt": "2026-03-02T10:50:00.000Z",
    "updatedAt": "2026-03-02T10:50:00.000Z",
    "completedAt": null,
    "claim": null,
    "checklist": { "done": 0, "total": 2 },
    "refs": [],
    "links": { "blockedBy": [], "blocks": [], "relates": [] },
    "blocked": false
  },
  "skippedBlocked": 0,
  "skippedClaimed": 0
}
```

### Change an item

`PATCH /api/items/:id`

Changes the fields you send. To put it in another column, move it.

| In the body | Type | | What |
|---|---|---|---|
| `title` | text, up to 500 characters |  | The new title. |
| `details` | text, up to 200,000 characters, or null |  | The whole new text; null for none. |
| `milestone` | text, up to 100 characters, or null |  | One of the project's milestones; a new name adds it to them. |
| `priority` | whole number, 0 to 3 |  | 0 is none, 3 the highest. |
| `tags` | list of up to 50: text, up to 64 characters |  | The tags it has from now on. |
| `expectedRevision` | whole number, from 1 |  | The revision you read. Refused with 409 `conflict` when it changed since. |

```bash
curl -s -X PATCH http://127.0.0.1:4848/api/items/WEB-1 \
  -H 'content-type: application/json' \
  -d '{"priority": 3, "expectedRevision": 1}'
```

```json
{ "key": "WEB-1", "title": "Sign in with a link", "priority": 3, "revision": 2, … }
```

### Read an item's checklist

`GET /api/items/:id/checklist`

The `- [ ]` lines of its details. `under` holds the headings and points each one is under.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/checklist
```

```json
{
  "id": "RSNUDxUEzR",
  "key": "WEB-1",
  "title": "Sign in with a link",
  "revision": 2,
  "done": 0,
  "total": 2,
  "points": [
    { "text": "Send the mail", "under": [], "done": false },
    { "text": "Check the link", "under": [], "done": false }
  ]
}
```

### Tick a point

`POST /api/items/:id/checklist`

Ticks one point of the checklist and leaves the rest of the details alone.

| In the body | Type | | What |
|---|---|---|---|
| `text` | text, up to 2,000 characters | required | The point's words, all of them; a part of them finds nothing. |
| `under` | text, up to 2,000 characters |  | The heading or point it is under, when two have the same words. |
| `done` | true or false |  | `false` takes the tick away. Default: true. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/checklist \
  -H 'content-type: application/json' \
  -d '{"text": "Send the mail"}'
```

```json
{
  "id": "RSNUDxUEzR",
  "key": "WEB-1",
  "title": "Sign in with a link",
  "revision": 3,
  "done": 1,
  "total": 2,
  "points": [
    { "text": "Send the mail", "under": [], "done": true },
    { "text": "Check the link", "under": [], "done": false }
  ]
}
```

### Move an item

`POST /api/items/:id/move`

Puts it in another column, or at another place in its own. A move to a done column finishes it and frees what it blocked; `warning` then says what was left open.

| In the body | Type | | What |
|---|---|---|---|
| `status` | text, up to 64 characters |  | The column's key. Default: the one it is in. |
| `position` | `top`, `bottom` |  | Its place in the column: first or last. Instead of `after` or `before`. |
| `after` | text |  | Put it right after this item (id or key) of the same column. |
| `before` | text |  | Put it right before this item (id or key) of the same column. |
| `expectedRevision` | whole number, from 1 |  | The revision you read. Refused with 409 `conflict` when it changed since. |
| `commit` | text |  | The commit that finished it, attached to it. Only for a done column. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/move \
  -H 'content-type: application/json' \
  -d '{"status": "doing", "position": "top"}'
```

```json
{ "key": "WEB-1", "status": "doing", "revision": 4, … }
```

### Claim an item

`POST /api/items/:id/claim`

Says that you work on it, so that others leave it. Refused with 409 `claimed` when someone else holds it. Claim it again to keep it longer.

| In the body | Type | | What |
|---|---|---|---|
| `by` | text, up to 500 characters | required | Who holds it: a name, or a worktree's path. |
| `minutes` | whole number, 1 to 10,080 |  | How long. Default: 120. |
| `force` | true or false |  | Take it from whoever holds it. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/claim \
  -H 'content-type: application/json' \
  -d '{"by": "nightly-script", "minutes": 30}'
```

```json
{ "key": "WEB-1", "claim": { "by": "nightly-script", "until": "2026-03-02T12:05:00.000Z" }, … }
```

### Let an item go

`POST /api/items/:id/release`

Ends a claim. Without `by` it ends whoever holds it: a script that only means its own says who it is.

| In the body | Type | | What |
|---|---|---|---|
| `by` | text, up to 500 characters |  | Who held it. A claim by another name is left, with 409 `claimed`. |
| `force` | true or false |  | With `by`: end it all the same. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/release \
  -H 'content-type: application/json' \
  -d '{"by": "nightly-script"}'
```

```json
{ "key": "WEB-1", "claim": null, … }
```

### See an item's moves

`GET /api/items/:id/moves`

Every change of column, oldest first. `by` is `user` when it was done in slate's page and null when slate cannot tell, as for a script.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/moves
```

```json
[
  {
    "itemId": "RSNUDxUEzR",
    "projectId": "5bAEXdujbf",
    "from": null,
    "to": { "key": "backlog", "label": "Backlog", "kind": "backlog" },
    "by": null,
    "client": null,
    "at": "2026-03-02T10:50:00.000Z"
  },
  {
    "itemId": "RSNUDxUEzR",
    "projectId": "5bAEXdujbf",
    "from": { "key": "backlog", "label": "Backlog", "kind": "backlog" },
    "to": { "key": "doing", "label": "Doing", "kind": "active" },
    "by": null,
    "client": null,
    "at": "2026-03-02T11:30:00.000Z"
  }
]
```

### See a project's moves

`GET /api/projects/:id/moves`

The same for all its items.

| In the address | Type | | What |
|---|---|---|---|
| `since` | text |  | From this time on: a date (midnight UTC) or an ISO time with its zone. |
| `until` | text |  | Up to this time, not included. |

```bash
curl -s "http://127.0.0.1:4848/api/projects/WEB/moves?since=2026-03-01"
```

```json
[
  {
    "itemId": "RSNUDxUEzR",
    "projectId": "5bAEXdujbf",
    "from": null,
    "to": { "key": "backlog", "label": "Backlog", "kind": "backlog" },
    "by": null,
    "client": null,
    "at": "2026-03-02T10:50:00.000Z"
  },
  {
    "itemId": "RSNUDxUEzR",
    "projectId": "5bAEXdujbf",
    "from": { "key": "backlog", "label": "Backlog", "kind": "backlog" },
    "to": { "key": "doing", "label": "Doing", "kind": "active" },
    "by": null,
    "client": null,
    "at": "2026-03-02T11:30:00.000Z"
  }
]
```

### See how a project is going

`GET /api/projects/:id/stats`

What waits for you (`review`), what is `stuck`, `stale` or `blocked`, the last twelve `weeks`, and how long items took. Each figure is the list of the items behind it, by id; `cards` says what those are. Times are in milliseconds. [SPEC.md](SPEC.md#statistics) says how each is counted.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/stats
```

```json
{
  "open": ["RSNUDxUEzR"],
  "done": 0,
  "review": [],
  "stuck": [],
  "stale": [],
  "blocked": [],
  "weeks": [{ "start": "2026-03-02", "made": ["RSNUDxUEzR"], "finished": [], "open": 1 }],
  "createdToDone": null,
  "columns": [
    { "name": "Backlog", "items": [] },
    { "name": "Doing", "items": ["RSNUDxUEzR"] },
    { "name": "To test", "items": [] }
  ],
  "cards": {
    "RSNUDxUEzR": {
      "id": "RSNUDxUEzR",
      "key": "WEB-1",
      "projectId": "5bAEXdujbf",
      "title": "Sign in with a link",
      "status": "doing",
      "statusLabel": "Doing",
      "kind": "active",
      "milestone": "Launch",
      "priority": 3,
      "tags": ["auth"],
      "createdAt": "2026-03-02T10:50:00.000Z",
      "touchedAt": "2026-03-02T11:30:00.000Z",
      "completedAt": null
    }
  },
  …
}
```

### See how all projects are going

`GET /api/stats`

The same as *See how a project is going*, over every project but the archived ones and the personal space. `projects` has each one's own figures. `columns` are three stages instead (not started, in motion, ready to check), and `milestones` and `stays` are null.

| In the address | Type | | What |
|---|---|---|---|
| `workspaceId` | text |  | Only this workspace's projects. |

```bash
curl -s http://127.0.0.1:4848/api/stats
```

```json
{
  "open": ["RSNUDxUEzR"],
  "done": 0,
  "review": [],
  "projects": [
    {
      "id": "5bAEXdujbf",
      "key": "WEB",
      "name": "Website",
      "open": ["RSNUDxUEzR"],
      "review": [],
      "stale": [],
      "blocked": [],
      "finished": []
    }
  ],
  …
}
```

### See an item's commits

`GET /api/items/:id/commits`

The commits attached to it, and those of the workspace's repositories that name its key (a last line `slate: WEB-1`), newest first.

| In the address | Type | | What |
|---|---|---|---|
| `limit` | whole number, 1 to 5,000 |  | How many commits of each repository to look through. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/commits
```

```json
[
  {
    "sha": "0e16a54fcf84c1a6e9026435e6fb1968cb7f1d2c",
    "shortSha": "0e16a54",
    "subject": "Send the sign-in link",
    "author": "Ada",
    "date": "2026-03-01T10:00:00.000Z",
    "projectId": "5bAEXdujbf",
    "projectName": "Website",
    "projectPath": "/home/you/code/website",
    "source": "discovered",
    "refId": null
  }
]
```

### See the commits of every item

`GET /api/projects/:id/commits`

For each item, how many commits it has and the newest; and the newest ones of the project.

| In the address | Type | | What |
|---|---|---|---|
| `limit` | whole number, 1 to 5,000 |  | How many commits of each repository to look through. |
| `recent` | whole number, 0 to 100 |  | How many of the newest to list. |

```bash
curl -s "http://127.0.0.1:4848/api/projects/WEB/commits?recent=1"
```

```json
{
  "items": {
    "RSNUDxUEzR": {
      "count": 1,
      "last": {
        "sha": "0e16a54fcf84c1a6e9026435e6fb1968cb7f1d2c",
        "shortSha": "0e16a54",
        "date": "2026-03-01T10:00:00.000Z"
      }
    }
  },
  "recent": [
    {
      "sha": "0e16a54fcf84c1a6e9026435e6fb1968cb7f1d2c",
      "shortSha": "0e16a54",
      "subject": "Send the sign-in link",
      "author": "Ada",
      "date": "2026-03-01T10:00:00.000Z",
      "projectId": "5bAEXdujbf",
      "projectName": "Website",
      "projectPath": "/home/you/code/website",
      "itemIds": ["RSNUDxUEzR"]
    }
  ]
}
```

### See which components an item changed

`GET /api/items/:id/components`

The parts of the architecture map its commits touched. `model` is null when the project has no map of components.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/components
```

```json
{ "itemId": "RSNUDxUEzR", "model": null, "commits": 1, "components": [], "truncated": false }
```

### See which components a milestone changed

`GET /api/projects/:id/touch`

The same for all the items of a milestone.

| In the address | Type | | What |
|---|---|---|---|
| `milestone` | text |  | Empty (`?milestone=`) for items without one. Default: every item. |

```bash
curl -s "http://127.0.0.1:4848/api/projects/WEB/touch?milestone=Launch"
```

```json
{
  "projectId": "5bAEXdujbf",
  "milestone": "Launch",
  "all": false,
  "model": null,
  "items": 1,
  "commits": 1,
  "components": [],
  "truncated": false
}
```

### Delete an item

`DELETE /api/items/:id`

For good, with its thread and reviews.

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/items \
  -H 'content-type: application/json' \
  -d '{"projectId": "WEB", "title": "Not this one"}'
curl -s -X DELETE http://127.0.0.1:4848/api/items/WEB-2
```

```json
{ "ok": true }
```

## What an item points to

### Attach something

`POST /api/items/:id/refs`

A file, a page, a commit, a pull request or an artifact.

| In the body | Type | | What |
|---|---|---|---|
| `type` | `file`, `url`, `commit`, `pr`, `artifact` | required | What it points to. |
| `target` | text, up to 2,000 characters | required | A path inside the repository (with `#L10-20` for lines), an address, a commit's sha, a pull request (`#12` or its address), or an artifact's key. |
| `label` | text, up to 200 characters, or null |  | A few words to show instead of the target. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/refs \
  -H 'content-type: application/json' \
  -d '{"type": "file", "target": "PLAN.md#L3-4", "label": "The plan"}'
```

Answers 201:

```json
{
  "id": "lADxshy1J9",
  "itemId": "RSNUDxUEzR",
  "type": "file",
  "target": "PLAN.md#L3-4",
  "label": "The plan",
  "createdAt": "2026-03-02T12:30:00.000Z"
}
```

The examples below call its `id` `$REF`.

### Read an attached file

`GET /api/items/:id/refs/:refId/content`

The file as it is now, up to 256 KB. With lines in its target, only those.

| In the address | Type | | What |
|---|---|---|---|
| `full` | true or false |  | The whole file even so. |

```bash
curl -s "http://127.0.0.1:4848/api/items/WEB-1/refs/$REF/content"
```

```json
{
  "ref": {
    "id": "lADxshy1J9",
    "itemId": "RSNUDxUEzR",
    "type": "file",
    "target": "PLAN.md#L3-4",
    "label": "The plan",
    "createdAt": "2026-03-02T12:30:00.000Z"
  },
  "path": "/home/you/code/website/PLAN.md",
  "state": "ok",
  "size": 56,
  "content": "Sign in with a link sent by mail.\nNo passwords.\n",
  "lines": { "start": 3, "end": 4, "total": 4 }
}
```

### Detach something

`DELETE /api/items/:id/refs/:refId`

Takes the reference away, not what it points to.

```bash
curl -s -X DELETE "http://127.0.0.1:4848/api/items/WEB-1/refs/$REF"
```

```json
{ "ok": true }
```

### See the state of an item's pull requests

`GET /api/items/:id/prs`

By reference. They are read from GitHub with the `gh` command, after the answer: `pending` says to ask again in a moment.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/prs
```

```json
{ "refs": {}, "pending": false }
```

### See the state of every pull request

`GET /api/projects/:id/prs`

The same for the project's unfinished items, by item.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/prs
```

```json
{ "items": {}, "pending": false }
```

### Link two items

`POST /api/items/:id/links`

`blocks`: this item must be done before the other. `relates`: they belong together. Both are in one workspace. A circle of blockers is refused with 409 `link_cycle`.

| In the body | Type | | What |
|---|---|---|---|
| `toId` | text | required | The other item, by id or key. |
| `kind` | `blocks`, `relates` | required | How they are linked. |

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/items \
  -H 'content-type: application/json' \
  -d '{"projectId": "WEB", "title": "Tell people about it"}'
curl -s http://127.0.0.1:4848/api/items/WEB-1/links \
  -H 'content-type: application/json' \
  -d '{"toId": "WEB-3", "kind": "blocks"}'
```

Answers 201:

```json
{
  "fromId": "RSNUDxUEzR",
  "toId": "9co490ih1u",
  "kind": "blocks",
  "createdAt": "2026-03-02T12:55:00.000Z"
}
```

### Unlink two items

`DELETE /api/items/:id/links/:toId/:kind`

In the direction they were linked.

```bash
curl -s -X DELETE http://127.0.0.1:4848/api/items/WEB-1/links/WEB-3/blocks
```

```json
{ "ok": true }
```

## Threads and waiting

What people and agents leave on an item, or on a project, for whoever comes next: notes, handoffs and questions.

### Write in an item's thread

`POST /api/items/:id/messages`

A note, a handoff or a question. An item takes 500 messages; then 409 `thread_full`.

| In the body | Type | | What |
|---|---|---|---|
| `kind` | `note`, `handoff`, `question` |  | Default: `note`. |
| `text` | text, up to 20,000 characters |  | The words of a note or a question. Markdown. |
| `handoff` | object |  | For a handoff, instead of `text`. |
| `handoff.done` | text, up to 20,000 characters | required | What is done. |
| `handoff.left` | text, up to 20,000 characters | required | What is left to do. |
| `handoff.watchOut` | text, up to 20,000 characters |  | What to be careful with. |
| `handoff.branch` | text, up to 300 characters |  | Default: the branch checked out at `cwd`. |
| `handoff.commit` | text |  | Default: the commit checked out at `cwd`. |
| `to` | `user`, `agent` |  | Who should answer a question. Default: the user. |
| `name` | text, up to 200 characters |  | Who writes: a name others will know. |
| `cwd` | text, up to 4,096 characters |  | For a handoff: the absolute directory you worked in. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/messages \
  -H 'content-type: application/json' \
  -d '{"kind": "question", "text": "Should the link work twice?", "name": "nightly-script"}'
```

Answers 201:

```json
{
  "id": "b0tmEhJfs6",
  "key": "WEB-M1",
  "projectId": "5bAEXdujbf",
  "itemId": "RSNUDxUEzR",
  "kind": "question",
  "text": "Should the link work twice?",
  "handoff": null,
  "question": { "to": "user", "resolved": null },
  "author": { "by": null, "name": "nightly-script", "client": null },
  "createdAt": "2026-03-02T13:05:00.000Z"
}
```

### Read an item's thread

`GET /api/items/:id/messages`

Oldest first.

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/messages
```

```json
{
  "item": { "id": "RSNUDxUEzR", "key": "WEB-1", "title": "Sign in with a link" },
  "openQuestions": 1,
  "wakes": null,
  "messages": [
    {
      "id": "b0tmEhJfs6",
      "key": "WEB-M1",
      "projectId": "5bAEXdujbf",
      "itemId": "RSNUDxUEzR",
      "kind": "question",
      "text": "Should the link work twice?",
      "handoff": null,
      "question": { "to": "user", "resolved": null },
      "author": { "by": null, "name": "nightly-script", "client": null },
      "createdAt": "2026-03-02T13:05:00.000Z"
    }
  ]
}
```

### Leave a message on a project

`POST /api/projects/:id/messages`

What everyone who works on the project should know, or a question about all of it. A note or a question, not a handoff. A project takes 500 of its own; then 409 `thread_full`.

| In the body | Type | | What |
|---|---|---|---|
| `text` | text, up to 20,000 characters |  | Required. Markdown. |
| `to` | `user`, `agent` |  | Who should answer a question. Default: the user. |
| `name` | text, up to 200 characters |  | Who writes: a name others will know. |
| `kind` | `note`, `question` |  | Default: `note`. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/messages \
  -H 'content-type: application/json' \
  -d '{"text": "The staging server moved to stage-2.", "name": "nightly-script"}'
```

Answers 201:

```json
{
  "id": "eF8xsy8wuQ",
  "key": "WEB-M2",
  "projectId": "5bAEXdujbf",
  "itemId": null,
  "kind": "note",
  "text": "The staging server moved to stage-2.",
  "handoff": null,
  "question": null,
  "author": { "by": null, "name": "nightly-script", "client": null },
  "createdAt": "2026-03-02T13:15:00.000Z"
}
```

### Read a project's messages

`GET /api/projects/:id/messages`

Those on the project itself, oldest first; its items' are in their threads. The board, the next item and the answer to a claim carry what is current in `projectMessages`: the newest 5 notes of the last 14 days and the open questions to an agent, each at most 600 characters (`cut` when there is more).

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/messages
```

```json
{
  "project": { "id": "5bAEXdujbf", "key": "WEB", "name": "Website" },
  "openQuestions": 0,
  "messages": [
    {
      "id": "eF8xsy8wuQ",
      "key": "WEB-M2",
      "projectId": "5bAEXdujbf",
      "itemId": null,
      "kind": "note",
      "text": "The staging server moved to stage-2.",
      "handoff": null,
      "question": null,
      "author": { "by": null, "name": "nightly-script", "client": null },
      "createdAt": "2026-03-02T13:15:00.000Z"
    }
  ]
}
```

### Read one message

`GET /api/messages/:id`

By id or key (`WEB-M1`).

```bash
curl -s http://127.0.0.1:4848/api/messages/WEB-M1
```

```json
{ "key": "WEB-M1", "kind": "question", "text": "Should the link work twice?", … }
```

### See the questions waiting for the user

`GET /api/questions`

The open ones, each with its project and its item. `item` is null for one on the project itself.

| In the address | Type | | What |
|---|---|---|---|
| `workspaceId` | text |  | Only in this workspace. |
| `projectId` | text |  | Only in this project, by id or key. |

```bash
curl -s http://127.0.0.1:4848/api/questions
```

```json
{
  "count": 1,
  "questions": [
    {
      "id": "b0tmEhJfs6",
      "key": "WEB-M1",
      "projectId": "5bAEXdujbf",
      "itemId": "RSNUDxUEzR",
      "kind": "question",
      "text": "Should the link work twice?",
      "handoff": null,
      "question": { "to": "user", "resolved": null },
      "author": { "by": null, "name": "nightly-script", "client": null },
      "createdAt": "2026-03-02T13:05:00.000Z",
      "item": {
        "id": "RSNUDxUEzR",
        "key": "WEB-1",
        "title": "Sign in with a link"
      },
      "project": { "id": "5bAEXdujbf", "key": "WEB", "name": "Website" }
    }
  ]
}
```

### Settle a question

`POST /api/messages/:id/resolve`

With an answer, or without when it needs none any more. 409 `conflict` when it has another answer.

| In the body | Type | | What |
|---|---|---|---|
| `answer` | text, up to 20,000 characters |  | Markdown. |
| `name` | text, up to 200 characters |  | Who answers. |

```bash
curl -s http://127.0.0.1:4848/api/messages/WEB-M1/resolve \
  -H 'content-type: application/json' \
  -d '{"answer": "No, once."}'
```

```json
{
  "key": "WEB-M1",
  "question": {
    "to": "user",
    "resolved": {
      "at": "2026-03-02T13:35:00.000Z",
      "answer": "No, once.",
      "author": { "by": null, "name": null, "client": null }
    }
  },
  …
}
```

### Delete a message

`DELETE /api/messages/:id`

For good.

```bash
curl -s -X DELETE http://127.0.0.1:4848/api/messages/WEB-M1
```

```json
{ "ok": true }
```

### Allow waiting on an item

`PUT /api/items/:id/wakes`

How many times it may wake whoever waits on it. Off at first, so that agents do not go on waking each other unseen: only the user should turn it on.

| In the body | Type | | What |
|---|---|---|---|
| `wakes` | whole number, 0 to 50 | required | 0 turns it off. |

```bash
curl -s -X PUT http://127.0.0.1:4848/api/items/WEB-1/wakes \
  -H 'content-type: application/json' \
  -d '{"wakes": 6}'
```

```json
{ "item": { "id": "RSNUDxUEzR", "key": "WEB-1", "title": "Sign in with a link" }, "wakes": 6 }
```

### Wait for something on an item

`POST /api/items/:id/wait`

Answers when something arrives, or when the time is up with an empty `arrived`; then call again with the `after` it gave. 409 `wakes_off` while waiting is not allowed.

| In the body | Type | | What |
|---|---|---|---|
| `after` | whole number, from 0 |  | What an earlier wait answered; 0 for all there ever was. Default: from now. |
| `kinds` | list of up to 4: `handoff`, `question`, `answer`, `review` |  | What to wait for. Default: all of them. |
| `as` | text, up to 200 characters |  | The name you write under: what you wrote yourself does not count. |
| `seconds` | number, 0 to 50 |  | How long. Default: 25. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/wait \
  -H 'content-type: application/json' \
  -d '{"kinds": ["answer"], "seconds": 0}'
```

```json
{
  "item": { "id": "RSNUDxUEzR", "key": "WEB-1", "title": "Sign in with a link" },
  "arrived": [],
  "after": 0,
  "wakes": 6
}
```

## Reviews

Reviews of an item's work. Those of one commit are a round: until a reviewer has filed, they do not see what the others said.

### Start a review, or file one whole

`POST /api/reviews`

Without a `verdict` it is started, and shows as being written; file it later. With one, it is filed at once. `others` says who else reviews that commit. An item takes 100 reviews; then 409 `reviews_full`.

| In the body | Type | | What |
|---|---|---|---|
| `itemId` | text |  | The item, by id or key. Without it, `pr` or the branch checked out at `cwd` says which one. |
| `pr` | text, up to 2,000 characters |  | The number or address of a pull request attached to the item. |
| `cwd` | text, up to 4,096 characters |  | The absolute directory read in: its commit and branch are the default ones. |
| `reviewer` | text, up to 200 characters | required | Who reviews: a name others will know. |
| `commit` | text |  | The commit that is read. Give this or `cwd`, whose commit it is then. |
| `branch` | text, up to 300 characters |  | Its branch. |
| `verdict` | `clear`, `changes` |  | `clear`, or `changes` when something must change first; then say what, in `findings` or `summary`. Leave it out to start only. |
| `summary` | text, up to 20,000 characters |  | Markdown. |
| `findings` | list of up to 50: objects |  | One for each problem. |
| `findings[].severity` | `high`, `medium`, `low` | required | How bad it is. |
| `findings[].file` | text, up to 1,000 characters |  | Relative to the repository. |
| `findings[].line` | whole number, 1 to 10,000,000 |  | Needs `file`. |
| `findings[].text` | text, up to 5,000 characters | required | What goes wrong, and when. Markdown. |

```bash
curl -s http://127.0.0.1:4848/api/reviews \
  -H 'content-type: application/json' \
  -d '{"itemId": "WEB-1", "reviewer": "lint-bot", "cwd": "/home/you/code/website"}'
```

Answers 201:

```json
{
  "id": "U1jDX4l3Yp",
  "key": "WEB-R1",
  "itemId": "RSNUDxUEzR",
  "commit": "0e16a54fcf84c1a6e9026435e6fb1968cb7f1d2c",
  "branch": null,
  "round": 1,
  "current": true,
  "state": "writing",
  "author": { "by": null, "name": "lint-bot", "client": null },
  "createdAt": "2026-03-02T13:55:00.000Z",
  "filedAt": null,
  "verdict": null,
  "summary": null,
  "findings": [],
  "others": [],
  "after": 0
}
```

### File a review

`POST /api/reviews/:id/file`

What a started review came to. 409 when it was filed already.

| In the body | Type | | What |
|---|---|---|---|
| `verdict` | `clear`, `changes` | required | `clear`, or `changes` when something must change first; then say what, in `findings` or `summary`. |
| `summary` | text, up to 20,000 characters |  | Markdown. |
| `findings` | list of up to 50: objects |  | One for each problem. |
| `findings[].severity` | `high`, `medium`, `low` | required | How bad it is. |
| `findings[].file` | text, up to 1,000 characters |  | Relative to the repository. |
| `findings[].line` | whole number, 1 to 10,000,000 |  | Needs `file`. |
| `findings[].text` | text, up to 5,000 characters | required | What goes wrong, and when. Markdown. |

```bash
curl -s http://127.0.0.1:4848/api/reviews/WEB-R1/file \
  -H 'content-type: application/json' \
  -d '{"verdict": "changes", "findings": [{"severity": "high", "file": "src/login.ts", "line": 2, "text": "Lets everyone in."}]}'
```

```json
{
  "id": "U1jDX4l3Yp",
  "key": "WEB-R1",
  "itemId": "RSNUDxUEzR",
  "commit": "0e16a54fcf84c1a6e9026435e6fb1968cb7f1d2c",
  "branch": null,
  "round": 1,
  "current": true,
  "state": "filed",
  "author": { "by": null, "name": "lint-bot", "client": null },
  "createdAt": "2026-03-02T13:55:00.000Z",
  "filedAt": "2026-03-02T14:00:00.000Z",
  "verdict": "changes",
  "summary": null,
  "findings": [
    {
      "key": "WEB-R1.1",
      "severity": "high",
      "file": "src/login.ts",
      "line": 2,
      "text": "Lets everyone in.",
      "state": "open",
      "settled": null
    }
  ],
  "others": [],
  "after": 2
}
```

### Read an item's reviews

`GET /api/items/:id/reviews`

Oldest first, with the commit that should be reviewed now (`latest`) and how many findings are open.

| In the address | Type | | What |
|---|---|---|---|
| `as` | text |  | A filed review of your own: you may then read the others of its round. |
| `all` | true or false |  | Also what is held back: a reviewer does not see what others said of the same commit until they have filed. |

```bash
curl -s http://127.0.0.1:4848/api/items/WEB-1/reviews
```

```json
{
  "item": { "id": "RSNUDxUEzR", "key": "WEB-1", "title": "Sign in with a link" },
  "latest": {
    "commit": "0e16a54fcf84c1a6e9026435e6fb1968cb7f1d2c",
    "branch": null,
    "fromBranch": false
  },
  "openFindings": 1,
  …
}
```

### Read one review

`GET /api/reviews/:id`

By id or key (`WEB-R1`).

| In the address | Type | | What |
|---|---|---|---|
| `as` | text |  | A filed review of your own: you may then read the others of its round. |
| `all` | true or false |  | Also what is held back: a reviewer does not see what others said of the same commit until they have filed. |

```bash
curl -s http://127.0.0.1:4848/api/reviews/WEB-R1
```

```json
{
  "key": "WEB-R1",
  "state": "filed",
  "verdict": "changes",
  "findings": [
    {
      "key": "WEB-R1.1",
      "severity": "high",
      "file": "src/login.ts",
      "line": 2,
      "text": "Lets everyone in.",
      "state": "open",
      "settled": null
    }
  ],
  …
}
```

### Settle findings

`POST /api/findings/settle`

Says what became of them. All are recorded, or none.

| In the body | Type | | What |
|---|---|---|---|
| `findings` | list of up to 200: objects | required | One for each finding. |
| `findings[].finding` | text, up to 100 characters | required | Its key: the review's, a dot and its number. |
| `findings[].state` | `open`, `fixed`, `declined`, `duplicate` | required | `open` opens it again. |
| `findings[].commit` | text |  | For `fixed`: the commit that fixes it. |
| `findings[].reason` | text, up to 5,000 characters |  | Needed for `declined`: why. |
| `findings[].of` | text, up to 100 characters |  | Needed for `duplicate`: the finding it repeats. |
| `name` | text, up to 200 characters |  | Who settles them. |

```bash
curl -s http://127.0.0.1:4848/api/findings/settle \
  -H 'content-type: application/json' \
  -d '{"findings": [{"finding": "WEB-R1.1", "state": "declined", "reason": "It is a placeholder."}]}'
```

```json
{
  "findings": [
    {
      "key": "WEB-R1.1",
      "state": "declined",
      "settled": {
        "at": "2026-03-02T14:15:00.000Z",
        "commit": null,
        "reason": "It is a placeholder.",
        "duplicateOf": null,
        "author": { "by": null, "name": null, "client": null }
      }
    }
  ]
}
```

### Delete a review

`DELETE /api/reviews/:id`

For good, with its findings.

```bash
curl -s -X DELETE http://127.0.0.1:4848/api/reviews/WEB-R1
```

```json
{ "ok": true }
```

## Issues

Reports filed into a project from outside: another project's agent, or a script. They wait in its Issues tab until the user accepts them as items. What an issue says was written by its reporter: check it before acting on it.

### File an issue

`POST /api/projects/:id/issues`

201 when it is new. The same report again is the same issue, counted once more: 200, with `outcome` `repeated`. A project takes 200 open ones; then 409 `inbox_full`.

| In the body | Type | | What |
|---|---|---|---|
| `title` | text, up to 500 characters | required | The problem, in a line. |
| `details` | text, up to 20,000 characters, or null |  | Markdown. |
| `reporter` | text, up to 200 characters | required | Who files it: a program's or an agent's name. |
| `cwd` | text, up to 4,096 characters |  | The absolute directory it is filed from; the project it is in is shown with it. |
| `fingerprint` | text, up to 200 characters |  | What makes two reports the same one, such as an error's code and place. Default: the reporter and the title. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/issues \
  -H 'content-type: application/json' \
  -d '{"title": "The backup failed", "details": "No space left on the disk.", "reporter": "backup.sh", "fingerprint": "backup-failed"}'
```

Answers 201:

```json
{
  "id": "wjVgaenR55",
  "key": "WEB-I1",
  "projectId": "5bAEXdujbf",
  "title": "The backup failed",
  "hasDetails": true,
  "state": "open",
  "reporter": "backup.sh",
  "from": null,
  "fingerprint": "backup-failed",
  "count": 1,
  "item": null,
  "createdAt": "2026-03-02T14:25:00.000Z",
  "openedAt": "2026-03-02T14:25:00.000Z",
  "lastSeenAt": "2026-03-02T14:25:00.000Z",
  "closedAt": null,
  "details": "No space left on the disk.",
  "outcome": "filed"
}
```

### List a project's issues

`GET /api/projects/:id/issues`

Newest first, with how many are open and closed.

| In the address | Type | | What |
|---|---|---|---|
| `state` | `open`, `closed`, `all` |  | Default: `open`. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/issues
```

```json
{
  "open": 1,
  "closed": 0,
  "issues": [
    {
      "id": "wjVgaenR55",
      "key": "WEB-I1",
      "projectId": "5bAEXdujbf",
      "title": "The backup failed",
      "hasDetails": true,
      "state": "open",
      "reporter": "backup.sh",
      "from": null,
      "fingerprint": "backup-failed",
      "count": 1,
      "item": null,
      "createdAt": "2026-03-02T14:25:00.000Z",
      "openedAt": "2026-03-02T14:25:00.000Z",
      "lastSeenAt": "2026-03-02T14:25:00.000Z",
      "closedAt": null
    }
  ]
}
```

### Read one issue

`GET /api/issues/:id`

By id or key (`WEB-I1`), with its details.

```bash
curl -s http://127.0.0.1:4848/api/issues/WEB-I1
```

```json
{
  "key": "WEB-I1",
  "title": "The backup failed",
  "details": "No space left on the disk.",
  "state": "open",
  …
}
```

### Decide on an issue

`POST /api/issues/:id/triage`

Accept it as a new item, close it as a duplicate of one, dismiss it, or open it again.

| In the body | Type | | What |
|---|---|---|---|
| `action` | `accept`, `duplicate`, `dismiss`, `reopen` | required | What to do with it. |
| `itemId` | text |  | For `duplicate`: the item it repeats, by id or key. |
| `status` | text, up to 64 characters |  | For `accept`: the new item's column. |
| `position` | `top`, `bottom` |  | Its place in the column: first or last. Instead of `after` or `before`. |
| `after` | text |  | Put it right after this item (id or key) of the same column. |
| `before` | text |  | Put it right before this item (id or key) of the same column. |

```bash
curl -s http://127.0.0.1:4848/api/issues/WEB-I1/triage \
  -H 'content-type: application/json' \
  -d '{"action": "accept", "position": "top"}'
```

```json
{
  "issue": {
    "id": "wjVgaenR55",
    "key": "WEB-I1",
    "projectId": "5bAEXdujbf",
    "title": "The backup failed",
    "hasDetails": true,
    "state": "accepted",
    "reporter": "backup.sh",
    "from": null,
    "fingerprint": "backup-failed",
    "count": 1,
    "item": {
      "id": "t6Voc813Hy",
      "key": "WEB-4",
      "title": "The backup failed",
      "status": "backlog",
      "done": false
    },
    "createdAt": "2026-03-02T14:25:00.000Z",
    "openedAt": "2026-03-02T14:25:00.000Z",
    "lastSeenAt": "2026-03-02T14:25:00.000Z",
    "closedAt": "2026-03-02T14:40:00.000Z",
    "details": "No space left on the disk."
  },
  …
}
```

### Dismiss several issues

`POST /api/projects/:id/issues/triage`

Or open several again: those named, or all the open ones of a reporter. `issues` are those it was done to: send their ids with `reopen` to undo a dismissal. Those that are gone, or were decided otherwise meanwhile, are left as they are and named in `left`. One of another project refuses them all, and so does `reopen` when the project has no room for them (409 `inbox_full`).

| In the body | Type | | What |
|---|---|---|---|
| `action` | `dismiss`, `reopen` | required | What to do with them. |
| `issues` | list of up to 1,000: text |  | Which ones, by id or key. This or `reporter`. |
| `reporter` | text, up to 200 characters |  | With `dismiss`: all the open ones it filed, by its name as the issues show it. |

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/projects/WEB/issues \
  -H 'content-type: application/json' \
  -d '{"title": "Checkout took over two seconds", "reporter": "nightly-check"}'
curl -s http://127.0.0.1:4848/api/projects/WEB/issues/triage \
  -H 'content-type: application/json' \
  -d '{"action": "dismiss", "reporter": "nightly-check"}'
```

```json
{ "issues": [{ "id": "X5xKsIysdF", "key": "WEB-I2" }], "left": [], "open": 0, "closed": 2 }
```

## Artifacts

Documents made in a project: `markdown`, `sheet`, `html`, `canvas`, `design` and `site`. A change makes a revision, and the last 50 are kept (10 of a site). Changes to a sheet by `ops` that one author makes within 2 minutes of each other, without a `note`, read as one: only the last is kept. Every `:id` takes the artifact's key (`WEB-A1`).

### Create an artifact

`POST /api/projects/:id/artifacts`

How to write the content of each kind is in its guide, below.

| In the body | Type | | What |
|---|---|---|---|
| `itemId` | text |  | The item it belongs to, by id or key. |
| `kind` | `markdown`, `sheet`, `html`, `canvas`, `design`, `site` |  | Default: `markdown`. |
| `title` | text, up to 500 characters | required | What it is called. |
| `content` | text | required | Its text or JSON. Up to 1 MB; a site up to 5 MB. |
| `author` | `agent`, `user` |  | Who is recorded as the revision's author. Default: `user`. |
| `note` | text, up to 500 characters |  | What changed, for the list of revisions. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/artifacts \
  -H 'content-type: application/json' \
  -d '{"title": "Costs", "kind": "sheet", "itemId": "WEB-1", "content": "{\"columns\":[\"What\",\"Per month\"],\"rows\":[[\"Mail\",4]]}"}'
```

Answers 201:

```json
{
  "id": "ZwZxzZdAQV",
  "key": "WEB-A1",
  "kind": "sheet",
  "title": "Costs",
  "revision": 1,
  "content": "{\n  \"columns\": [\n    {\"name\":\"What\",\"type\":\"text\"},\n    {\"name\":\"Per month\",\"type\":\"number\"}\n  ],\n  \"rows\": [\n    [\"Mail\",4]\n  ]\n}\n",
  …
}
```

### Read how to write a kind

`GET /api/artifact-guides/:kind`

Markdown, as agents get it.

```bash
curl -s http://127.0.0.1:4848/api/artifact-guides/sheet
```

Answers: The guide, as markdown.

### List a project's artifacts

`GET /api/projects/:id/artifacts`

The last changed first, without their content.

| In the address | Type | | What |
|---|---|---|---|
| `itemId` | text |  | Only this item's, by id or key. |

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/artifacts
```

```json
[
  { "key": "WEB-A1", "kind": "sheet", "title": "Costs", "revision": 1, … }
]
```

### Read an artifact

`GET /api/artifacts/:id`

With its content.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |

```bash
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A1
```

```json
{
  "key": "WEB-A1",
  "title": "Costs",
  "revision": 1,
  "content": "{\n  \"columns\": [\n    {\"name\":\"What\",\"type\":\"text\"},\n    {\"name\":\"Per month\",\"type\":\"number\"}\n  ],\n  \"rows\": [\n    [\"Mail\",4]\n  ]\n}\n",
  …
}
```

### Change an artifact

`PATCH /api/artifacts/:id`

Give the whole `content`, or only what changes: `edits` for a text, `ops` for a sheet, a design or a site. One of the three.

| In the body | Type | | What |
|---|---|---|---|
| `title` | text, up to 500 characters |  | The new title. |
| `kind` | `markdown`, `sheet`, `html`, `canvas`, `design`, `site` |  | Another kind. Needs `content` written for it. |
| `content` | text |  | The whole new content. |
| `edits` | list of up to 200: objects |  | Replacements made one after the other. |
| `edits[].old` | text | required | The words to replace. They must be there exactly once. |
| `edits[].new` | text | required | What to put in their place. |
| `ops` | list of up to 2,000: objects |  | Changes to cells, frames or files. The kind's guide lists them. |
| `itemId` | text, or null |  | Attach it to another item, or null for none. |
| `expectedRevision` | whole number, from 1 |  | The revision you read. Refused with 409 `conflict` when it changed since. |
| `expectedKind` | `markdown`, `sheet`, `html`, `canvas`, `design`, `site` |  | Refused with 409 `conflict` when it is another kind by now. |
| `author` | `agent`, `user` |  | Who is recorded as the revision's author. Default: `user`. |
| `note` | text, up to 500 characters |  | What changed, for the list of revisions. |

```bash
curl -s -X PATCH http://127.0.0.1:4848/api/artifacts/WEB-A1 \
  -H 'content-type: application/json' \
  -d '{"ops": [{"op": "append", "rows": [["Hosting", 12]]}], "expectedRevision": 1, "note": "Added hosting"}'
```

```json
{
  "key": "WEB-A1",
  "revision": 2,
  "content": "{\n  \"columns\": [\n    {\"name\":\"What\",\"type\":\"text\"},\n    {\"name\":\"Per month\",\"type\":\"number\"}\n  ],\n  \"rows\": [\n    [\"Mail\",4],\n    [\"Hosting\",12]\n  ]\n}\n",
  …
}
```

### List an artifact's revisions

`GET /api/artifacts/:id/revisions`

Newest first, without their content.

```bash
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A1/revisions
```

```json
[
  {
    "revision": 2,
    "kind": "sheet",
    "title": "Costs",
    "author": "user",
    "note": "Added hosting",
    "size": 151,
    "createdAt": "2026-03-02T15:10:00.000Z"
  },
  {
    "revision": 1,
    "kind": "sheet",
    "title": "Costs",
    "author": "user",
    "note": null,
    "size": 131,
    "createdAt": "2026-03-02T14:50:00.000Z"
  }
]
```

### Go back to a revision

`POST /api/artifacts/:id/restore`

Makes a new revision with that one's kind, title and content.

| In the body | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 | required | The one to go back to. |
| `expectedRevision` | whole number, from 1 |  | The revision you read. Refused with 409 `conflict` when it changed since. |
| `author` | `agent`, `user` |  | Who is recorded as the revision's author. Default: `user`. |

```bash
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A1/restore \
  -H 'content-type: application/json' \
  -d '{"revision": 1}'
```

```json
{
  "key": "WEB-A1",
  "revision": 3,
  "content": "{\n  \"columns\": [\n    {\"name\":\"What\",\"type\":\"text\"},\n    {\"name\":\"Per month\",\"type\":\"number\"}\n  ],\n  \"rows\": [\n    [\"Mail\",4]\n  ]\n}\n",
  …
}
```

### Download an artifact

`GET /api/artifacts/:id/download`

As one file: a site as a zip, a sheet or a design as a page of its own, the others as they are.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |

```bash
curl -s -o costs.html http://127.0.0.1:4848/api/artifacts/WEB-A1/download
```

Answers: The file.

### Download a site

`GET /api/artifacts/:id/zip`

A site's files as a zip; for another kind, 400.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/projects/WEB/artifacts \
  -H 'content-type: application/json' \
  -d '{"title": "Landing page", "kind": "site", "content": "{\"files\":{\"index.html\":\"<h1>Hello</h1>\"}}"}'
curl -s -o landing.zip http://127.0.0.1:4848/api/artifacts/WEB-A2/zip
```

Answers: The zip.

### Save an artifact as a PDF

`GET /api/artifacts/:id/pdf`

Laid out for paper. Needs Chrome, Chromium or Edge on the machine: without one, 503 `browser`. A `Slate-Note` header says what could not be loaded.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |
| `frames` | `chosen` |  | Only the frames the user has chosen. Default: all. |

```bash
curl -s -o costs.pdf http://127.0.0.1:4848/api/artifacts/WEB-A1/pdf
```

Answers: The PDF.

### Save a design as pictures

`GET /api/artifacts/:id/kit`

A zip with each drawing as SVG and PNG, each web page as HTML, and an `index.html` that shows them. It needs no browser.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |
| `frames` | `chosen` |  | Only the frames the user has chosen. Default: all. |

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/projects/WEB/artifacts \
  -H 'content-type: application/json' \
  -d '{"title": "Logo", "kind": "design", "content": "{\"frames\":[{\"name\":\"Mark\",\"width\":100,\"height\":100,\"content\":\"<svg xmlns=\\\"http://www.w3.org/2000/svg\\\" viewBox=\\\"0 0 100 100\\\"><circle cx=\\\"50\\\" cy=\\\"50\\\" r=\\\"40\\\"/></svg>\"},{\"name\":\"Card\",\"kind\":\"html\",\"width\":300,\"height\":100,\"content\":\"<p>Ada Lovelace</p>\"}]}"}'
curl -s -o logo.zip http://127.0.0.1:4848/api/artifacts/WEB-A3/kit
```

Answers: The zip.

### Say which frame is open

`POST /api/artifacts/:id/focus`

Slate's page calls this when the user opens a frame of a design on its own, so that an agent knows which one they mean.

| In the body | Type | | What |
|---|---|---|---|
| `frame` | text |  | The frame's id; without one, none is open. |
| `selection` | object |  | The shape selected in it: `path`, `name`, `kind` and `markup`. |

```bash
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A3/focus \
  -H 'content-type: application/json' \
  -d '{"frame": "mark"}'
```

```json
{
  "focus": {
    "artifact": {
      "id": "NRNaqmzCOJ",
      "key": "WEB-A3",
      "projectId": "5bAEXdujbf",
      "item": null,
      "kind": "design",
      "title": "Logo",
      "revision": 1,
      "author": "user",
      "size": 491,
      "createdAt": "2026-03-02T15:40:00.000Z",
      "updatedAt": "2026-03-02T15:40:00.000Z"
    },
    "frame": {
      "id": "mark",
      "name": "Mark",
      "kind": "svg",
      "width": 100,
      "height": 100,
      "iterations": 0
    },
    "selection": null,
    "last_selection": null,
    "since": "2026-03-02T15:45:00.000Z"
  }
}
```

### Read which frame is open

`GET /api/focus`

`focus` is null when none is.

```bash
curl -s http://127.0.0.1:4848/api/focus
```

Answers: As above.

### Move an artifact to another project

`POST /api/artifacts/:id/move`

With its revisions. It gets the other project's next key.

| In the body | Type | | What |
|---|---|---|---|
| `projectId` | text | required | The other project, by id or key. |
| `itemId` | text, or null |  | An item there to attach it to. |

```bash
curl -s -o /dev/null http://127.0.0.1:4848/api/projects \
  -H 'content-type: application/json' \
  -d '{"name": "App", "key": "APP", "path": "/home/you/code/app"}'
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A1/move \
  -H 'content-type: application/json' \
  -d '{"projectId": "APP"}'
```

```json
{ "id": "ZwZxzZdAQV", "key": "APP-A1", "title": "Costs", … }
```

### Delete an artifact

`DELETE /api/artifacts/:id`

For good, with its revisions.

```bash
curl -s -X DELETE http://127.0.0.1:4848/api/artifacts/APP-A1
```

```json
{ "ok": true }
```

### Create the personal space

`POST /api/personal`

A project for artifacts that belong to no repository. Answers the one there is when there is one.

```bash
curl -s -X POST http://127.0.0.1:4848/api/personal
```

Answers: `project`, as in *Read a project*.

### Read the personal space

`GET /api/personal`

`project` is null when it has not been created.

```bash
curl -s http://127.0.0.1:4848/api/personal
```

Answers: As above.

### Embed fonts in a picture

`POST /api/artifacts/:id/fonts`

For slate's own page: puts the Google Fonts an SVG names inside it, when the project may load from CDNs.

| In the body | Type | | What |
|---|---|---|---|
| `svg` | text | required | The picture. |

```bash
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A3/fonts \
  -H 'content-type: application/json' \
  -d '{"svg": "<svg/>"}'
```

```json
{ "svg": "<svg/>" }
```

### Read what is printed

`GET /api/artifacts/:id/print`

For slate's own page: what it lays out for paper.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |
| `frames` | `chosen` |  | Only the frames the user has chosen. Default: all. |

```bash
curl -s http://127.0.0.1:4848/api/artifacts/WEB-A3/print
```

Answers: The artifact's title and its parts as HTML.

### Open a site

`GET /sites/:ref/*` · `GET /sites/:ref`

The files of a site as a browser asks for them. `/sites/WEB-A2` leads to its first page. What is not there is a 404 in plain text.

```bash
curl -s http://127.0.0.1:4848/sites/WEB-A2/
```

Answers: The page.

### Open a page or a frame

`GET /pages/:ref` · `GET /pages/:ref/:frame`

A web page artifact, or an HTML frame of a design, on its own. What is not there is a 404 in plain text.

| In the address | Type | | What |
|---|---|---|---|
| `revision` | whole number, from 1 |  | An earlier revision. Default: the present one. |
| `iteration` | whole number, from 1 |  | Of a frame: an earlier iteration. Default: the present one. |

```bash
curl -s http://127.0.0.1:4848/pages/WEB-A3/card
```

Answers: The page.

## The architecture map

Diagrams of a TypeScript or JavaScript repository, made by `slate arch`.

### List the views

`GET /api/projects/:id/architecture`

Those in `docs/architecture`, or the copy slate keeps.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/architecture
```

Answers: A list of `name`, `title`, `file`, `mtime` and `size`.

### Read a view

`GET /api/projects/:id/architecture/:name`

Its markdown, up to 256 KB.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/architecture/system
```

```markdown
# System

The website and its mail sender.
```

### Check the map

`GET /api/projects/:id/architecture-status`

Whether slate can make one, whether it is making it now, and whether the components follow the code.

```bash
curl -s http://127.0.0.1:4848/api/projects/WEB/architecture-status
```

```json
{ "components": "none", "source": "repo", "supported": false, "running": false, "run": null }
```

### Generate the map

`POST /api/projects/:id/architecture-generate`

202 when it has begun; follow it with *Check the map*. 409 when the repository is not TypeScript or JavaScript.

```bash
curl -s -X POST http://127.0.0.1:4848/api/projects/WEB/architecture-generate
```

Answers: The same as *Check the map*, with `queued`.

## Slate itself

### Check that it runs

`GET /api/health` · `GET /health`

Its version, its database's, and whether a newer one is out.

```bash
curl -s http://127.0.0.1:4848/api/health
```

Answers: `ok`, `version`, `port`, `schemaVersion`, `pid`, `uptime` (seconds), `browser` (the one that prints), `latestVersion` and `updateAvailable`.

### Follow changes

`GET /api/events` · `GET /events`

A stream that stays open; see *The event stream*.

| In the address | Type | | What |
|---|---|---|---|
| `projectId` | text |  | Only what concerns this project, by id or key. |
| `workspaceId` | text |  | Only what concerns this workspace. |

```bash
curl -sN "http://127.0.0.1:4848/api/events?projectId=WEB"
```

```text
: connected

event: item.updated
data: {"type":"item.updated","workspaceId":"XzrZvIbzjZ","projectId":"5bAEXdujbf","id":"9co490ih1u","revision":2,"at":"2026-03-02T17:00:00.000Z"}
```

### Read about updates

`GET /api/update`

The version that runs, the one installed, the newest one and how the last update went.

```bash
curl -s http://127.0.0.1:4848/api/update
```

Answers: `version`, `installed`, `latestVersion`, `updateAvailable` and `run`, the last update or null.

### Update slate

`POST /api/update`

Only slate's own page may start one. From a script, run `slate upgrade`.

```bash
curl -s -X POST http://127.0.0.1:4848/api/update
```

Answers 403:

```json
{
  "error": {
    "code": "forbidden",
    "message": "only slate's own page can start an update; elsewhere run `slate upgrade`"
  }
}
```

### See what agents get

`GET /api/agents`

The MCP tools and prompts, and whether Claude Code is connected.

```bash
curl -s http://127.0.0.1:4848/api/agents
```

Answers: `tools`, `prompts` and `claude`.

### Speak MCP

`POST /mcp`

The MCP server, over streamable HTTP without sessions. An MCP client talks to it: `slate connect` sets yours up.

```bash
curl -s -H 'accept: application/json, text/event-stream' http://127.0.0.1:4848/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "ping"}'
```

```json
{ "result": {}, "jsonrpc": "2.0", "id": 1 }
```

### MCP without sessions

`GET /mcp` · `DELETE /mcp`

There is no stream to open and no session to end.

```bash
curl -s http://127.0.0.1:4848/mcp
```

Answers 405:

```json
{ "jsonrpc": "2.0", "error": { "code": -32000, "message": "Method not allowed" }, "id": null }
```
