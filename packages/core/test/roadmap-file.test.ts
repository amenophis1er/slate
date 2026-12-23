import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { codeOf, mkdirs, setup } from "./helpers.js";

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

/** A project with a kept file that holds the board, and helpers to edit and import it as a person would. */
function kept() {
  const s = setup();
  const { services, project } = s;
  const first = s.add("first");
  const second = s.add("second", { blockedBy: [first.id] });
  services.projects.update({ id: project.id, roadmapFile: "ROADMAP.md" });
  const file = path.join(project.path, "ROADMAP.md");
  const sync = () => services.roadmapFile.sync(project.id).state;
  const read = () => readFileSync(file, "utf8");
  expect(sync()).toBe("current");
  return {
    ...s,
    first,
    second,
    file,
    sync,
    read,
    state: () => services.roadmapFile.status(project.id).state,
    edit: (from: string | RegExp, to: string) => {
      const after = read().replace(from, to);
      expect(after).not.toBe(read());
      writeFileSync(file, after);
      return after;
    },
    load: (options = {}) => services.import.project(project.id, read(), options),
  };
}

const LEFT = /^the roadmap file stays as it is on disk/;

describe("importing the roadmap file", () => {
  it("settles it: slate writes it afresh and keeps it up to date", () => {
    const k = kept();
    k.edit("first <!--", "first, renamed <!--");
    k.edit("## In motion\n", "## In motion\n\n- [ ] typed by hand\n");
    expect(k.sync()).toBe("edited");
    expect(k.load().warnings).toEqual([]);
    expect(k.state()).toBe("current");
    expect(k.read()).toBe(k.services.export.project(k.project.id));
    expect(k.read()).toMatch(/first, renamed <!-- slate id:\S+ rev:2 -->/);
    expect(k.read()).toMatch(/typed by hand <!-- slate id:/);
    k.add("third");
    expect(k.sync()).toBe("current");
    expect(k.read()).toContain("third");
  });

  it("settles it whatever changes the board right after, before slate has written it", () => {
    const k = kept();
    const text = k.edit("first <!--", "first, renamed <!--");
    // The write that follows the import fails: the file is slate's to write all the same.
    const spy = vi.spyOn(k.services.export, "project").mockImplementation(() => {
      throw new Error("no write for the test");
    });
    k.load();
    spy.mockRestore();
    k.add("third");
    expect(k.read()).toBe(text);
    expect(k.state()).toBe("stale");
    expect(k.sync()).toBe("current");
    expect(k.read()).toContain("third");
  });

  it("settles it when the board got new items while it was edited", () => {
    const k = kept();
    k.edit("first <!--", "first, renamed <!--");
    k.add("made meanwhile", { milestone: "v9" });
    expect(k.sync()).toBe("edited");
    expect(k.load().warnings).toEqual([]);
    expect(k.read()).toContain("made meanwhile");
    expect(k.read()).toContain("first, renamed");
  });

  it("settles a file pulled from another machine, and one that was there before slate kept it", () => {
    const a = kept();
    a.add("from the other machine");
    const b = setup();
    b.services.projects.update({ id: b.project.id, roadmapFile: "ROADMAP.md" });
    const file = path.join(b.project.path, "ROADMAP.md");
    writeFileSync(file, a.services.export.project(a.project.id));
    expect(b.services.roadmapFile.sync(b.project.id).state).toBe("edited");
    expect(b.services.import.project(b.project.id, readFileSync(file, "utf8")).warnings).toEqual([]);
    b.add("made here");
    expect(b.services.roadmapFile.sync(b.project.id).state).toBe("current");
    expect(readFileSync(file, "utf8")).toMatch(/from the other machine[^]*made here/);
  });

  it("leaves it alone after a dry run, or when what was imported is not what is on disk", () => {
    const k = kept();
    const own = k.read();
    const text = k.edit("first <!--", "first, renamed <!--");
    expect(k.load({ dryRun: true }).warnings).toEqual([]);
    expect(k.sync()).toBe("edited");
    // Another text: here, the file as the person had it a moment before one more edit.
    const more = k.edit("second <!--", "second, too <!--");
    k.services.import.project(k.project.id, text);
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(more);
    // A git checkout after an import puts another version there.
    writeFileSync(k.file, text);
    k.load();
    expect(k.state()).toBe("current");
    writeFileSync(k.file, own);
    k.add("third");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(own);
  });

  it("leaves it alone when it was edited again between the import and the write", () => {
    const k = kept();
    const text = k.edit("first <!--", "first, renamed <!--");
    const again = text.replace("second <!--", "second, too <!--");
    const real = k.services.export.project;
    const spy = vi.spyOn(k.services.export, "project").mockImplementation((id) => {
      writeFileSync(k.file, again);
      return real(id);
    });
    k.load();
    spy.mockRestore();
    k.add("third");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(again);
  });

  it("leaves it alone while there are conflicts, and settles once they are resolved", () => {
    const k = kept();
    const text = k.edit("first <!--", "first, by hand <!--");
    k.services.items.update({ id: k.first.id, title: "first, on the board" });
    const result = k.load();
    expect(result.conflicts).toHaveLength(1);
    expect(result.warnings).toEqual([expect.stringMatching(LEFT)]);
    expect(result.warnings[0]).toContain("1 conflict");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
    expect(k.load({ force: true }).warnings).toEqual([]);
    expect(k.state()).toBe("current");
    expect(k.read()).toContain("first, by hand");
  });

  it.each<[string, (text: string) => string, string]>([
    ["prose", (t) => t.replace("## In motion", "Talk to Sam first.\n\n## In motion"), "no place for the text on line"],
    ["a new heading for readers", (t) => t.replace("# app", "# The app, our plan"), "no place for the text on line"],
    ["a line that repeats the name further down", (t) => t.replace("## In motion", "# app\n\n## In motion"), "no place for the text on line"],
    ["a line that repeats the description under it", (t) => t.replace("> What it is", "> What it is\n> What it is"), "no place for the text on line"],
    ["a done date on an item that is not done", (t) => t.replace(/(first <!--.*)/, "$1\n  - done 2026-01-02"), "'first' has a done date and is not done"],
    ["a YAML comment", (t) => t.replace("milestones:", "# keep v1 first\nmilestones:"), "no place for the text on line"],
    ["an unknown setting", (t) => t.replace("milestones:", "owner: sam\nmilestones:"), "no place for the text on line"],
    ["a skipped ref", (t) => t.replace(/(first <!--.*)/, "$1\n  - artifact `ZZ-A9`"), "a ref was skipped"],
    ["a skipped link", (t) => t.replace(/(first <!--.*)/, "$1\n  - relates `gone`"), "a link was skipped"],
    ["another project's name", (t) => t.replace("project: app", "project: other"), "another project"],
    ["a deleted item", (t) => t.replace(/- \[ \] `\S+` second.*\n.*\n/, ""), "1 item on the board is not in it"],
    ["a deleted milestone", (t) => t.replace("[v1]", "[]"), "the milestone 'v1'"],
    ["a deleted description", (t) => t.replace(/description: .*\n/, ""), "the project's description"],
  ])("leaves %s in it, and says why", (_, change, why) => {
    const k = kept();
    k.services.projects.update({ id: k.project.id, milestones: ["v1"], description: "What it is" });
    expect(k.sync()).toBe("current");
    const text = change(k.read());
    expect(text).not.toBe(k.read());
    writeFileSync(k.file, text);
    const { warnings } = k.load();
    expect(warnings.at(-1)).toMatch(LEFT);
    expect(warnings.at(-1)).toContain(why);
    k.add("third");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
  });

  it("takes a deletion with prune, and a done date only as the board has it", () => {
    const k = kept();
    k.edit(/- \[ \] `\S+` second.*\n.*\n/, "");
    expect(k.load({ prune: true })).toMatchObject({ deleted: [{ title: "second" }], warnings: [] });
    expect(k.state()).toBe("current");
    k.edit("- [ ]", "- [x]");
    expect(k.load()).toMatchObject({ moved: [{ title: "first" }], warnings: [] });
    k.edit(/done \d{4}-\d\d-\d\d/, "done 2001-01-01");
    expect(k.load().warnings).toEqual([expect.stringContaining("the done date of 'first'")]);
    expect(k.sync()).toBe("edited");
  });

  it("tells a relation removed at one end, which the board keeps, from one added there", () => {
    const k = kept();
    const third = k.add("third");
    k.sync();
    k.edit(/(third <!--.*)/, `$1\n  - relates \`${k.first.id}\``);
    expect(k.load().warnings).toEqual([]);
    expect(k.read()).toContain(`relates \`${third.id}\``);
    k.edit(`  - relates \`${third.id}\`\n`, "");
    expect(k.load().warnings).toEqual([expect.stringContaining("is listed at one end only")]);
    expect(k.sync()).toBe("edited");
  });
});

