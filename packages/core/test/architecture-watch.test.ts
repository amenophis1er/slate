import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARCHITECTURE_DIR } from "../src/index.js";
import { setup } from "./helpers.js";

/** When deaf, a watch reports nothing, as one on macOS that has only just started. */
const fake = vi.hoisted(() => ({ deaf: false, watched: [] as string[] }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const watch = (dir: string, options: object, listener: () => void) => {
    fake.watched.push(dir);
    return fake.deaf ? { on() {}, close() {} } : fs.watch(dir, options, listener);
  };
  return { ...fs, watch };
});

function watched() {
  const s = setup();
  const dir = path.join(s.project.path, ARCHITECTURE_DIR);
  const write = (text: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "system.md"), text);
  };
  const changes = () => s.events.filter((e) => e.type === "architecture.changed").length;
  return { ...s, dir, write, changes };
}

describe("the watch on a project's views", () => {
  beforeEach(() => {
    fake.deaf = false;
    fake.watched = [];
  });
  afterEach(() => vi.restoreAllMocks());

  it("finds what was written before the watch reports anything, and says it once", async () => {
    fake.deaf = true;
    const { services, project, write, changes, dir } = watched();
    expect(services.architecture.list(project.id)).toEqual([]);
    write("# System\n");
    await vi.waitFor(() => expect(changes()).toBe(1), { timeout: 3000 });
    write("# System, again\n");
    await vi.waitFor(() => expect(changes()).toBe(2), { timeout: 3000 });
    rmSync(dir, { recursive: true });
    await vi.waitFor(() => expect(changes()).toBe(3), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 2500));
    expect(changes()).toBe(3);
    services.architecture.close();
  });

  it("watches the directory again when another takes its place", async () => {
    const { services, project, write, changes, dir } = watched();
    write("# Old\n");
    services.architecture.list(project.id);
    renameSync(dir, `${dir}-old`);
    write("# New\n");
    await vi.waitFor(() => expect(changes()).toBe(1), { timeout: 3000 });
    expect(fake.watched.filter((d) => d === dir)).toHaveLength(2);
    services.architecture.close();
  });
});
