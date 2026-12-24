/**
 * An update from the page, for real but for npm: the built package (`pnpm -r build` first) is copied to a global root of
 * its own, and a stand-in for npm "installs" the next version there. The server is a plain daemon (`slate start --daemon`).
 */
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const PACKAGE = fileURLToPath(new URL("../../cli", import.meta.url));
const { version: VERSION } = JSON.parse(readFileSync(path.join(PACKAGE, "package.json"), "utf8")) as { version: string };
const NEXT = VERSION.replace(/\d+$/, (n) => String(Number(n) + 1));

let dir: string;
let port: number;
let base: string;
let projectId: string;
const data = () => path.join(dir, "data");
const root = () => path.join(dir, "g", "node_modules");
const bin = () => path.join(root(), "slateboard", "dist", "bin.js");
const slate = (...args: string[]) => execFileSync(process.execPath, [bin(), ...args], { encoding: "utf8", env: env() });
const env = () => {
  const { SLATE_NO_UPDATE_CHECK: _, ...rest } = process.env;
  // Its own HOME: a slate service installed on this machine is not this one's.
  return { ...rest, HOME: dir, SLATE_HOME: data(), PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH}` };
};
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
async function api<T>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** `npm` as slate uses it. `install` writes the next version over the package, its page included, or fails. */
const NPM = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const [cmd] = process.argv.slice(2);
const dir = ${"__DIR__"}, root = path.join(dir, "g", "node_modules"), pkg = path.join(root, "slateboard");
if (cmd === "root") console.log(root);
else if (cmd === "view") console.log(JSON.stringify("${NEXT}"));
else if (fs.existsSync(path.join(dir, "refuse"))) { console.error("npm error code EACCES"); process.exit(243); }
else {
  // As npm does it: the files of the version before are gone, those a program still means to load included.
  for (const f of fs.readdirSync(path.join(pkg, "dist"))) if (f.endsWith(".js") && f !== "bin.js") {
    const from = path.join(pkg, "dist", f), to = "n" + f;
    fs.renameSync(from, path.join(pkg, "dist", to));
  }
  for (const f of fs.readdirSync(path.join(pkg, "dist"))) if (f.endsWith(".js")) {
    const file = path.join(pkg, "dist", f);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/((?:from|import)\\s*\\(?\\s*")\\.\\/([\\w-]+\\.js")/g, "$1./n$2"));
  }
  const manifest = path.join(pkg, "package.json");
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest, "utf8")), version: "${NEXT}" }));
  const assets = path.join(pkg, "dist", "ui", "assets");
  for (const f of fs.readdirSync(assets)) if (f.endsWith(".js")) {
    const js = fs.readFileSync(path.join(assets, f), "utf8");
    const next = js.replaceAll(/(["'\`])${VERSION.replaceAll(".", "\\.")}\\1/g, "$1${NEXT}$1");
    if (next !== js) fs.writeFileSync(path.join(assets, f), next);
  }
}
`;

test.beforeEach(async () => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-update-")));
  const to = path.join(root(), "slateboard");
  for (const part of ["dist", "migrations", "package.json"]) cpSync(path.join(PACKAGE, part), path.join(to, part), { recursive: true });
  symlinkSync(path.join(PACKAGE, "node_modules"), path.join(to, "node_modules"));
  mkdirSync(path.join(dir, "bin"));
  writeFileSync(path.join(dir, "bin", "npm"), NPM.replace("__DIR__", JSON.stringify(dir)));
  chmodSync(path.join(dir, "bin", "npm"), 0o755);
  mkdirSync(data(), { recursive: true });
  // As after today's check: npm's registry is not asked.
  writeFileSync(path.join(data(), "update-check.json"), JSON.stringify({ checkedAt: new Date().toISOString(), latestVersion: NEXT }));
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  slate("start", "--daemon", "--port", String(port));
  const repo = path.join(dir, "ws", "shop");
  mkdirSync(repo, { recursive: true });
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "Work", rootPath: path.dirname(repo) });
  projectId = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "Shop", path: repo })).id;
});
test.afterEach(() => {
  slate("stop");
  rmSync(dir, { recursive: true, force: true });
});

const news = (page: Page) => page.locator("[data-news]");

