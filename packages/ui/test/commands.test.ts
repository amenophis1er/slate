import { describe, expect, it } from "vitest";
import { filterCommands, matches, step } from "../src/commands";

const cmd = (label: string, detail?: string) => ({ label, ...(detail ? { detail } : {}) });

describe("command palette matching", () => {
  it("matches every word in any order across label and detail", () => {
    expect(matches(cmd("Switch to project", "homelab"), "proj home")).toBe(true);
    expect(matches(cmd("Switch to project", "homelab"), "HOMELAB switch")).toBe(true);
    expect(matches(cmd("Switch to project", "homelab"), "roadboard")).toBe(false);
  });

  it("returns everything for an empty query and puts prefix matches first", () => {
    const list = [cmd("Switch to Board view"), cmd("New item"), cmd("Open settings"), cmd("Toggle theme")];
    expect(filterCommands(list, "  ")).toEqual(list);
    expect(filterCommands(list, "o").map((c) => c.label)).toEqual(["Open settings", "Switch to Board view", "Toggle theme"]);
  });

  it("wraps keyboard steps at both ends", () => {
    expect(step(0, -1, 3)).toBe(2);
    expect(step(2, 1, 3)).toBe(0);
    expect(step(1, 1, 3)).toBe(2);
    expect(step(0, 1, 0)).toBe(0);
  });
});
