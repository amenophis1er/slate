/**
 * Edits made to an artifact or a card while its server is stopped, against the built server (`pnpm -r build` first), which each
 * test stops and starts again on the same port with the same data, as `slate upgrade` does.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const AWAY = "slate is not answering";
let server: ChildProcess | null = null;
let home: string;
let port: number;
let base: string;
let projectId: string;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

async function start(on = port): Promise<void> {
  const child = spawn(process.execPath, [BIN, "start", "--port", String(on)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  server = child;
  for (let i = 0; i < 100; i++) {
    const health = await fetch(`http://127.0.0.1:${on}/api/health`).then((r) => r.json() as Promise<{ pid: number }>, () => null);
    if (health?.pid === child.pid) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the server did not start");
}

async function stop(): Promise<void> {
  const child = server;
  server = null;
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill();
  await gone;
}

async function api<T = Record<string, unknown>>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** A tool call as an agent makes it, to the server on port `on`. */
async function mcp<T = Record<string, unknown>>(name: string, args: Record<string, unknown>, on = port): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${on}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  const result = JSON.parse(data).result as { isError?: boolean; content: { text: string }[] };
  if (result.isError) throw new Error(`${name}: ${result.content[0]!.text}`);
  return JSON.parse(result.content[0]!.text) as T;
}

/** An agent's write while the page's server is away: slate runs on another port meanwhile, where the page does not look. */
async function writtenMeanwhile(args: Record<string, unknown>, tool = "update_artifact"): Promise<void> {
  const other = await freePort();
  await start(other);
  await mcp(tool, args, other);
  await stop();
}

interface Kept {
  content: string;
  revision: number;
  author: string;
}
const read = (id: string) => api<Kept>("GET", `/artifacts/${id}`);

