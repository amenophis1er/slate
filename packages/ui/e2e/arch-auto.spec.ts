/**
 * "Keep the architecture views in the repository" against the built server (`pnpm -r build` first): the settings toggle turns it on, the
 * daemon runs the bundled `slate arch generate` on a small git repository, the settings say at which commit, and the
 * Architecture tab notes component descriptions older than the facts. SLATE_E2E_SHOTS=<dir> also saves screenshots there.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const SHOTS = process.env.SLATE_E2E_SHOTS;
let server: ChildProcess;
let home: string;
let base: string;
let repo: string;
let projectId: string;
let head: string;

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.invalid", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.invalid" };
const git = (...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: ENV, encoding: "utf8" }).trim();

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

async function api<T = Record<string, unknown>>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

test.beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "slate-e2e-arch-auto-"));
  repo = path.join(home, "ws", "small");
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "package.json"), '{ "name": "small", "type": "module" }\n');
  writeFileSync(path.join(repo, "src/index.ts"), 'import { store } from "./store.js";\nstore();\n');
  writeFileSync(path.join(repo, "src/store.ts"), 'import { DatabaseSync } from "node:sqlite";\nexport const store = () => new DatabaseSync(":memory:");\n');
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  head = git("rev-parse", "HEAD");
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  projectId = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "small", path: repo })).id;
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("the settings toggle generates the views and says at which commit", async ({ page }) => {
  await page.goto(`${base}/?project=${projectId}&view=settings`);
  const toggle = page.getByRole("checkbox", { name: "Keep the architecture views in the repository" });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("leaves the component descriptions to /slate:arch")).toBeVisible();
  await toggle.click(); // controlled: checked once the PATCH comes back
  await expect(toggle).toBeChecked();
  // The daemon runs the bundled generator in a child process; the record arrives over SSE.
  await expect(page.getByText(`Generated at ${head.slice(0, 7)}`)).toBeVisible({ timeout: 20_000 });
  expect(existsSync(path.join(repo, "docs/architecture/facts.json"))).toBe(true);
  expect(readFileSync(path.join(repo, "docs/architecture/system.md"), "utf8")).toContain("```mermaid");
  expect(git("status", "--porcelain")).toContain("docs/");
  expect(git("rev-parse", "HEAD")).toBe(head); // nothing committed
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.locator("xpath=../..").screenshot({ path: path.join(SHOTS, "arch-auto-settings.png") });
  }

  // A new commit: generated again for it.
  writeFileSync(path.join(repo, "src/extra.ts"), "export const extra = 1;\n");
  git("add", "src/extra.ts");
  git("commit", "-q", "-m", "second");
  const second = git("rev-parse", "HEAD");
  await expect(page.getByText(`Generated at ${second.slice(0, 7)}`)).toBeVisible({ timeout: 30_000 });
  expect(readFileSync(path.join(repo, "docs/architecture/facts.json"), "utf8")).toContain("src/extra.ts");
});

test("the Architecture tab notes component descriptions behind the code", async ({ page }) => {
  const dir = path.join(repo, "docs/architecture");
  await expect.poll(() => existsSync(path.join(dir, "facts.json")), { timeout: 20_000 }).toBe(true);
  const facts = JSON.parse(readFileSync(path.join(dir, "facts.json"), "utf8")) as { sources: { hash: string } };
  writeFileSync(path.join(dir, "components.json"), `${JSON.stringify({ schema: 1, facts: facts.sources.hash, components: [], edges: [] })}\n`);
  await page.goto(`${base}/?project=${projectId}&view=architecture`);
  await expect(page.getByRole("heading", { name: "System view" })).toBeVisible();
  const note = page.getByText("The component descriptions are behind the code");
  await expect(note).toHaveCount(0);

  writeFileSync(path.join(dir, "components.json"), `${JSON.stringify({ schema: 1, facts: "an-older-hash", components: [], edges: [] })}\n`);
  await expect(note).toBeVisible();
  await expect(note).toContainText("/slate:arch refreshes them");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "arch-auto-tab-note.png"), fullPage: true });
});

test("a TypeScript project without views gets them in slate's cache on the first open of the tab", async ({ page }) => {
  const other = path.join(home, "ws", "cached");
  mkdirSync(path.join(other, "src"), { recursive: true });
  writeFileSync(path.join(other, "package.json"), '{ "name": "cached", "type": "module" }\n');
  writeFileSync(path.join(other, "src/index.ts"), "export const one = 1;\n");
  execFileSync("git", ["-c", "init.defaultBranch=main", "init", "-q"], { cwd: other, env: ENV });
  execFileSync("git", ["add", "."], { cwd: other, env: ENV });
  execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "first"], { cwd: other, env: ENV });
  const ws = (await api<{ id: string }[]>("GET", "/workspaces"))[0]!;
  const id = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "cached", path: other })).id;

  await page.goto(`${base}/?project=${id}`);
  await page.getByRole("tablist", { name: "View" }).getByRole("tab", { name: "Architecture" }).click();
  // The first open asks for them; the daemon's run lands over SSE.
  await expect(page.getByRole("heading", { name: "System view" })).toBeVisible({ timeout: 30_000 });
  expect(existsSync(path.join(home, "data", "arch", id, "facts.json"))).toBe(true);
  expect(existsSync(path.join(other, "docs"))).toBe(false);
  expect(execFileSync("git", ["status", "--porcelain"], { cwd: other, env: ENV, encoding: "utf8" })).toBe("");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "arch-cached.png"), fullPage: true });
});