describe("what an import that leaves the roadmap file says", () => {
  const without = (text: string, title: string) => text.replace(new RegExp(`- \\[ \\] \`\\S+\` ${title}.*\\n(  .*\\n)*\\n?`), "");

  it("leads with deleting the file, and counts all that prune would delete, in a dry run too", () => {
    const k = kept();
    const text = without(k.read(), "second");
    writeFileSync(k.file, text);
    k.add("made since");
    k.add("and this");
    const dry = k.load({ dryRun: true }).warnings;
    const [said] = dry;
    expect(said).toContain("1 item on the board is not in it. To have slate write it afresh from the board at the next change, delete the file; or correct it and import it again");
    expect(said).toMatch(/An import with prune deletes from the board every item the file lacks: 3, 2 of them made since slate wrote it$/);
    expect(k.load().warnings).toEqual(dry);
    expect(k.load({ prune: true, dryRun: true }).deleted).toHaveLength(3);

    // A store from before this was recorded cannot tell them apart.
    k.store.db.exec("UPDATE projects SET roadmap_number = NULL");
    expect(k.load().warnings[0]).toMatch(/every item the file lacks: 3, also any made since slate wrote it$/);
    rmSync(k.file);
    expect(k.sync()).toBe("current");
    expect(k.read()).toMatch(/second[^]*made since[^]*and this/);
  });

  it("does not advise a second import of lines that would be made twice", () => {
    const k = kept();
    k.edit("## In motion\n", "## In motion\n\nSome prose.\n\n- [ ] typed by hand\n");
    const { warnings } = k.load();
    expect(warnings[0]).toContain("delete the file");
    expect(warnings[0]).not.toContain("import it again");
  });

  it("says when what was imported is not the file on disk", () => {
    const k = kept();
    const text = k.edit("first <!--", "first, by hand <!--");
    expect(k.services.import.project(k.project.id, text.trimEnd()).warnings).toEqual([expect.stringContaining("not the roadmap file as it is on disk")]);
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
    expect(k.load().warnings).toEqual([]);
    expect(k.state()).toBe("current");
    // Another file, while the roadmap file is slate's own: nothing to say.
    expect(k.services.import.project(k.project.id, k.read().replace("first", "First")).warnings).toEqual([]);
  });

  it("takes a relation added at one end, also when prose kept the first import from settling", () => {
    const k = kept();
    const third = k.add("third");
    k.sync();
    k.edit(/(third <!--.*)/, `$1\n  - relates \`${k.first.id}\`\n\nSome prose.`);
    expect(k.load()).toMatchObject({ linksAdded: 1, warnings: [expect.stringContaining("no place for the text")] });
    k.edit("\nSome prose.", "");
    expect(k.load().warnings).toEqual([]);
    expect(k.state()).toBe("current");
    expect(k.read()).toContain(`relates \`${third.id}\``);
  });
});

