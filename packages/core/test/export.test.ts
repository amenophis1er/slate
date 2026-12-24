import { describe, expect, it } from "vitest";
import { mkdirs, setup } from "./helpers.js";

describe("export", () => {
  it("renders a project as a board file", () => {
    const { add, services, project } = setup();
    const a = add("Design schema", { details: "Seven tables.", milestone: "v1", priority: 3, tags: ["db"], refs: [{ type: "file", target: "docs/SPEC.md", label: "spec" }] });
    const b = add("Build API", { status: "in_motion", blockedBy: [a.id] });
    const c = add("Old thing", { status: "done" });
    const md = services.export.project(project.id);
    expect(md).toMatch(/^---\nslate: 1\nproject: app\ncolumns:\n/);
    expect(md).toContain("milestones: [v1]\n---\n\n# app\n");
    expect(md).toContain(`## Backlog\n\n- [ ] \`${a.id}\` Design schema <!-- slate id:${a.id} rev:1 -->\n  - \`v1\` · high · #db\n  - file \`docs/SPEC.md\` — spec\n  <details><summary>Details</summary>\n\n  Seven tables.\n\n  </details>\n`);
    expect(md).toContain(`## In motion\n\n- [ ] \`${b.id}\` Build API <!-- slate id:${b.id} rev:1 -->\n  - blocked by \`${a.id}\`\n`);
    expect(md).toMatch(new RegExp(`## Done\\n\\n- \\[x\\] \`${c.id}\` Old thing <!-- slate id:${c.id} rev:1 -->\\n  - done \\d{4}-\\d{2}-\\d{2}\\n$`));
    expect(md).not.toContain(project.path);
  });

  it("an import that moves an item to done says which points are left, and one with all ticked says nothing", () => {
    const { add, services, project } = setup();
    const ship = add("Ship", { details: "- [x] Tests\n- [ ] Docs\n- [ ] Shown" });
    const one = add("Tell", { details: "- [ ] Mail" });
    const all = add("Pack", { details: "- [x] Box" });
    const ticked = services.export.project(project.id).replaceAll(/^- \[ \] (`.*(?:Ship|Tell|Pack) )/gm, "- [x] $1");
    const result = services.import.project(project.id, ticked);
    expect(result.moved.map((m) => m.to)).toEqual(["done", "done", "done"]);
    expect(result.warnings).toEqual(["'Ship' is done, but 2 of its 3 checklist points are not ticked", "'Tell' is done, but its only checklist point is not ticked"]);
    expect(services.items.get(ship.id).checklist).toEqual({ done: 1, total: 3 });
    expect([one, all].map((i) => services.items.get(i.id).status)).toEqual(["done", "done"]);
  });

  it("reads a board of long checklists again without parsing them again", () => {
    const { add, services, project } = setup();
    const details = (n: number) => `Card ${n}\n\n${Array.from({ length: 60 }, (_, i) => `- [${i % 2 ? "x" : " "}] Point ${i} with \`code\` and **words**`).join("\n")}`;
    const items = Array.from({ length: 60 }, (_, n) => add(`Card ${n}`, { details: details(n) }));
    services.items.board({ projectId: project.id });
    const from = performance.now();
    for (let i = 0; i < 20; i++) services.items.board({ projectId: project.id });
    // Parsed each time, this takes several seconds.
    expect(performance.now() - from).toBeLessThan(1000);
    // A tick is seen at once, and what a reader does to its answer stays with it.
    const first = services.items.get(items[0]!.id);
    first.checklist!.done = 0;
    expect(services.items.get(items[0]!.id).checklist).toEqual({ done: 30, total: 60 });
    services.items.tick({ id: items[0]!.id, text: "Point 0 with code and words" });
    expect(services.items.get(items[0]!.id).checklist).toEqual({ done: 31, total: 60 });
  });

  it("renders a workspace with nested project sections, and a single item", () => {
    const { add, services, workspace, root } = setup();
    const x = add("x");
    const lib = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    services.items.create({ projectId: lib.id, title: "y" });
    const md = services.export.workspace(workspace.id);
    expect(md).toMatch(/^# personal\n/);
    expect(md).toContain("## app");
    expect(md).toContain("## lib");
    expect(md).toContain("### Backlog (1)");
    expect(md).toContain("#### y");
    expect(services.export.item(x.id)).toMatch(/^# x\n\n`.{10}` · backlog\n$/);
  });
});