async function open(page: Page, kind: string, title: string, content: string) {
  const { id } = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind, title, content });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${id}`);
  // Whole before the server goes: a page that has not loaded has nothing to edit.
  const drawn = { html: '[data-testid="html-page"]', sheet: '[data-cell="0:0"]', canvas: ".excalidraw canvas.interactive", design: "[data-frame]" }[kind];
  await expect(drawn ? page.locator(drawn).first() : page.getByText(/\w+\n/.exec(content)![0].trim(), { exact: true })).toBeVisible();
  return { id, doc: page.getByRole("article", { name: title }) };
}
const away = (page: Page) => page.getByRole("alert").filter({ hasText: AWAY });

/** Writes over the text of an element of the web page on show. */
const heading = (page: Page) => page.frameLocator('[data-testid="html-page"]').locator("h1");
async function write(page: Page, selector: string, text: string): Promise<void> {
  const el = page.frameLocator('[data-testid="html-page"]').locator(selector);
  await el.dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await expect(el).toHaveText(text);
}
const editPage = (page: Page) => page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-away-")));
  const repo = path.join(home, "ws", "shop");
  mkdirSync(repo, { recursive: true });
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  await start();
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  projectId = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "shop", path: repo })).id;
});
test.beforeEach(async () => {
  if (!server) await start();
});
test.afterAll(async () => {
  await stop();
  rmSync(home, { recursive: true, force: true });
});

const SAVED = { timeout: 20_000 };
const gone = (page: Page) => expect(page.getByRole("alert")).toHaveCount(0);
/** Longer than the browser waits to open its event stream again, which reads everything anew. */
const settle = (page: Page) => page.waitForTimeout(3500);

async function type(page: Page, row: number, text: string): Promise<void> {
  await page.locator(`[data-cell="${row}:0"]`).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}
const SHEET = JSON.stringify({ columns: ["Name"], rows: [["a"], ["b"], ["c"]] });
const rows = async (id: string) => (JSON.parse((await read(id)).content) as { rows: unknown[][] }).rows.map((r) => r[0]);

async function draw(page: Page, n: number): Promise<void> {
  const surface = page.locator(".excalidraw canvas.interactive");
  await expect(surface).toBeVisible();
  await page.waitForTimeout(500);
  const box = (await surface.boundingBox())!;
  await surface.click({ position: { x: 700, y: 560 } });
  await page.keyboard.press("r");
  await page.mouse.move(box.x + 330 + n * 90, box.y + 220);
  await page.mouse.down();
  await page.mouse.move(box.x + 380 + n * 90, box.y + 270, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(900);
}
const elements = async (id: string) => (JSON.parse((await read(id)).content) as { elements: { isDeleted?: boolean }[] }).elements.filter((e) => !e.isDeleted).length;

const CIRCLE = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle id="dot" cx="200" cy="200" r="60"/></svg>';
interface Board {
  frames: { id: string; content: string; iterations: unknown[] }[];
}
const board = async (id: string) => JSON.parse((await read(id)).content) as Board;
const place = (svg: string) => /translate\([^)]*\)/.exec(svg)?.[0];

test("edits to a web page made while the server is stopped stay, are saved when it is back, and can still be undone", async ({ page }) => {
  const { id } = await open(page, "html", "Away page", "<h1>Welcome</h1><p>Body</p>");
  await editPage(page);
  await stop();
  let sent = 0;
  page.on("request", (r) => void (r.method() === "PATCH" && sent++));
  await write(page, "h1", "Hello");
  await expect(away(page)).toBeVisible();
  // The next edit is no answer: the page goes on saying so.
  await write(page, "p", "Text");
  await expect(away(page)).toBeVisible();
  await settle(page);
  expect(sent).toBeLessThanOrEqual(4);
  await start();
  await expect.poll(async () => (await read(id)).content, SAVED).toBe("<h1>Hello</h1><p>Text</p>");
  await gone(page);
  await settle(page);
  await expect(heading(page)).toHaveText("Hello");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await read(id)).content).toBe("<h1>Hello</h1><p>Body</p>");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await read(id)).content).toBe("<h1>Welcome</h1><p>Body</p>");
});

test("edits to a sheet made while the server is stopped are saved when it is back, in order and once", async ({ page }) => {
  const { id, doc } = await open(page, "sheet", "Away sheet", SHEET);
  await stop();
  await page.locator('[data-cell="0:0"]').click();
  await doc.getByRole("button", { name: "Row", exact: true }).click();
  await type(page, 1, "New");
  await type(page, 3, "C");
  await expect(away(page)).toBeVisible();
  await settle(page);
  await expect(page.locator('[data-cell="1:0"]')).toHaveText("New");
  await start();
  await expect.poll(() => rows(id), SAVED).toEqual(["a", "New", "b", "C"]);
  await gone(page);
  await type(page, 0, "A");
  await expect.poll(() => rows(id)).toEqual(["A", "New", "b", "C"]);
});

test("strokes drawn while the server is stopped are saved when it is back", async ({ page }) => {
  const { id } = await open(page, "canvas", "Away drawing", JSON.stringify({ elements: [] }));
  await draw(page, 0);
  await expect.poll(() => elements(id)).toBe(1);
  await stop();
  await draw(page, 1);
  await expect(away(page)).toBeVisible();
  await draw(page, 2);
  await settle(page);
  await start();
  await expect.poll(() => elements(id), SAVED).toBe(3);
  await gone(page);
});

test("edits to a design's frame made while the server is stopped are saved when it is back, also beside an agent's new frame", async ({ page }) => {
  const { id, doc } = await open(page, "design", "Away board", JSON.stringify({ frames: [{ name: "Dot", content: CIRCLE }] }));
  await page.locator('[data-frame="dot"]').click();
  const dot = page.getByTestId("svg-drawing").locator("circle#dot");
  await dot.click();
  await stop();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(away(page)).toBeVisible();
  const shown = place(await dot.evaluate((el) => el.outerHTML));
  expect(shown).toBeTruthy();
  await writtenMeanwhile({ artifact_id: id, ops: [{ op: "add_frame", name: "Other", content: CIRCLE }] });
  await start();
  await expect.poll(async () => place((await board(id)).frames[0]!.content), SAVED).toBe(shown);
  await gone(page);
  expect((await board(id)).frames.map((f) => [f.id, f.iterations.length])).toEqual([["dot", 2], ["other", 0]]);
  // Undone one by one, as before.
  await doc.getByRole("button", { name: "Undo", exact: true }).click();
  await doc.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => place((await board(id)).frames[0]!.content)).toBe(undefined);
});

test("tasks ticked while the server is stopped are saved when it is back", async ({ page }) => {
  const { id, doc } = await open(page, "markdown", "Away list", "- [ ] one\n- [ ] two\n- [ ] three\n");
  await stop();
  await doc.getByRole("checkbox").nth(0).click();
  await doc.getByRole("checkbox").nth(1).click();
  await expect(away(page)).toBeVisible();
  await settle(page);
  await expect(doc.getByRole("checkbox").nth(1)).toBeChecked();
  await start();
  await expect.poll(async () => (await read(id)).content, SAVED).toBe("- [x] one\n- [x] two\n- [ ] three\n");
  await gone(page);
});

/** A revision of someone else came while the server was away, and the user's is on top. */
const over = (page: Page, revision: number, who: string) =>
  expect(
    page.getByRole("status").filter({
      hasText: `${who === "by an agent" ? `An agent saved revision ${revision}` : `Revision ${revision} was saved elsewhere`} while slate was not answering. Your version is saved on top; revision ${revision} stays in the history.`,
    }),
  ).toBeVisible(SAVED);
const historyOf = async (id: string) => (await api<{ revision: number; author: string }[]>("GET", `/artifacts/${id}/revisions`)).map((r) => `${r.revision} ${r.author}`);

test("a page and a drawing are saved over what someone else wrote meanwhile, which stays in the history, and the page says so", async ({ page }) => {
  test.setTimeout(90_000);
  const rects = JSON.stringify({ elements: [1, 2].map((n) => ({ type: "rectangle", id: `r${n}`, x: n * 200, y: 0, width: 80, height: 60 })) });
  for (const [kind, content, other] of [
    ["html", "<h1>Welcome</h1><p>Body</p>", "<h1>By another</h1>"],
    ["canvas", JSON.stringify({ elements: [] }), rects],
  ] as const) {
    for (const who of ["by an agent", "made elsewhere"]) {
      if (!server) await start();
      const { id } = await open(page, kind, `Over ${kind} ${who}`, content);
      if (kind === "html") {
        // The user's own first, so that the other tab's could be a step of the same run.
        await editPage(page);
        await write(page, "p", "Before");
        await expect.poll(async () => (await read(id)).revision).toBe(2);
      } else {
        await draw(page, 0);
        await expect.poll(() => elements(id)).toBe(1);
      }
      await stop();
      if (kind === "html") {
        await write(page, "h1", "Mine");
        await write(page, "p", "Mine too");
      } else await draw(page, 1);
      await expect(away(page)).toBeVisible();
      const elsewhere = await freePort();
      await start(elsewhere);
      if (who === "by an agent") await mcp("update_artifact", { artifact_id: id, content: other }, elsewhere);
      else {
        const res = await fetch(`http://127.0.0.1:${elsewhere}/api/artifacts/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: other }) });
        expect(res.ok).toBe(true);
      }
      await stop();
      await start();
      await over(page, 3, who);
      await gone(page);
      if (kind === "html") await expect.poll(async () => (await read(id)).content).toBe("<h1>Mine</h1><p>Mine too</p>");
      else expect(await elements(id)).toBe(2);
      expect(await historyOf(id)).toContain(`3 ${who === "by an agent" ? "agent" : "user"}`);
      const kept = await api<Kept>("GET", `/artifacts/${id}?revision=3`);
      if (kind === "html") expect(kept.content).toBe(other);
      else expect((JSON.parse(kept.content) as { elements: unknown[] }).elements).toHaveLength(2);
      await page.getByRole("button", { name: "Dismiss" }).click();
      await expect(page.getByRole("status").filter({ hasText: "saved on top" })).toHaveCount(0);
    }
  }
});