describe("a relation the roadmap file listed at both ends, then taken out at one by hand", () => {
  const line = (id: string) => `  - relates \`${id}\`\n`;
  const refused = (k: ReturnType<typeof kept>, id: string) => {
    const text = k.edit(line(id), "");
    expect(k.load({ dryRun: true }).warnings).toEqual([expect.stringContaining("is listed at one end only")]);
    expect(k.load().warnings).toEqual([expect.stringContaining("is listed at one end only")]);
    k.add("later");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
  };

  it("is noticed when it was typed at both ends and imported", () => {
    const k = kept();
    const third = k.add("third");
    k.sync();
    k.edit(/(third <!--.*\n)/, `$1${line(k.first.id)}`);
    k.edit(/(first <!--.*\n)/, `$1${line(third.id)}`);
    expect(k.load()).toMatchObject({ linksAdded: 1, warnings: [] });
    expect(k.state()).toBe("current");
    refused(k, third.id);
  });

  it("is noticed when prose kept the import that made it from settling", () => {
    const k = kept();
    const third = k.add("third");
    k.sync();
    k.edit(/(third <!--.*\n)/, `$1${line(k.first.id)}\nSome prose.\n`);
    k.edit(/(first <!--.*\n)/, `$1${line(third.id)}`);
    expect(k.load().linksAdded).toBe(1);
    k.edit("\nSome prose.\n", "");
    refused(k, third.id);
  });

  it("is noticed when it was unlinked and linked again before the next sync", () => {
    const k = kept();
    const third = k.add("third");
    const link = { fromId: k.first.id, toId: third.id, kind: "relates" as const };
    k.services.links.add(link);
    k.sync();
    k.services.links.remove(link);
    k.services.links.add(link);
    expect(k.sync()).toBe("current");
    refused(k, third.id);
  });

  it("is noticed when it came in the file of another machine", () => {
    const a = kept();
    const third = a.add("third");
    a.sync();
    const b = kept();
    for (const id of [b.first.id, b.second.id]) b.services.items.remove(id);
    const pull = () => {
      writeFileSync(b.file, a.read());
      expect(b.load().warnings).toEqual([]);
      expect(b.read()).toBe(a.read());
    };
    // The board the file was for before is gone from it, as is what that file held.
    b.sync();
    pull();
    a.services.links.add({ fromId: a.first.id, toId: third.id, kind: "relates" });
    a.sync();
    pull();
    refused(b, third.id);
  });
});