test("a newer version is told of, and installed with one click; an old tab offers to reload", async ({ page, context }) => {
  await page.goto(`${base}/?project=${projectId}&view=board`);
  await expect(news(page)).toContainText(`Slate ${NEXT} is out`);
  await expect(news(page).getByRole("link", { name: "What’s new" })).toHaveAttribute("href", `https://github.com/amenophis1er/slate/releases/tag/v${NEXT}`);
  const other = await context.newPage();
  await other.goto(base);
  await expect(news(other)).toBeVisible();

  await news(page).getByRole("button", { name: "Update" }).click();
  for (const tab of [page, other]) await expect(news(tab)).toContainText(`Slate is now ${NEXT}`, { timeout: 25_000 });
  await expect.poll(() => api("GET", "/update")).toMatchObject({ version: NEXT, updateAvailable: false, run: { from: VERSION, to: NEXT, state: "done" } });
  const log = () => readFileSync(path.join(data(), "logs", "update.log"), "utf8");
  await expect.poll(log).toContain("health: ok");
  await page.waitForTimeout(300);
  expect(log()).not.toContain("Cannot find module");
  await news(page).getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeVisible();
  await expect(news(page)).toHaveCount(0);
});

test("an update that fails says so, and what is running; it can be tried again", async ({ page }) => {
  writeFileSync(path.join(dir, "refuse"), "");
  await page.goto(`${base}/?project=${projectId}&view=board`);
  await news(page).getByRole("button", { name: "Update" }).click();
  await expect(news(page)).toContainText(`${NEXT} was not installed`, { timeout: 25_000 });
  await expect(news(page)).toContainText(`Slate ${VERSION} is running`);
  await expect(news(page)).toContainText(`npm install failed, still on ${VERSION}`);
  expect(readFileSync(path.join(data(), "logs", "update.log"), "utf8")).toContain("EACCES");
  rmSync(path.join(dir, "refuse"));
  await news(page).getByRole("button", { name: "Try again" }).click();
  await expect(news(page)).toContainText(`Slate is now ${NEXT}`, { timeout: 25_000 });
});

test("dismissed, it stays away until the version after; Settings still offers it", async ({ page }) => {
  await page.goto(`${base}/?project=${projectId}&view=board`);
  await news(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(news(page)).toHaveCount(0);
  await page.goto(`${base}/settings/about`);
  await expect(page.getByRole("button", { name: `Update to ${NEXT}` })).toBeVisible();
  await expect(news(page)).toHaveCount(0);
  await page.route("**/api/update", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), latestVersion: "99.0.0" } });
  });
  await page.reload();
  await expect(news(page)).toContainText("Slate 99.0.0 is out");
});

test("where slate was not installed with npm, it shows the steps", async ({ page }) => {
  writeFileSync(path.join(dir, "bin", "npm"), "#!/bin/sh\necho /nowhere\n");
  await page.goto(`${base}/?project=${projectId}&view=board`);
  await news(page).getByRole("button", { name: "Update" }).click();
  await expect(news(page)).toContainText("npm i -g slateboard@latest");
  expect(existsSync(path.join(data(), "update-run.json"))).toBe(false);
});

test("installed by hand under a server that still runs, it says to restart", async ({ page }) => {
  const manifest = path.join(root(), "slateboard", "package.json");
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), version: NEXT }));
  await page.goto(`${base}/?project=${projectId}&view=board`);
  await expect(news(page)).toContainText(`Slate ${NEXT} is installed`);
  await expect(news(page)).toContainText("slate restart");
});