test("a frame an agent changed meanwhile takes the user's edit too, and keeps the agent's as an iteration", async ({ page }) => {
  const { id } = await open(page, "design", "Same frame", JSON.stringify({ frames: [{ name: "Dot", content: CIRCLE }] }));
  await page.locator('[data-frame="dot"]').click();
  await page.getByTestId("svg-drawing").locator("circle#dot").click();
  await stop();
  await page.keyboard.press("ArrowDown");
  await expect(away(page)).toBeVisible();
  const agents = CIRCLE.replace('r="60"', 'r="90"');
  await writtenMeanwhile({ artifact_id: id, ops: [{ op: "update_frame", frame: "dot", content: agents }] });
  await start();
  await over(page, 2, "by an agent");
  await gone(page);
  const [dot] = (await board(id)).frames;
  expect(place(dot!.content)).toBeTruthy();
  expect((dot!.iterations as { content: string }[]).some((i) => i.content.includes('r="90"'))).toBe(true);
});

test("a frame chosen while the server is away shows as chosen, and is when it is back, also after another tab's write", async ({ page }) => {
  const { id } = await open(page, "design", "Choice", JSON.stringify({ frames: [{ name: "Dot", content: CIRCLE }, { name: "Other", content: CIRCLE }] }));
  await page.locator('[data-frame="dot"]').click();
  await stop();
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  await expect(away(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Chosen", exact: true })).toBeVisible();
  const elsewhere = await freePort();
  await start(elsewhere);
  await fetch(`http://127.0.0.1:${elsewhere}/api/artifacts/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops: [{ op: "update_frame", frame: "other", content: CIRCLE.replace("60", "70") }] }) });
  await stop();
  await start();
  await expect(away(page)).toHaveCount(0, SAVED);
  await gone(page);
  expect((JSON.parse((await read(id)).content) as { frames: { id: string; chosen?: boolean }[] }).frames.map((f) => [f.id, !!f.chosen])).toEqual([["dot", true], ["other", false]]);
});

test("tasks ticked in a list an agent rewrote meanwhile are ticked where they are by then, and one that is gone is told", async ({ page }) => {
  const { id, doc } = await open(page, "markdown", "Rewritten list", "- [ ] one\n- [ ] two\n- [ ] three\n- [ ] four\n");
  await stop();
  // The second is ticked and unticked.
  for (const n of [0, 1, 2, 3, 1]) await doc.getByRole("checkbox").nth(n).click();
  await expect(away(page)).toBeVisible();
  await writtenMeanwhile({ artifact_id: id, content: "- [ ] zero\n- [ ] one\n- [ ] three\n" });
  await start();
  await expect(page.getByRole("alert")).toContainText("This was rewritten meanwhile, and “two” is not in it as it was, so your change to that task was not saved. This happened 2 times. This was rewritten meanwhile, and “four” is not in it as it was, so your change to that task was not saved.", SAVED);
  await expect.poll(async () => (await read(id)).content).toBe("- [ ] zero\n- [x] one\n- [x] three\n");
  await expect(doc.getByRole("checkbox").nth(0)).not.toBeChecked();
  await expect(doc.getByRole("checkbox").nth(2)).toBeChecked();
  // The next tick does not take the notice away, nor does one that fails and one that then goes through.
  let failing = true;
  await page.route(`**/api/artifacts/${id}`, (route) => (failing && route.request().method() === "PATCH" ? route.fulfill({ status: 500, json: { error: { code: "internal", message: "disk full" } } }) : route.continue()));
  await doc.getByRole("checkbox").nth(0).click();
  await expect(page.getByRole("alert").filter({ hasText: "disk full" })).toBeVisible();
  failing = false;
  await doc.getByRole("checkbox").nth(0).click();
  await expect(page.getByRole("alert").filter({ hasText: "disk full" })).toHaveCount(0);
  await doc.getByRole("checkbox").nth(0).click();
  await expect.poll(async () => (await read(id)).content).toBe("- [x] zero\n- [x] one\n- [x] three\n");
  await expect(page.getByRole("alert")).toContainText("“two” is not in it as it was");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await gone(page);
});

test("what another tab saved meanwhile stays in the history when ticks go on top of it", async ({ page }) => {
  const { id, doc } = await open(page, "markdown", "Ticks of two tabs", "- [ ] one\n- [ ] two\n");
  await stop();
  await doc.getByRole("checkbox").nth(0).click();
  await doc.getByRole("checkbox").nth(1).click();
  await expect(away(page)).toBeVisible();
  const elsewhere = await freePort();
  await start(elsewhere);
  await fetch(`http://127.0.0.1:${elsewhere}/api/artifacts/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "By another tab\n\n- [ ] one\n- [ ] two\n" }) });
  await stop();
  await start();
  await expect.poll(async () => (await read(id)).content, SAVED).toBe("By another tab\n\n- [x] one\n- [x] two\n");
  expect(await historyOf(id)).toEqual(["4 user", "2 user", "1 agent"]);
});

test("a page that cannot be saved over what an agent wrote meanwhile is there to copy", async ({ page }) => {
  const { id } = await open(page, "html", "Not saved over", "<h1>Welcome</h1><p>Body</p>");
  await editPage(page);
  await stop();
  await write(page, "h1", "Mine");
  await expect(away(page)).toBeVisible();
  await writtenMeanwhile({ artifact_id: id, content: "<h1>By an agent</h1>" });
  await page.route(`**/api/artifacts/${id}`, (route) => {
    const patch = route.request().method() === "PATCH" ? (route.request().postDataJSON() as { expectedRevision?: number }) : null;
    return patch?.expectedRevision === 2 ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "disk full" } }) }) : route.continue();
  });
  await start();
  await expect(page.getByRole("alert").filter({ hasText: "disk full" })).toBeVisible(SAVED);
  await expect(heading(page)).toHaveText("By an agent", SAVED);
  await page.unroute(`**/api/artifacts/${id}`);
  await write(page, "h1", "Next");
  await expect.poll(async () => (await read(id)).content).toBe("<h1>Next</h1>");
  await expect(page.getByRole("button", { name: "Copy your version" })).toBeVisible();
});

