import { describe, expect, it } from "vitest";
import { mkdirs, setup } from "./helpers.js";

describe("export", () => {
  it("renders a project board as markdown", () => {
    const { add, services, project } = setup();
    const a = add("Design schema", { details: "Seven tables.", milestone: "v1", priority: 3, tags: ["db"], refs: [{ type: "file", target: "docs/SPEC.md", label: "spec" }] });
    add("Build API", { status: "in_motion", blockedBy: [a.id] });
    add("Old thing", { status: "done" });
    const md = services.export.project(project.id);
    expect(md).toMatch(/^# app\n/);
    expect(md).toContain("Milestones: v1");
    expect(md).toContain("## Backlog (1)");
    expect(md).toContain("### Design schema");
    expect(md).toContain("milestone v1 · priority high · #db");
    expect(md).toContain("Seven tables.");
    expect(md).toContain("- file: `docs/SPEC.md` (spec)");
    expect(md).toContain("## In motion (1)");
    expect(md).toContain(`Blocked by: Design schema (\`${a.id}\`)`);
    expect(md).toContain("**blocked**");
    expect(md).toContain("## Done (1)");
    expect(md).toContain("### Old thing");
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
