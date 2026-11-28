import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { codeOf, setup } from "./helpers.js";

describe("roadmap file", () => {
  it("is off by default, then writes the board file when asked, only when it changed", () => {
    const { services, project, add } = setup();
    add("first");
    expect(services.roadmapFile.status(project.id)).toEqual({ state: "off", file: null, path: null });
    expect(services.roadmapFile.enabled()).toEqual([]);

    services.projects.update({ id: project.id, roadmapFile: "docs/ROADMAP.md" });
    const file = path.join(project.path, "docs", "ROADMAP.md");
    expect(services.projects.get(project.id).roadmapFile).toBe("docs/ROADMAP.md");
    expect(services.roadmapFile.enabled()).toEqual([project.id]);
    expect(services.roadmapFile.status(project.id).state).toBe("stale");
    expect(services.roadmapFile.sync(project.id)).toMatchObject({ state: "current", path: file });
    expect(readFileSync(file, "utf8")).toBe(services.export.project(project.id));

    const written = statSync(file).mtimeMs;
    expect(services.roadmapFile.sync(project.id).state).toBe("current");
    expect(statSync(file).mtimeMs).toBe(written);

    add("second");
    expect(services.roadmapFile.status(project.id).state).toBe("stale");
    services.roadmapFile.sync(project.id);
    expect(readFileSync(file, "utf8")).toContain("second");
  });

  it("never writes over a hand edit, and writes again when the file is deleted", () => {
    const { services, project, add } = setup();
    add("first");
    services.projects.update({ id: project.id, roadmapFile: "ROADMAP.md" });
    services.roadmapFile.sync(project.id);
    const file = path.join(project.path, "ROADMAP.md");
    writeFileSync(file, `${readFileSync(file, "utf8")}\n- [ ] A line typed by hand\n`);
    add("second");
    expect(services.roadmapFile.sync(project.id).state).toBe("edited");
    expect(readFileSync(file, "utf8")).toContain("typed by hand");
    expect(readFileSync(file, "utf8")).not.toContain("second");

    rmSync(file);
    expect(services.roadmapFile.status(project.id).state).toBe("missing");
    services.roadmapFile.sync(project.id);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("second");
  });

  it("keeps the file inside the project, and stops when set to null", () => {
    const { services, project } = setup();
    expect(codeOf(() => services.projects.update({ id: project.id, roadmapFile: "../outside.md" }))).toBe("sandbox");
    services.projects.update({ id: project.id, roadmapFile: "./plans/../ROADMAP.md" });
    expect(services.projects.get(project.id).roadmapFile).toBe("ROADMAP.md");
    services.projects.update({ id: project.id, roadmapFile: null });
    expect(services.roadmapFile.status(project.id).state).toBe("off");
  });
});