test("edits of a sheet an agent rewrote meanwhile go to their rows; without a certain one the page says so, and has them to copy", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { id } = await open(page, "sheet", "Rewritten sheet", SHEET);
  await stop();
  await type(page, 0, "Mine");
  await type(page, 1, "Mine too");
  await expect(away(page)).toBeVisible();
  await writtenMeanwhile({ artifact_id: id, content: JSON.stringify({ columns: ["Name"], rows: [["zero"], ["b"], ["c"]] }) });
  await start();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("it is not certain where your last change belongs now, so it was not saved.", SAVED);
  await expect(alert).toContainText("The edits made right after it were not saved either.");
  expect(await read(id)).toMatchObject({ revision: 2, author: "agent" });
  await expect(page.locator('[data-cell="0:0"]')).toHaveText("zero");
  await page.getByRole("button", { name: "Copy your version" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Mine\nMine too\nc");
  // The next edit is made to it.
  await type(page, 1, "B");
  await expect.poll(() => rows(id)).toEqual(["zero", "B", "c"]);
  // The user's version stays to be copied until they are done with it.
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await gone(page);
});

test("cells an agent wrote in meanwhile take the user's edits, and the page says whose value that was", async ({ page }) => {
  const { id } = await open(page, "sheet", "Same cells", SHEET);
  const long = `agent ${"wrote a lot ".repeat(300)}`.trim();
  await stop();
  await type(page, 0, "Mine");
  await type(page, 2, "Mine too");
  await expect(away(page)).toBeVisible();
  await writtenMeanwhile({ artifact_id: id, ops: [{ op: "insert", at: 1, rows: [["zero"]] }, { op: "set", row: 2, column: 1, value: long }, { op: "set", row: 4, column: 1, value: "agent too" }] });
  await start();
  await expect(page.getByRole("status").filter({ hasText: "Your edit of row 2, Name is saved over “agent wrote a lot wrote a lot wrote a lot wrote a lot wrote…”, written by an agent meanwhile, and so is 1 other cell. The history has what was there." })).toBeVisible(SAVED);
  await gone(page);
  expect(await rows(id)).toEqual(["zero", "Mine", "b", "Mine too"]);
  expect((JSON.parse((await api<Kept>("GET", `/artifacts/${id}?revision=2`)).content) as { rows: unknown[][] }).rows.map((r) => r[0])).toEqual(["zero", long, "b", "agent too"]);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("status").filter({ hasText: "is saved over" })).toHaveCount(0);
});

