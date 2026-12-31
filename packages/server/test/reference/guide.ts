import { ERROR_CODES } from "@slate/core";
import { errorStatus } from "../../src/api.js";
import { shown } from "./render.js";
import type { World } from "./world.js";

/** What each error code means, for whoever called. */
const ERRORS: Record<(typeof ERROR_CODES)[number], string> = {
  not_found: "There is nothing with that id or key.",
  invalid_argument: "A field is missing, unknown or out of its limits. `data.issues` says which.",
  invalid_anchor: "The item in `after` or `before` is not in that column.",
  conflict: "It changed since you read it, or it is not in the state this needs.",
  claimed: "Someone else holds the item. `data` says who, and until when.",
  containment: "The folder is not where it must be, such as a project outside its workspace.",
  status_in_use: "A column that would go away still has items: say where they go in `remap`.",
  milestone_in_use: "The same for a milestone.",
  inbox_full: "The project has as many open issues as it takes.",
  thread_full: "The item, or the project, has as many messages as it takes.",
  reviews_full: "The item has as many reviews as it takes.",
  wakes_off: "The user has not allowed waiting on the item, or its wake-ups are used up.",
  link_cycle: "The items would block each other in a circle.",
  no_project: "The directory is in a workspace, but in no project. 404 from `GET /api/context`.",
  no_context: "The directory is in no workspace. 404 from `GET /api/context`.",
  sandbox: "A file outside the project was asked for.",
  browser: "There is no browser to print with, or it failed.",
  too_large: "A file or a text is over its limit.",
  schema_too_new: "The database was written by a newer slate.",
};

export const INTRO = `
<!-- Made by packages/server/test/reference. Change the words there, then:
     SLATE_WRITE_DOCS=1 pnpm --filter @slate/server exec vitest run test/reference -->

# The HTTP API

Slate's server answers HTTP on your own machine. Its page is made with this API, and your scripts can use all of it.

**The address** is \`http://127.0.0.1:4848\`, while slate runs (\`slate status\` tells the port if you chose another). It answers
this machine only. There is no password: whoever can run programs here can use it. A request whose \`Host\` is not
\`127.0.0.1\` or \`localhost\` with that port is refused with 403, and so is one from another website's page (its \`Origin\` is
not slate's), so a site you visit cannot reach your board.

**Requests and answers** are JSON, unless a route says otherwise. Send \`content-type: application/json\` with a body. A true or
false in the address is written \`true\` or \`false\`.

**Ids and keys.** Everything has an id that never changes. Projects, items and what they hold also have a key that people read:
\`WEB\`, \`WEB-1\` (an item), \`WEB-A1\` (an artifact), \`WEB-I1\` (an issue), \`WEB-M1\` (a message), \`WEB-R1\` (a review). \`:id\` in a
route takes either.

**Revisions.** Items and artifacts have a \`revision\` that goes up with each change. To be sure that you do not write over
what someone else did, send the one you read as \`expectedRevision\`: if it has changed since, nothing is written and you get
409 \`conflict\`, with what is there now in \`data\`. Without it, the last to write wins.

**Times** are ISO 8601, in UTC.

**Unknown fields.** Changing a workspace or a project, issues, threads, waiting and reviews refuse a field they do not know. The
other routes ignore it, so read the answer to see that what you meant was done. Answers may gain fields in a later version: skip those you do not know.

**Other ways in.** Agents have [MCP](SPEC.md#6-mcp-server), and a terminal has the \`slate\` command. [PARITY.md](PARITY.md) says what each can do.

## Errors

An error has a status of 400 or more, and says what is wrong in words and with a code. (\`/sites\` and \`/pages\`, which a browser opens, say it in plain text.)

@ERROR@

| Code | Status | |
|---|---|---|
${ERROR_CODES.map((c) => `| \`${c}\` | ${errorStatus(c)} | ${ERRORS[c]} |`).join("\n")}
| \`forbidden\` | 403 | The request is not from this machine's own address, or only slate's page may ask this. |
| \`internal\` | 500 | Something failed in slate itself. The server's log says what. |

## The event stream

\`GET /api/events\` stays open and sends an event after each change, as [server-sent events](https://developer.mozilla.org/docs/Web/API/Server-sent_events).
\`event:\` is its type; \`data:\` is JSON with \`type\`, \`workspaceId\`, \`projectId\` (not when it concerns a whole workspace), \`id\` (of what changed),
\`revision\` when it has one, and \`at\`. It tells you *that* something changed; read the thing to know what it is now. A line that starts with \`:\` comes every
25 seconds, to keep the connection open. Events missed while you were away are not sent again: read what you need after you
connect.

| Type | The id is |
|---|---|
| \`item.created\` \`item.updated\` \`item.moved\` \`item.deleted\` | the item's |
| \`item.messages\` \`item.reviews\` \`item.wakes\` | the item's, whose thread, reviews or wake-ups changed |
| \`ref.added\` \`ref.removed\` | the reference's |
| \`link.added\` \`link.removed\` | the item linked to. Between two projects each gets one, with the other's item |
| \`artifact.created\` \`artifact.updated\` \`artifact.deleted\` | the artifact's |
| \`issue.created\` \`issue.updated\` | the issue's; the project's when several were dismissed or opened again at once |
| \`project.created\` \`project.updated\` \`project.deleted\` | the project's |
| \`project.messages\` | the project's, whose own messages changed |
| \`workspace.created\` \`workspace.updated\` \`workspace.deleted\` | the workspace's |
| \`statuses.changed\` | the project's or workspace's whose columns changed |
| \`architecture.changed\` | the project's |
`;

