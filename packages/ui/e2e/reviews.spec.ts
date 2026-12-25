/**
 * The reviews of an item's work against the built server (`pnpm -r build` first): they arrive live, their findings are
 * settled in place, and a new commit puts them out of date. SLATE_E2E_SHOTS=<dir> also saves screenshots there.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const SHOTS = process.env.SLATE_E2E_SHOTS;
let server: ChildProcess;
let home: string;
let base: string;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

interface Made {
  id: string;
  key: string;
}

async function api<T = Made>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of [["wide", { width: 1440, height: 900 }], ["narrow", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(viewport);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${size}-${scheme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
}

let storefront: Made;
const repo = () => path.join(home, "ws", "storefront");
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", ...args], { cwd: repo(), encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).trim();
const commit = (message: string) => (git("commit", "-q", "--allow-empty", "-m", message), git("rev-parse", "HEAD"));
const review = (item: Made, reviewer: string, body: Record<string, unknown> = {}) => api("POST", "/reviews", { itemId: item.id, cwd: repo(), reviewer, ...body });
const add = (project: Made, title: string, more: Record<string, unknown> = {}) => api("POST", "/items", { projectId: project.id, title, ...more });

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-reviews-")));
  mkdirSync(repo(), { recursive: true });
  git("init", "-q", "-b", "main");
  commit("First");
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data"), SLATE_NO_UPDATE_CHECK: "1" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then(async (r) => ((await r.json()) as { pid: number }).pid === server.pid, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const { id: workspaceId } = await api("POST", "/workspaces", { name: "studio", rootPath: path.join(home, "ws") });
  storefront = await api("POST", "/projects", { workspaceId, name: "storefront", path: path.join(home, "ws", "storefront") });
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("reviews arrive live, their findings are settled in place, and a new commit puts them out of date", async ({ page }) => {
  const item = await add(storefront, "Import the old catalogue");
  git("switch", "-q", "-c", `slate/${item.key}-import`);
  const sha = commit("The importer").slice(0, 7);
  await page.goto(`${base}/${storefront.key}/board?item=${item.key}`);
  await expect(page.getByRole("region", { name: "Thread" })).toBeVisible();
  const reviews = page.getByRole("region", { name: "Reviews" });
  await expect(reviews).toHaveCount(0);

  const codex = await review(item, "Codex");
  await expect(reviews).toContainText("Codex (terminal or script) is reviewing");
  const fable = await review(item, "Fable", {
    verdict: "changes",
    summary: "Close: the parser holds, the writer does not.",
    findings: [
      { severity: "high", file: "src/import/write.ts", line: 48, text: "A row with an empty price is **skipped without a word**. A shop that imports 300 products gets 297 and no list of what is missing." },
      { severity: "medium", file: "src/import/parse.ts", line: 112, text: "Prices with a comma (`12,50`) are read as 1250." },
      { severity: "low", text: "The progress bar stops at 99%." },
    ],
  });
  await api("POST", `/reviews/${codex.id}/file`, { verdict: "changes", findings: [{ severity: "high", file: "src/import/write.ts", line: 50, text: "Rows without a price are dropped." }] });
  await review(item, "Security", { verdict: "clear", summary: "Nothing it reads is run." });
  await expect(reviews).toContainText(`The latest commit, ${sha} of slate/${item.key}-import, is reviewed: 1 says clear, 2 ask for changes. 4 findings are open.`);
  await expect(page.locator(".st-board-item", { hasText: "Import the old catalogue" }).getByRole("img", { name: "4 open findings" })).toBeVisible();
  await reviews.evaluate((e) => e.scrollIntoView());
  await shots(page, "reviews");

  const finding = (review: Made, n: number) => page.locator(`[data-finding="${review.key}.${n}"]`);
  await finding(fable, 1).getByRole("button", { name: "Fixed" }).click();
  await expect(finding(fable, 1)).toContainText("Fixed by you");
  await expect(finding(fable, 1)).toBeFocused();
  // Escape backs out of a form to its button, and the card stays open.
  await finding(fable, 3).getByRole("button", { name: "Decline…" }).click();
  await page.keyboard.press("Escape");
  await expect(finding(fable, 3).getByRole("button", { name: "Decline…" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("It is redrawn in SF-9.");
  await finding(fable, 3).getByRole("button", { name: "Decline", exact: true }).click();
  await expect(finding(fable, 3)).toContainText("It is redrawn in SF-9.");
  await finding(codex, 1).getByRole("button", { name: "Duplicate of…" }).click();
  await page.keyboard.press("Escape");
  await expect(finding(codex, 1).getByRole("button", { name: "Duplicate of…" })).toBeFocused();
  await page.keyboard.press("Enter");
  await finding(codex, 1).getByRole("combobox").selectOption(`${fable.key}.1`);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await finding(codex, 1).evaluate((e) => [e, ...e.querySelectorAll("*")].every((x) => x.getBoundingClientRect().right <= innerWidth))).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await finding(codex, 1).getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(finding(codex, 1)).toContainText(`Duplicate of ${fable.key}.1`);
  await expect(finding(codex, 1)).toBeFocused();
  // Refused, the choice stays and has the focus, and Escape backs out of it alone.
  await finding(fable, 1).getByRole("button", { name: "Reopen" }).click();
  await finding(fable, 1).getByRole("button", { name: "Duplicate of…" }).click();
  await finding(fable, 1).getByRole("combobox").selectOption(`${fable.key}.2`);
  await finding(fable, 1).getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(reviews.getByRole("alert")).toContainText("other findings repeat");
  await expect(finding(fable, 1).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(finding(fable, 1).getByRole("button", { name: "Duplicate of…" })).toBeFocused();
  await finding(fable, 1).getByRole("button", { name: "Fixed" }).click();
  // A reason being written stays when the finding is settled elsewhere.
  await finding(fable, 2).getByRole("button", { name: "Decline…" }).click();
  await page.keyboard.type("Not");
  await api("POST", "/findings/settle", { findings: [{ finding: `${fable.key}.2`, state: "fixed", commit: sha }] });
  await expect(finding(fable, 2)).toContainText(`Fixed in ${sha}`);
  await expect(finding(fable, 2).getByRole("textbox")).toHaveValue("Not");
  await finding(fable, 2).getByRole("button", { name: "Cancel" }).click();
  await expect(finding(fable, 2)).toBeFocused();
  await shots(page, "settled");
  await finding(fable, 2).getByRole("button", { name: "Reopen" }).click();
  await expect(finding(fable, 2)).toHaveAttribute("data-state", "open");
  await finding(fable, 2).getByRole("button", { name: "Fixed" }).click();

  const next = commit("Keep rows without a price").slice(0, 7);
  await page.reload();
  await expect(reviews).toContainText(`The latest commit, ${next} of slate/${item.key}-import, has no review yet.`);
  await expect(page.locator(`[data-review="${fable.key}"]`)).toContainText("out of date");
  await review(item, "Codex", { verdict: "clear" });
  await expect(reviews).toContainText("is reviewed: 1 says clear.");
  await reviews.evaluate((e) => e.scrollIntoView());
  await shots(page, "next-round");

  await page.getByRole("button", { name: `Delete ${codex.key}` }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: `Delete ${codex.key}` }).click();
  await page.getByRole("group", { name: `Delete ${codex.key}` }).getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(`[data-review="${codex.key}"]`)).toHaveCount(0);
  for (let left = 3; left > 0; left--) {
    await reviews.getByRole("button", { name: /^Delete/ }).first().click();
    await reviews.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.locator("[data-review]")).toHaveCount(left - 1);
    await expect(reviews.getByRole("heading")).toBeFocused();
  }
  await expect(reviews).toContainText("None left.");
});