test("edits that wait for an artifact deleted meanwhile are told of, with the user's version to copy", async ({ page }) => {
  for (const kind of ["html", "sheet", "design"]) {
    if (!server) await start();
    const { id } = await open(page, kind, `Deleted ${kind}`, { html: "<h1>Welcome</h1><p>Body</p>", sheet: SHEET, design: JSON.stringify({ frames: [{ name: "Dot", content: CIRCLE }] }) }[kind]!);
    if (kind === "html") await editPage(page);
    if (kind === "design") {
      await page.locator('[data-frame="dot"]').click();
      await page.getByTestId("svg-drawing").locator("circle#dot").click();
    }
    await stop();
    if (kind === "html") await write(page, "h1", "Mine");
    else if (kind === "design") await page.keyboard.press("ArrowDown");
    else await type(page, 0, "Mine");
    await expect(away(page)).toBeVisible();
    const elsewhere = await freePort();
    await start(elsewhere);
    await fetch(`http://127.0.0.1:${elsewhere}/api/artifacts/${id}`, { method: "DELETE" });
    await stop();
    await start();
    const told = page.getByRole("alert").filter({ hasText: `“Deleted ${kind}” was deleted before your last changes to it were saved.` });
    await expect(told).toBeVisible(SAVED);
    await settle(page);
    await expect(told).toHaveCount(1);
    await expect(told.getByRole("button", { name: "Copy your version" })).toBeVisible();
    await told.getByRole("button", { name: "Dismiss" }).click();
    await gone(page);
  }
});