describe("a roadmap file two machines share", () => {
  it("settles to the same bytes on both, revisions included", () => {
    const a = kept();
    a.add("third");
    a.sync();
    const b = setup();
    b.services.projects.update({ id: b.project.id, roadmapFile: "ROADMAP.md" });
    const file = path.join(b.project.path, "ROADMAP.md");
    const pull = () => {
      writeFileSync(file, a.read());
      expect(b.services.import.project(b.project.id, a.read()).warnings).toEqual([]);
      expect(b.services.roadmapFile.sync(b.project.id).state).toBe("current");
      expect(readFileSync(file, "utf8")).toBe(a.read());
    };
    pull();
    const held = b.services.items.get(a.first.id).revision;

    a.services.items.update({ id: a.first.id, title: "first, once" });
    a.services.items.update({ id: a.first.id, title: "first, twice" });
    a.services.items.move({ id: a.second.id, placement: { position: "bottom" } });
    a.services.items.create({ projectId: a.project.id, title: "on top", placement: { position: "top" } });
    a.services.items.update({ id: a.second.id, tags: ["x"] });
    a.services.items.update({ id: a.second.id, tags: [] });
    a.sync();
    pull();
    expect(b.services.items.get(a.first.id)).toMatchObject({ title: "first, twice", revision: 3 });

    // What an agent read before the import is out of date after it, and what it reads now is not.
    expect(codeOf(() => b.services.items.update({ id: a.first.id, title: "x", expectedRevision: held }))).toBe("conflict");

    // Back on the first machine there is nothing to do.
    const before = a.read();
    a.events.length = 0;
    const back = a.services.import.project(a.project.id, readFileSync(file, "utf8"));
    expect(back).toMatchObject({ created: [], updated: [], moved: [], reordered: 0, conflicts: [], warnings: [] });
    expect(a.events).toEqual([]);
    expect(a.read()).toBe(before);

    // An edit made on the second is one more revision for both.
    expect(b.services.items.update({ id: a.first.id, title: "from b", expectedRevision: 3 }).revision).toBe(4);
    b.services.roadmapFile.sync(b.project.id);
    writeFileSync(a.file, readFileSync(file, "utf8"));
    expect(a.load()).toMatchObject({ conflicts: [], warnings: [], updated: [{ fields: ["title"] }] });
    expect(a.services.items.get(a.first.id).revision).toBe(4);
    expect(a.read()).toBe(readFileSync(file, "utf8"));
  });
});