interface Recipe {
  title: string;
  what: string;
  run: string;
  answer?: string;
}
const BASE = "http://127.0.0.1:4848/api";
const json = (text: string, show?: string[]) => `\`\`\`json\n${shown(JSON.parse(text), show)}\n\`\`\``;

/** Runs the recipes in their order, in a slate that has the project WEB, and gives them with their answers. */
export async function RECIPES(slate: World): Promise<Recipe[]> {
  await slate.run(`curl -s ${BASE}/workspaces -d '{"name": "Work", "rootPath": "/home/you/code"}'`);
  await slate.run(`curl -s ${BASE}/projects -d '{"name": "Website", "key": "WEB", "path": "/home/you/code/website"}'`);
  const add = `curl -s ${BASE}/items \\
  -H 'content-type: application/json' \\
  -d '{"projectId": "WEB", "title": "Renew the certificate", "tags": ["ops"]}'`;
  const file = `./backup.sh || curl -s ${BASE}/projects/WEB/issues \\
  -H 'content-type: application/json' \\
  -d '{"title": "The backup failed", "reporter": "backup.sh", "fingerprint": "backup-failed"}'`;
  const move = `curl -s ${BASE}/items/WEB-1/move \\
  -H 'content-type: application/json' \\
  -d '{"status": "in_motion"}'`;
  const list = `curl -s "${BASE}/items?projectId=WEB&status=in_motion"`;
  const follow = `curl -sN "${BASE}/events?projectId=WEB" | while read -r line; do
  case "$line" in
    "event: item."*) echo "$(date +%H:%M) \${line#event: }" ;;
  esac
done`;
  const out = async (command: string) => (await slate.run(command)).out;
  const recipes: Recipe[] = [
    { title: "Add a card", what: "The answer is the whole item. Its `key` is what you use from then on.", run: add, answer: json(await out(add), ["id", "key", "title", "status", "revision"]) },
    {
      title: "File an issue from a script",
      what: "For a program that finds a problem, here a `backup.sh` that fails. It goes to the project's Issues tab, not onto its board. With the same `fingerprint`, tomorrow's run counts it once more instead of filing it again.",
      run: file,
      answer: json(await out(file), ["key", "title", "state", "count", "outcome"]),
    },
    { title: "Move a card", what: "`status` is the column's key; `GET /api/projects/WEB/statuses` lists them.", run: move, answer: json(await out(move), ["key", "status", "revision"]) },
    { title: "List what is in motion", what: "Any of the filters of *Search items* can be combined.", run: list, answer: json(await out(list), ["key", "title", "status"]) },
    { title: "Follow changes live", what: "Prints a line for each change to an item, until you stop it.", run: follow },
  ];
  await slate.follow(follow, () => slate.services.items.update({ id: "WEB-1", priority: 2 }), /^\d\d:\d\d item\.updated$/m);
  return recipes;
}

/** The answer to a request that is refused, for the page. */
export async function refusal(slate: World): Promise<string> {
  const { out } = await slate.run(`curl -s ${BASE}/items/WEB-99`);
  return json(out);
}
