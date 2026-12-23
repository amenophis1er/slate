import { readFileSync, readdirSync, statSync, chmodSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { mkdirs, setup } from "./helpers.js";

/** Runs once, right after slate has written its text beside the file and before it is put in place. */
const hook: { written: (() => void) | null } = { written: null };
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args);
      const run = hook.written;
      hook.written = null;
      run?.();
    },
  };
});

function kept(target = "ROADMAP.md") {
  const s = setup();
  s.add("first");
  s.services.projects.update({ id: s.project.id, roadmapFile: "ROADMAP.md" });
  const file = path.join(s.project.path, target);
  return { ...s, file, sync: () => s.services.roadmapFile.sync(s.project.id).state };
}

it("a hand edit saved while slate writes the roadmap file is kept, and nothing is left beside it", () => {
  const k = kept();
  k.sync();
  k.add("second");
  const by = readFileSync(k.file, "utf8").replace("first <!--", "by hand <!--");
  hook.written = () => writeFileSync(k.file, by);
  expect(k.sync()).toBe("edited");
  expect(readFileSync(k.file, "utf8")).toBe(by);
  expect(readdirSync(k.project.path).sort()).toEqual([".git", "ROADMAP.md"]);
});

it("the roadmap file keeps its mode, and stays a link when it is one", () => {
  const k = kept("docs/plan.md");
  mkdirs(k.project.path, "docs");
  writeFileSync(k.file, k.services.export.project(k.project.id));
  chmodSync(k.file, 0o666); // more than the umask lets a new file have
  symlinkSync("docs/plan.md", path.join(k.project.path, "ROADMAP.md"));
  expect(k.sync()).toBe("current");
  k.add("second");
  expect(k.sync()).toBe("current");
  expect(readFileSync(k.file, "utf8")).toContain("second");
  expect(statSync(k.file).mode & 0o777).toBe(0o666);
});
