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
