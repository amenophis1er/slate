import { describe, expect, it } from "vitest";
import { type Names, type UrlState, fromAddress, toAddress } from "../src/address";

const projects: Record<string, string> = { SLT: "p1", KL: "p2" };
const items: Record<string, string> = { "SLT-42": "i42" };
const flip = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k]));
const names: Names = {
  projectId: (key) => projects[key] ?? null,
  projectKey: (id) => flip(projects)[id] ?? null,
  itemId: (key) => items[key] ?? null,
  itemKey: (id) => flip(items)[id] ?? null,
};
const none: Names = { projectId: () => null, projectKey: () => null, itemId: () => null, itemKey: () => null };
const blank: UrlState = { view: "overview", project: null, item: null, arch: null, milestone: null, component: null, artifact: null, issue: null, frame: null, pending: null, tab: null };
const read = (address: string, known = names) => {
  const [path, search = ""] = address.split("?");
  return fromAddress(path!, search, known);
};

describe("a page's address", () => {
  it("names the project and an open item by their keys, and round-trips", () => {
    const pages: [string, Partial<UrlState>][] = [
      ["/", {}],
      ["/SLT", { project: "p1" }],
      ["/SLT/board", { project: "p1", view: "board" }],
      ["/SLT/board?item=SLT-42", { project: "p1", view: "board", item: "i42" }],
      ["/SLT/architecture/system", { project: "p1", view: "architecture", arch: "system" }],
      ["/SLT/architecture/_touched?milestone=M1&component=package%3Acore", { project: "p1", view: "architecture", arch: "_touched", milestone: "M1", component: "package:core" }],
      ["/SLT/artifacts", { project: "p1", view: "artifacts" }],
      ["/SLT/artifacts/SLT-A1", { project: "p1", view: "artifacts", artifact: "SLT-A1" }],
      ["/SLT/artifacts/SLT-A1/roasters-seal", { project: "p1", view: "artifacts", artifact: "SLT-A1", frame: "roasters-seal" }],
      ["/SLT/messages", { project: "p1", view: "messages" }],
      ["/SLT/issues", { project: "p1", view: "issues" }],
      ["/SLT/issues/SLT-I3", { project: "p1", view: "issues", issue: "SLT-I3" }],
      ["/KL/settings", { project: "p2", view: "settings" }],
      ["/SLT/statistics", { project: "p1", view: "statistics" }],
      ["/statistics", { view: "statistics" }],
      ["/workspace", { view: "workspace" }],
      ["/settings", { view: "settings" }],
    ];
    for (const [address, state] of pages) {
      expect(read(address), address).toEqual({ ...blank, ...state });
      expect(toAddress({ ...blank, ...state }, names), address).toBe(address);
    }
    // Any case of a key is read; the address written has it upper case.
    expect(read("/slt/board?item=slt-42")).toEqual({ ...blank, project: "p1", view: "board", item: "i42" });
    // The Notes view is gone: an old link to it opens the project.
    expect(read("/SLT/notes/work-autonomously")).toEqual({ ...blank, project: "p1" });
    // A detail belongs to its view only.
    expect(toAddress({ ...blank, project: "p1", view: "board", artifact: "SLT-A1" }, names)).toBe("/SLT/board");
  });

  it("still reads the older form, and writes it for a project whose key is not known", () => {
    expect(read("/?project=p1&view=artifacts&artifact=SLT-A1&item=i42")).toEqual({ ...blank, project: "p1", view: "artifacts", artifact: "SLT-A1", item: "i42" });
    expect(read("/?project=p1&view=issues&issue=SLT-I3")).toEqual({ ...blank, project: "p1", view: "issues", issue: "SLT-I3" });
    expect(toAddress({ ...blank, project: "p9", view: "issues", issue: "i9" }, names)).toBe("/?project=p9&view=issues&issue=i9");
    expect(read("/?view=workspace")).toEqual({ ...blank, view: "workspace" });
  });

  it("waits on a project key it does not know, and keeps an item's key until its id is", () => {
    const cold = read("/SLT/artifacts/SLT-A1?item=SLT-42", none);
    expect(cold).toEqual({ ...blank, view: "artifacts", artifact: "SLT-A1", pending: "SLT", item: "SLT-42" });
    // Written back, a page still waiting keeps its address.
    expect(toAddress(cold, none)).toBe("/SLT/artifacts/SLT-A1?item=SLT-42");
    // A word that is no key and no view is not a project.
    expect(read("/assets/x.js", none)).toEqual(blank);
    expect(read("/workspace", none).pending).toBeNull();
  });
});

describe("settings tabs", () => {
  const names: Names = { projectKey: (id) => (id === "p1" ? "SLT" : null), projectId: (k) => (k === "SLT" ? "p1" : null), itemKey: () => null, itemId: () => null };
  it("puts the tab in the path, with or without a project", () => {
    expect(toAddress({ ...blank, view: "settings", tab: "agents" }, names)).toBe("/settings/agents");
    expect(toAddress({ ...blank, view: "settings", project: "p1", tab: "about" }, names)).toBe("/SLT/settings/about");
    expect(toAddress({ ...blank, view: "settings" }, names)).toBe("/settings");
    expect(fromAddress("/settings/shortcuts", "", names)).toMatchObject({ view: "settings", tab: "shortcuts" });
    expect(fromAddress("/SLT/settings/agents", "", names)).toMatchObject({ view: "settings", project: "p1", tab: "agents" });
    expect(fromAddress("/SLT/board", "", names).tab).toBeNull();
  });
});