test.describe("a tab older than the server", () => {
  /** The server says it is the next version; the page stays as it is. */
  const outdated = (page: Page) =>
    page.route("**/api/update", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), version: NEXT, installed: NEXT, updateAvailable: false } });
    });

  test("reloads once what is being written is saved", async ({ page }) => {
    const item = await api<{ id: string }>("POST", "/items", { projectId, title: "Paint the door" });
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=board&item=${item.id}`);
    // Answered late: reloaded before that, the page would have dropped it.
    await page.route(`**/api/items/${item.id}`, async (route) => {
      if (route.request().method() === "PATCH") await new Promise((r) => setTimeout(r, 1000));
      await route.continue();
    });
    await page.getByRole("textbox", { name: "Title" }).fill("Paint the gate");
    // Closing the item leaves the field, which saves it.
    await page.getByRole("button", { name: "Dismiss item" }).click({ position: { x: 5, y: 5 } });
    const loaded = page.waitForEvent("load");
    await news(page).getByRole("button", { name: "Reload" }).click();
    await loaded;
    expect(await api("GET", `/items/${item.id}`)).toMatchObject({ title: "Paint the gate" });
  });

  test("does not reload over a form that is not saved", async ({ page }) => {
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=board`);
    await page.getByRole("button", { name: "New item" }).first().click();
    const title = page.getByRole("textbox", { name: "New item title" });
    await title.fill("Buy hinges");
    await news(page).getByRole("button", { name: "Reload" }).click();
    await expect(news(page).getByRole("alert")).toContainText("not saved yet");
    await expect(title).toHaveValue("Buy hinges");
  });

  test("saves what is written while it waits for the save before", async ({ page }) => {
    const [first, second] = [await api<{ id: string }>("POST", "/items", { projectId, title: "Paint the door" }), await api<{ id: string }>("POST", "/items", { projectId, title: "Buy hinges" })];
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=board&item=${first.id}`);
    await page.route(`**/api/items/${first.id}`, async (route) => {
      if (route.request().method() === "PATCH") await new Promise((r) => setTimeout(r, 4000));
      await route.continue();
    });
    const title = page.getByRole("textbox", { name: "Title" });
    await title.fill("Paint the gate");
    await page.getByRole("button", { name: "Dismiss item" }).click({ position: { x: 5, y: 5 } });
    const loaded = page.waitForEvent("load");
    await news(page).getByRole("button", { name: "Reload" }).click();
    await expect(news(page).getByRole("button", { name: "Saving…" })).toBeVisible();
    await page.getByText("Buy hinges").click();
    await title.fill("Buy six hinges");
    await loaded;
    expect(await api("GET", `/items/${first.id}`)).toMatchObject({ title: "Paint the gate" });
    expect(await api("GET", `/items/${second.id}`)).toMatchObject({ title: "Buy six hinges" });
  });

  test("waits for a reference being removed too", async ({ page }) => {
    const item = await api<{ id: string }>("POST", "/items", { projectId, title: "Paint the door", refs: [{ type: "url", target: "https://example.com/paint" }] });
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=board&item=${item.id}`);
    let answered = false;
    await page.route("**/api/**", async (route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      await new Promise((r) => setTimeout(r, 1500));
      answered = true;
      await route.continue();
    });
    await page.getByRole("button", { name: /^Remove .*paint/i }).click();
    const loaded = page.waitForEvent("load");
    await news(page).getByRole("button", { name: "Reload" }).dispatchEvent("click");
    await loaded;
    expect(answered).toBe(true);
    expect(await api("GET", `/items/${item.id}`)).toMatchObject({ refs: [] });
  });

  test("does not reload when a save already on its way fails", async ({ page }) => {
    const item = await api<{ id: string }>("POST", "/items", { projectId, title: "Paint the door" });
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=board&item=${item.id}`);
    await page.route(`**/api/items/${item.id}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({ status: 400, json: { error: { code: "invalid_argument", message: "no" } } });
    });
    await page.getByRole("textbox", { name: "Title" }).fill("Paint the gate");
    await page.getByRole("button", { name: "Dismiss item" }).click({ position: { x: 5, y: 5 } });
    await news(page).getByRole("button", { name: "Reload" }).click();
    await expect(news(page).getByRole("alert")).toContainText("could not be saved");
  });

  test("does not reload over the text of an artifact being written", async ({ page }) => {
    const { id } = await api<{ id: string }>("POST", `/projects/${projectId}/artifacts`, { kind: "markdown", title: "Plan", content: "# Plan\n" });
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${id}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const text = page.locator("textarea").first();
    await text.fill("# Plan\n\nNot saved.\n");
    await news(page).getByRole("button", { name: "Reload" }).click();
    await expect(news(page).getByRole("alert")).toContainText("not saved yet");
    await expect(text).toHaveValue("# Plan\n\nNot saved.\n");
  });

  test("says so over an open artifact, which has no sidebar", async ({ page }) => {
    const { id } = await api<{ id: string }>("POST", `/projects/${projectId}/artifacts`, { kind: "markdown", title: "Plan", content: "# Plan\n" });
    await outdated(page);
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${id}`);
    await expect(news(page)).toContainText(`Slate is now ${NEXT}`);
    await news(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(news(page)).toHaveCount(0);
  });
});