test("edits to a sheet made while the server is stopped go to their rows, wherever an agent took them meanwhile", async ({ page }) => {
  const { id, doc } = await open(page, "sheet", "Moved meanwhile", SHEET);
  await stop();
  await page.locator('[data-cell="0:0"]').click();
  await doc.getByRole("button", { name: "Row", exact: true }).click();
  await type(page, 1, "New");
  await type(page, 3, "C");
  await expect(away(page)).toBeVisible();
  await writtenMeanwhile({ artifact_id: id, ops: [{ op: "insert", at: 1, rows: [["zero"]] }, { op: "remove_rows", rows: [3] }] });
  await start();
  await expect.poll(() => rows(id), SAVED).toEqual(["zero", "a", "New", "C"]);
  await gone(page);
  await expect(page.locator('[data-cell="3:0"]')).toHaveText("C");
});

test("a change that was saved before the server went away without an answer is not made twice", async ({ page }) => {
  /** The next save is made, and its answer lost. */
  const loseAnswer = async (id: string) => {
    let lost = false;
    await page.route(`**/api/artifacts/${id}`, async (route) => {
      if (route.request().method() !== "PATCH" || lost) return route.continue();
      lost = true;
      await route.fetch();
      await route.abort("connectionreset");
    });
  };
  const sheet = await open(page, "sheet", "Once", SHEET);
  await loseAnswer(sheet.id);
  await page.locator('[data-cell="0:0"]').click();
  await sheet.doc.getByRole("button", { name: "Row", exact: true }).click();
  await type(page, 1, "New");
  await expect.poll(() => rows(sheet.id), SAVED).toEqual(["a", "New", "b", "c"]);
  await gone(page);
  expect((await read(sheet.id)).revision).toBe(3);

  const design = await open(page, "design", "One variant", JSON.stringify({ frames: [{ name: "Dot", content: CIRCLE }] }));
  await loseAnswer(design.id);
  await page.locator('[data-frame="dot"]').click();
  await page.getByTitle("A variant of this frame, beside it on the board").click();
  await expect(away(page)).toBeVisible();
  await expect(away(page)).toHaveCount(0, SAVED);
  expect((await board(design.id)).frames).toHaveLength(2);
  // It opens, as when its answer comes.
  await expect(design.doc.getByRole("heading", { name: "Dot variant" })).toBeVisible();

  const canvas = await open(page, "canvas", "One stroke", JSON.stringify({ elements: [] }));
  await loseAnswer(canvas.id);
  await draw(page, 0);
  await expect(away(page)).toHaveCount(0, SAVED);
  await draw(page, 1);
  await expect.poll(() => elements(canvas.id)).toBe(2);
  await gone(page);
  expect((await read(canvas.id)).revision).toBe(3);
});

test("a variant whose answer was lost is not made again once the history cannot tell whether it was", async ({ page }) => {
  const design = await open(page, "design", "Long away", JSON.stringify({ frames: [{ name: "Dot", content: CIRCLE }] }));
  let state: "loses" | "away" | "back" = "loses";
  await page.route(`**/api/artifacts/${design.id}`, async (route) => {
    if (route.request().method() !== "PATCH" || state === "back") return route.continue();
    if (state === "loses") {
      state = "away";
      await route.fetch();
    }
    await route.abort("connectionreset");
  });
  await page.locator('[data-frame="dot"]').click();
  await page.getByTitle("A variant of this frame, beside it on the board").click();
  await expect(away(page)).toBeVisible();
  // Another tab's edits, each a revision of its own.
  for (let i = 1; i <= 50; i++) await api("PATCH", `/artifacts/${design.id}`, { ops: [{ op: "update_frame", frame: "dot", content: CIRCLE.replace("<svg", `<svg data-n="${i}"`) }] });
  state = "back";
  await expect(page.getByText(/It is not certain, so it was not made again/)).toBeVisible(SAVED);
  await expect(away(page)).toHaveCount(0);
  expect((await board(design.id)).frames).toHaveLength(2);
});

