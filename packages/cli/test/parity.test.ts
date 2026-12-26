import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store, createServices } from "@slate/core";
import { catalog } from "@slate/mcp";
import { createApp } from "@slate/server";
import { describe, expect, it } from "vitest";
import type { Command } from "../src/args.js";
import { cleanups, tempDir } from "./helpers.js";

/** What is typed for each command, by the name the parser gives it: one added to the parser and not here does not compile. */
const COMMANDS: Record<Command["name"], string> = {
  start: "slate start",
  stop: "slate stop",
  restart: "slate restart",
  status: "slate status",
  service: "slate service",
  upgrade: "slate upgrade",
  doctor: "slate doctor",
  mcp: "slate mcp",
  connect: "slate connect",
  version: "slate version",
  help: "slate help",
  hooks: "slate hooks",
  arch: "slate arch",
  "ws-ls": "slate ws ls",
  "ws-add": "slate ws add",
  "ws-rename": "slate ws rename",
  "ws-path": "slate ws path",
  "ws-scan": "slate ws scan",
  "ws-export": "slate ws export",
  "ws-rm": "slate ws rm",
  "project-ls": "slate project ls",
  "project-show": "slate project show",
  "project-add": "slate project add",
  "project-set": "slate project set",
  "project-path": "slate project path",
  "project-pin": "slate project pin",
  "project-unpin": "slate project unpin",
  "project-pins": "slate project pins",
  "project-archive": "slate project archive",
  "project-rm": "slate project rm",
  columns: "slate columns",
  "columns-set": "slate columns set",
  "columns-reset": "slate columns reset",
  overview: "slate overview",
  stats: "slate stats",
  ls: "slate ls",
  show: "slate show",
  search: "slate search",
  next: "slate next",
  current: "slate current",
  add: "slate add",
  "add-many": "slate add --from",
  edit: "slate edit",
  tick: "slate tick",
  mv: "slate mv",
  done: "slate done",
  rm: "slate rm",
  claim: "slate claim",
  release: "slate release",
  "start-item": "slate start <item>",
  link: "slate link",
  "ref-add": "slate ref add",
  "ref-rm": "slate ref rm",
  "ref-show": "slate ref show",
  moves: "slate moves",
  touched: "slate touched",
  "scan-todos": "slate scan todos",
  export: "slate export",
  import: "slate import",
  shipped: "slate shipped",
  thread: "slate thread",
  "thread-post": "slate thread note",
  "thread-resolve": "slate thread resolve",
  "thread-rm": "slate thread rm",
  questions: "slate questions",
  wait: "slate wait",
  "wait-allow": "slate wait allow",
  review: "slate review",
  "review-show": "slate review show",
  "review-start": "slate review start",
  "review-file": "slate review file",
  "review-settle": "slate review fixed",
  "review-rm": "slate review rm",
  issue: "slate issue",
  "issues-ls": "slate issues",
  "issues-show": "slate issues show",
  "issues-decide": "slate issues accept",
  "issues-decide-many": "slate issues dismiss",
  "artifact-ls": "slate artifact ls",
  "artifact-show": "slate artifact show",
  "artifact-export": "slate artifact export",
  "artifact-create": "slate artifact create",
  "artifact-update": "slate artifact update",
  "artifact-guide": "slate artifact guide",
  "artifact-revisions": "slate artifact revisions",
  "artifact-restore": "slate artifact restore",
  "artifact-mv": "slate artifact mv",
  "artifact-rm": "slate artifact rm",
  "artifact-focus": "slate artifact focus",
  "site-push": "slate site push",
};

const file = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../docs/PARITY.md"), "utf8");
/** The rows of its tables, as cells, without their heads. */
const rows = file
  .split("\n")
  .filter((l) => l.startsWith("| ") && !l.startsWith("| To |"))
  .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
const names = (column: number) => [...new Set(rows.flatMap((r) => [...r[column]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)))].sort();

describe("docs/PARITY.md", () => {
  it("has five cells in each row, and a reason beside each gap", () => {
    expect(rows.length).toBeGreaterThan(50);
    for (const row of rows) {
      expect(row, row[0]).toHaveLength(5);
      const [what, ...surfaces] = row.slice(0, 4);
      for (const cell of surfaces) expect(cell, `${what}: a name in backticks, or —`).toMatch(/^(—|`[^`]+`( `[^`]+`)*)$/);
      if (surfaces.includes("—")) expect(row[4], `${what}: a gap needs its reason`).not.toBe("");
      else expect(row[4], `${what}: nothing is left out`).toBe("");
    }
  });

  it("names every MCP tool, and none that is not there", () => {
    expect(names(1)).toEqual(catalog().tools.map((t) => t.name).sort());
  });

  it("names every command, and none that is not there", () => {
    expect(names(2)).toEqual(Object.values(COMMANDS).sort());
  });

  it("names every route, and none that is not there", () => {
    const store = Store.open({ home: tempDir() });
    cleanups.push(() => store.close());
    const app = createApp({ services: createServices(store), port: 1, version: "test" });
    const served = app.routes
      // Not a route of its own: what every request passes, what answers an unknown one, and the page's files.
      .filter((r) => r.method !== "ALL" && r.path !== "/*")
      // Both at the root too, where they were first.
      .map((r) => `${r.method} ${r.path.replace(/^\/api(?=\/)/, "")}`);
    expect(names(3)).toEqual([...new Set(served)].sort());
  });
});
