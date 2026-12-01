import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store, createServices } from "../src/index.js";
import { codeOf, mkdirs, setup, tempDir } from "./helpers.js";

describe("the personal space", () => {
  it("is made when first asked for, once, as a project keyed ME in slate's own folder", () => {
    const root = path.join(tempDir(), "personal");
    const { services, events } = setup({ personalRoot: root });
    expect(services.personal.find()).toBeNull();
    expect(existsSync(root)).toBe(false);

    const space = services.personal.ensure();
    expect(space).toMatchObject({ key: "ME", name: "Personal", personal: true, path: root });
    expect(existsSync(root)).toBe(true);
    expect(services.workspaces.get(space.workspaceId)).toMatchObject({ personal: true, rootPath: root });
    expect(events.map((e) => e.type)).toEqual(["workspace.created", "project.created"]);
    expect(services.personal.ensure().id).toBe(space.id);
    expect(services.personal.find()!.id).toBe(space.id);

    // Artifacts work there as anywhere: ME-A1, by key.
    const note = services.artifacts.create({ projectId: space.id, title: "Reading list", content: "- One" });
    expect(note.key).toBe("ME-A1");
    expect(services.artifacts.get("me-a1").id).toBe(note.id);
    expect(services.projects.get("ME").id).toBe(space.id);
  });

  it("takes another key when ME is taken, and another name beside a workspace called Personal", () => {
    const { services, root } = setup({ personalRoot: path.join(tempDir(), "p") });
    const elsewhere = mkdirs(tempDir(), "Personal");
    services.workspaces.create({ name: "Personal", rootPath: elsewhere });
    services.projects.update({ id: services.projects.list()[0]!.id, key: "ME" });
    const space = services.personal.ensure();
    expect(space.key).not.toBe("ME");
    expect(services.workspaces.get(space.workspaceId).name).toBe("Personal space");
    expect(root).toBeTruthy();
  });

  it("stays out of the user's workspaces: one may contain its folder, and nothing registered lands in it", () => {
    const home = tempDir();
    const store = Store.open({ memory: true });
    const services = createServices(store, { personalRoot: path.join(home, ".slate", "personal") });
    services.personal.ensure();
    // A workspace at the user's home holds slate's folder; that is fine.
    const ws = services.workspaces.create({ name: "home", rootPath: home });
    // A project the user registers there belongs to their workspace, not the personal space.
    const repo = mkdirs(home, "code", "app");
    expect(services.projects.create({ name: "app", path: repo }).workspaceId).toBe(ws.id);
    expect(codeOf(() => services.projects.get("ZZZ"))).toBe("not_found");
    store.close();
  });

  it("is next to slate.db by default", () => {
    const home = tempDir();
    const store = Store.open({ home });
    const services = createServices(store);
    expect(services.personal.ensure().path).toBe(path.join(home, "personal"));
    store.close();
  });
});