test("a text saved in the editor while the server is stopped is saved when it is back, and what is typed meanwhile stays", async ({ page }) => {
  const { id } = await open(page, "markdown", "Away text", "One\n");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const text = page.getByRole("textbox", { name: "Content" });
  await stop();
  await text.fill("Two\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(away(page)).toBeVisible();
  await text.fill("Three\n");
  await start();
  await expect.poll(async () => (await read(id)).content, SAVED).toBe("Two\n");
  await gone(page);
  await expect(text).toHaveValue("Three\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(text).toHaveCount(0);
  expect(await read(id)).toMatchObject({ content: "Three\n", revision: 3 });

  // Cancel calls it off.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await stop();
  await text.fill("Four\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(away(page)).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await start();
  await expect(away(page)).toHaveCount(0, SAVED);
  expect(await read(id)).toMatchObject({ content: "Three\n", revision: 3 });

  // Left with the browser's Back while it waits, with an agent's revision meanwhile: both are kept, which is said when the user is back.
  await page.getByRole("button", { name: "Back to artifacts" }).click();
  const row = page.getByRole("list", { name: "Artifacts" }).getByRole("button", { name: /Away text/ });
  await row.click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await stop();
  await text.fill("Five\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(away(page)).toBeVisible();
  await page.goBack();
  await expect(row).toBeVisible();
  await writtenMeanwhile({ artifact_id: id, content: "By the agent\n" });
  await start();
  await settle(page);
  await row.click();
  await over(page, 4, "by an agent");
  expect(await read(id)).toMatchObject({ content: "Five\n", revision: 5 });
});

test("a revision restored while the server is stopped is restored when it is back, unless an agent wrote meanwhile", async ({ page }) => {
  for (const agent of [false, true]) {
    if (!server) await start();
    const { id, doc } = await open(page, "markdown", `Away restore ${agent}`, "First\n");
    await mcp("update_artifact", { artifact_id: id, content: "Second\n" });
    await doc.getByTitle("Show or hide the history").click();
    await doc.getByRole("complementary", { name: "History" }).getByRole("listitem").last().getByRole("button").click();
    await expect(doc).toContainText("First");
    await stop();
    await doc.getByRole("button", { name: "Restore this revision" }).click();
    await expect(away(page)).toBeVisible();
    if (agent) await writtenMeanwhile({ artifact_id: id, content: "By the agent\n" });
    await start();
    await expect(away(page)).toHaveCount(0, SAVED);
    expect(await read(id)).toMatchObject({ content: agent ? "By the agent\n" : "First\n", revision: 3 });
    if (agent) await expect(page.getByRole("alert")).toContainText("so revision 1 was not restored");
    else await gone(page);
  }
});

test("leaving the artifact keeps its unsaved edits for when the server is back; leaving slate with them asks first", async ({ page }) => {
  const { id, doc } = await open(page, "sheet", "Left while away", SHEET);
  await stop();
  await type(page, 0, "A");
  await expect(away(page)).toBeVisible();
  await page.getByRole("button", { name: "Back to artifacts" }).click();
  await page.getByRole("list", { name: "Artifacts" }).getByRole("button", { name: /Left while away/ }).click();
  await expect(away(page)).toBeVisible();
  await expect(page.locator('[data-cell="0:0"]')).toHaveText("A");
  await type(page, 1, "B");

  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.type());
    void d.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expect(doc).toBeVisible();
  await start();
  await expect.poll(() => rows(id), SAVED).toEqual(["A", "B", "c"]);
  await gone(page);
  // With everything saved nothing is asked.
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(asked).toHaveLength(1);
});

/** A card open beside the board, whole. */
async function openCard(page: Page, title: string, details: string) {
  const { id, key } = await api<{ id: string; key: string }>("POST", "/items", { projectId, title, details, tags: ["till"] });
  await page.goto(`${base}/?project=${projectId}&view=board&item=${id}`);
  const sheet = page.getByRole("complementary", { name: "Item" });
  await expect(sheet.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  await expect(sheet.getByRole("button", { name: "Preview" })).toBeVisible();
  const card = () => api<{ title: string; details: string; tags: string[]; priority: number; revision: number }>("GET", `/items/${id}`);
  return { id, key, sheet, card };
}
async function retitle(sheet: Locator, title: string): Promise<void> {
  await sheet.getByRole("textbox", { name: "Title" }).fill(title);
  await sheet.getByRole("textbox", { name: "Title" }).press("Enter");
}
async function rewrite(sheet: Locator, details: string): Promise<void> {
  await sheet.getByRole("button", { name: "Write" }).click();
  await sheet.getByRole("textbox", { name: "Details" }).fill(details);
  await sheet.getByRole("button", { name: "Preview" }).click();
}

test("a card edited while the server is away keeps the text, and is saved with what an agent wrote elsewhere on it", async ({ page }) => {
  const { id, sheet, card } = await openCard(page, "Paint the door", "- [ ] Sand it\n- [ ] Paint it");
  await stop();
  await retitle(sheet, "Paint the gate");
  await rewrite(sheet, "- [ ] Sand it\n- [ ] Paint it\n- [ ] Let it dry");
  await sheet.getByRole("checkbox").nth(2).click();
  await sheet.getByRole("button", { name: "Tag", exact: true }).click();
  await sheet.getByRole("textbox", { name: "New tag" }).fill("garden");
  await sheet.getByRole("textbox", { name: "New tag" }).press("Enter");
  await expect(away(page)).toBeVisible();
  // A read that fails meanwhile, as one does when the window is looked at again, takes nothing away.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(500);
  await expect(sheet.getByRole("textbox", { name: "Title" })).toHaveValue("Paint the gate");
  await expect(sheet.getByRole("checkbox").nth(2)).toBeChecked();
  await expect(page.locator(`[data-card-id="${id}"]`)).toContainText("Paint the gate");
  await writtenMeanwhile({ item_id: id, details: "- [x] Sand it\n- [ ] Paint it", priority: 3 }, "update_item");
  await start();
  await expect(away(page)).toHaveCount(0, SAVED);
  await gone(page);
  expect(await card()).toMatchObject({ title: "Paint the gate", details: "- [x] Sand it\n- [ ] Paint it\n- [x] Let it dry", tags: ["till", "garden"], priority: 3 });
  await expect(sheet.getByRole("textbox", { name: "Title" })).toHaveValue("Paint the gate");
  await expect(sheet.getByRole("checkbox").nth(0)).toBeChecked();
  await expect(sheet.getByRole("contentinfo").or(sheet.locator(".st-item-foot"))).toContainText("Saved");
});

test("a card closed for another while the server is away is saved too, and what someone else wrote in it is not written over", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const other = await openCard(page, "Buy hinges", "Six");
  const { id, key, sheet, card } = await openCard(page, "Oil the lock", "By hand");
  await expect(page.locator(`[data-card-id="${other.id}"]`)).toBeVisible();
  await stop();
  await retitle(sheet, "Oil the locks");
  await rewrite(sheet, "With graphite");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  // Wherever the user is.
  await expect(away(page)).toBeVisible();
  await expect(page.locator(`[data-card-id="${id}"]`)).toContainText("Oil the locks");
  await writtenMeanwhile({ item_id: id, details: "Replaced by the agent" }, "update_item");
  await start();
  const alert = page.getByRole("alert").filter({ hasText: `${key}: The details were rewritten elsewhere meanwhile, so yours were not saved.` });
  await expect(alert).toBeVisible(SAVED);
  await expect(away(page)).toHaveCount(0, SAVED);
  expect(await card()).toMatchObject({ title: "Oil the locks", details: "Replaced by the agent" });
  await page.locator(`[data-card-id="${other.id}"]`).click();
  await expect(sheet.getByRole("textbox", { name: "Title" })).toHaveValue("Buy hinges");
  await alert.getByRole("button", { name: "Copy your version" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("With graphite");
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await gone(page);
});

test("a card deleted meanwhile leaves what the user wrote to copy; leaving slate before asks first", async ({ page }) => {
  const { id, sheet } = await openCard(page, "Hang the lamp", "In the hall");
  await stop();
  await rewrite(sheet, "In the kitchen");
  await expect(away(page)).toBeVisible();
  let asked = 0;
  page.once("dialog", (d) => (asked++, void d.dismiss()));
  await page.evaluate(() => void setTimeout(() => location.reload()));
  await expect.poll(() => asked).toBe(1);
  await writtenMeanwhile({ item_id: id, confirm: true }, "delete_item");
  await start();
  const alert = page.getByRole("alert").filter({ hasText: "“Hang the lamp” was deleted before your last change to it was saved." });
  await expect(alert).toBeVisible(SAVED);
  await expect(alert.getByRole("button", { name: "Copy your version" })).toBeVisible();
});