describe("a roadmap file someone else writes at the same moment", () => {
  it("is not taken for slate's own when it changes as it is compared", () => {
    const k = kept();
    const by = k.read().replace("first <!--", "by hand <!--");
    const real = k.services.export.project;
    const spy = vi.spyOn(k.services.export, "project").mockImplementation((id) => {
      const md = real(id);
      writeFileSync(k.file, by);
      return md;
    });
    k.sync();
    spy.mockRestore();
    k.add("third");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(by);
  });

  it("is not written over when it changes before slate writes", () => {
    const k = kept();
    const by = k.read().replace("first <!--", "by hand <!--");
    k.add("third");
    const real = k.services.export.project;
    const spy = vi.spyOn(k.services.export, "project").mockImplementation((id) => {
      const md = real(id);
      writeFileSync(k.file, by);
      return md;
    });
    expect(k.sync()).toBe("edited");
    spy.mockRestore();
    expect(k.read()).toBe(by);
  });
});

describe("turning the roadmap file on", () => {
  it("never writes over a file that was there before", () => {
    const { services, project, add } = setup();
    add("first");
    const file = path.join(mkdirs(project.path, "docs"), "ROADMAP.md");
    writeFileSync(file, "# Our roadmap, written by hand\n");
    services.projects.update({ id: project.id, roadmapFile: "docs/ROADMAP.md" });
    expect(services.roadmapFile.status(project.id).state).toBe("edited");
    expect(services.roadmapFile.sync(project.id).state).toBe("edited");
    expect(readFileSync(file, "utf8")).toBe("# Our roadmap, written by hand\n");
    rmSync(file);
    expect(services.roadmapFile.sync(project.id).state).toBe("current");
  });

  it("again, knows the file it wrote, and leaves one edited since", () => {
    const k = kept();
    const set = (roadmapFile: string | null) => k.services.projects.update({ id: k.project.id, roadmapFile });
    set(null);
    k.add("third");
    set("ROADMAP.md");
    expect(k.sync()).toBe("current");
    expect(k.read()).toContain("third");
    set(null);
    const text = k.edit("first <!--", "by hand <!--");
    set("ROADMAP.md");
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
  });

  it("knows its own text with other line endings, and keeps them", () => {
    const k = kept();
    writeFileSync(k.file, k.read().replace(/\n/g, "\r\n"));
    expect(k.state()).toBe("current");
    k.add("third");
    expect(k.sync()).toBe("current");
    expect(k.read()).toContain("third");
    expect(k.read()).not.toMatch(/[^\r]\n/);
    k.edit("first <!--", "by hand <!--");
    expect(k.sync()).toBe("edited");
    expect(k.load().warnings).toEqual([]);
    expect(k.state()).toBe("current");
    expect(k.read()).toMatch(/by hand[^]*\r\n/);
  });

  it("counts every item missing from an export written over it that slate did not see", () => {
    const k = kept();
    k.edit("first <!--", "by hand <!--");
    k.add("third");
    k.add("fourth");
    const text = k.services.export.project(k.project.id).replace(/- \[ \] `\S+` third.*\n\n/, "");
    writeFileSync(k.file, text);
    expect(k.load().warnings).toEqual([expect.stringContaining("1 item on the board is not in it")]);
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
  });

  it("takes an export written over an edited file for its own", () => {
    const k = kept();
    k.edit("first <!--", "by hand <!--");
    writeFileSync(k.file, k.services.export.project(k.project.id));
    expect(k.state()).toBe("current"); // as slate export -o asks, once it has written the file
    k.add("third");
    expect(k.sync()).toBe("current");
    expect(k.read()).toContain("third");
  });
});
