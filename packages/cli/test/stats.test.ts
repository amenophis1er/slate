import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { UsageError, parseCommand } from "../src/args.js";
import { addItem, doneItem, moveItem, wsAdd, wsScan } from "../src/client.js";
import { showStats } from "../src/stats.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

async function setup() {
  const port = await freePort();
  const server = await start({ home: tempDir(), port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  cleanups.push(() => server.close());
  const root = tempDir();
  for (const repo of ["app", "lib"]) {
    mkdirSync(path.join(root, repo));
    execFileSync("git", ["init", "-q"], { cwd: path.join(root, repo) });
  }
  await wsAdd(port, "mine", root);
  await wsScan(port, "mine", true);
  const add = async (cwd: string, title: string, blockedBy: string[] = []) => /^added (\S+) /.exec((await addItem(port, cwd, { title, blockedBy }))[0]!)![1]!;
  return { port, root, app: path.join(root, "app"), lib: path.join(root, "lib"), add };
}

describe("slate stats", () => {
  it("says the counts, the items behind them and the times that are known", async () => {
    const { port, app, add } = await setup();
    const a = await add(app, "Design it");
    const b = await add(app, "Build it", [a]);
    const c = await add(app, "Check it");
    const d = await add(app, "Shipped");
    await moveItem(port, app, c, "to_test");
    await moveItem(port, app, d, "in_motion");
    await doneItem(port, app, d);
    const out = (await showStats(port, app, {})).join("\n");
    expect(out).toMatch(/^app \([A-Z]+\): 3 open, 1 done\n  ready to check: 1\n/);
    expect(out).toContain(`${c}     Check it  [To test]`.replace(/ {5}/, " ".repeat(10 - c.length)));
    expect(out).toMatch(new RegExp(`blocked: 1\\n +${b} +Build it`));
    expect(out).toMatch(new RegExp(`the most wait for:\\n +${a} +Design it  \\[Backlog, 1 waits for it\\]`));
    expect(out).toMatch(/made to done +(under a minute) at the median, 9 in 10 within under a minute \(1 item\)\n  started to done  under a minute/);
    expect(out).toMatch(/\d{4}-\d\d-\d\d +4 +1 +3  so far/);
    expect(out).toMatch(/  Planned    not known yet/);
    expect(JSON.parse((await showStats(port, app, { json: true }))[0]!)).toMatchObject({ done: 1, staleDays: 14, weeks: [{ open: 3 }] });
  });

  it("counts one project named, a workspace's or all; an empty one has no figures", async () => {
    const { port, root, app, lib, add } = await setup();
    await add(app, "One");
    expect(await showStats(port, app, { project: "lib" })).toEqual([expect.stringMatching(/^lib \(\w+\): 0 open, 0 done$/)]);
    await add(lib, "Two");
    const all = (await showStats(port, root, { allProjects: true })).join("\n");
    expect(all).toMatch(/^every project: 2 open, 0 done/);
    expect(all).toMatch(/projects: .*\n  \w+ +app +1 +0 +0 +0 +0\n  \w+ +lib +1 +0 +0 +0 +0$/);
    expect((await showStats(port, root, { workspace: "MINE" }))[0]).toBe("the projects of mine: 2 open, 0 done");
    await expect(showStats(port, tempDir(), {})).rejects.toThrow(/--project <key>, or see all with --all-projects/);
    expect(() => parseCommand(["stats", "--project", "app", "--all-projects"])).toThrow(UsageError);
    expect(parseCommand(["stats", "--workspace", "mine", "--json"])).toEqual({ name: "stats", workspace: "mine", json: true });
  });
});
