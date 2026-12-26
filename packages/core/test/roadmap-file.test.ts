import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ServiceOptions } from "../src/index.js";
import { codeOf, errorOf, gitRepo, mkdirs, setup } from "./helpers.js";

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
function kept(options: ServiceOptions = {}) {
  const s = setup(options);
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

describe("links made on the board since slate wrote the roadmap file", () => {
  type Kept = ReturnType<typeof kept>;
  type Kind = "blocks" | "relates";
  /** kept(), with a clock that moves, as a link made again is told by its time. */
  const board = () => {
    let at = Date.parse("2026-01-01T00:00:00Z");
    const k = kept({ now: () => new Date((at += 1000)).toISOString() });
    const third = k.add("third");
    expect(k.sync()).toBe("current");
    return { ...k, third, link: { fromId: k.first.id, toId: third.id } };
  };
  const has = (k: Kept, link: { fromId: string; toId: string }, kind: Kind) =>
    k.services.items.get(link.toId).links[kind === "blocks" ? "blockedBy" : "relates"].some((l) => l.id === link.fromId);
  /** Takes every mention of `id` out of the links of the item `title`. */
  const cut = (k: Kept, title: string, id: string) => k.edit(new RegExp(`(${title}[^\\n]* <!--.*\\n)  - (?:blocked by|relates) \`${id}\`\\n`), "$1");
  const rename = (k: Kept) => k.edit("second <!--", "second, by hand <!--");
  const kinds = ["blocks", "relates"] as const;
  const MADE_SINCE = /^kept on the board, as the roadmap file did not list it when slate last wrote it: /;
  const CANNOT_TELL = /slate cannot tell whether .* taken out of the file or made on the board since/;

  /** The dry run says what the real run then does. */
  const loadBoth = (k: Kept, options = {}) => {
    const before = k.read();
    const dry = k.load({ ...options, dryRun: true });
    expect(k.read()).toBe(before);
    const real = k.load(options);
    expect({ ...dry, dryRun: false, warnings: dry.warnings.map((w) => w.replace(/^would be (removed|linked)/, "$1")) }).toEqual(real);
    return real;
  };

  for (const kind of kinds) {
    describe(kind, () => {
      for (const options of [{}, { prune: true }, { force: true }, { prune: true, force: true }]) {
        it(`survives an import, and is said to: ${JSON.stringify(options)}`, () => {
          const k = board();
          rename(k);
          k.services.links.add({ ...k.link, kind });
          expect(k.sync()).toBe("edited");
          const result = loadBoth(k, options);
          expect(result).toMatchObject({ linksRemoved: 0, linksAdded: 0, conflicts: [], deleted: [], warnings: [expect.stringMatching(MADE_SINCE)] });
          expect(result.warnings[0]).toContain(kind === "blocks" ? "'first' blocks 'third'" : "'first' relates to 'third'");
          expect(has(k, k.link, kind)).toBe(true);
          expect(k.state()).toBe("current");
          expect(k.read()).toContain("second, by hand");
          expect(k.read()).toBe(k.services.export.project(k.project.id));
          // The file lists it from here on.
          k.edit("first <!--", "first, by hand <!--");
          expect(loadBoth(k).warnings).toEqual([]);
        });
      }

      it("taken out of the file by hand is still removed", () => {
        const k = board();
        k.services.links.add({ ...k.link, kind });
        k.sync();
        cut(k, "third", k.first.id);
        if (kind === "relates") cut(k, "first", k.third.id);
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 1, warnings: [] });
        expect(has(k, k.link, kind)).toBe(false);
        expect(k.state()).toBe("current");
      });

      it("typed in the file, imported with prose that kept it from settling, then taken out, is removed", () => {
        const k = board();
        k.edit(/(third <!--.*\n)/, `$1  - ${kind === "blocks" ? "blocked by" : "relates"} \`${k.first.id}\`\n\nSome prose.\n`);
        expect(k.load()).toMatchObject({ linksAdded: 1, warnings: [expect.stringMatching(LEFT)] });
        cut(k, "third", k.first.id);
        k.edit("\nSome prose.\n", "");
        rename(k); // else it is the text slate wrote, not an edit
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 1, warnings: [] });
        expect(k.state()).toBe("current");
      });

      it("made again on the board while the file, edited, no longer lists it, is kept and the file left", () => {
        const k = board();
        k.services.links.add({ ...k.link, kind });
        k.sync();
        cut(k, "third", k.first.id);
        const text = kind === "relates" ? cut(k, "first", k.third.id) : k.read();
        k.services.links.remove({ ...k.link, kind });
        k.services.links.add({ ...k.link, kind });
        for (let i = 0; i < 2; i++) {
          const result = loadBoth(k);
          expect(result).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(CANNOT_TELL)] });
          expect(result.warnings[0]).toMatch(LEFT);
        }
        expect(has(k, k.link, kind)).toBe(true);
        k.add("later");
        expect(k.sync()).toBe("edited");
        expect(k.read()).toBe(text);
        // Unlinked on the board, the two agree.
        k.services.links.remove({ ...k.link, kind });
        expect(loadBoth(k).warnings).toEqual([]);
        expect(k.state()).toBe("current");
      });

      it("to an item of another project survives, and is removed when taken out by hand", () => {
        const k = board();
        const lib = k.services.projects.create({ name: "lib", path: gitRepo(mkdirs(k.root, "lib")) });
        const away = k.services.items.create({ projectId: lib.id, title: "away" });
        const link = { fromId: away.id, toId: k.third.id };
        // The other project's file lists it (a relation) before this one does.
        k.services.projects.update({ id: lib.id, roadmapFile: "ROADMAP.md" });
        rename(k);
        k.services.links.add({ ...link, kind });
        expect(k.services.roadmapFile.sync(lib.id).state).toBe("current");
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(MADE_SINCE)] });
        expect(has(k, link, kind)).toBe(true);
        cut(k, "third", away.id);
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 1, warnings: [] });
      });

      it("to an item made since survives, and goes with it when prune deletes it", () => {
        const k = board();
        rename(k);
        const later = k.add("later");
        const link = { fromId: later.id, toId: k.third.id };
        k.services.links.add({ ...link, kind });
        expect(k.load({ dryRun: true, prune: true })).toMatchObject({ deleted: [{ title: "later" }], warnings: [] });
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(MADE_SINCE)] });
        expect(has(k, link, kind)).toBe(true);
        expect(k.read()).toContain(`\`${later.id}\``);
      });

      it("is no conflict on an item that is otherwise as the file has it", () => {
        const k = board();
        rename(k);
        k.services.items.update({ id: k.third.id, tags: ["x"] });
        k.services.items.update({ id: k.third.id, tags: [] });
        k.services.links.add({ ...k.link, kind });
        expect(loadBoth(k)).toMatchObject({ conflicts: [], linksRemoved: 0, warnings: [expect.stringMatching(MADE_SINCE)] });
        expect(has(k, k.link, kind)).toBe(true);
      });

      it("written by an export slate was told of, is removed when taken out by hand", () => {
        const k = board();
        rename(k);
        k.services.links.add({ ...k.link, kind });
        writeFileSync(k.file, k.services.export.project(k.project.id));
        expect(k.state()).toBe("current"); // what the CLI asks after an export
        cut(k, "third", k.first.id);
        if (kind === "relates") cut(k, "first", k.third.id);
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 1, warnings: [] });
      });

      it("written by an export slate was not told of, is kept, and the file left, when it lists what is newer", () => {
        const k = board();
        rename(k);
        k.services.links.add({ ...k.link, kind });
        k.services.links.add({ fromId: k.second.id, toId: k.third.id, kind: "relates" });
        const other = k.add("other", { blockedBy: [k.second.id] });
        writeFileSync(k.file, k.services.export.project(k.project.id));
        if (kind === "blocks") k.edit(new RegExp(`(third <!--.*\\n  - )blocked by \`${k.first.id}\` · `), "$1");
        else {
          k.edit(`\`${k.first.id}\`, \`${k.second.id}\``, `\`${k.second.id}\``);
          cut(k, "first", k.third.id);
        }
        const text = k.read();
        for (let i = 0; i < 2; i++) {
          const { linksRemoved, warnings } = loadBoth(k);
          expect(linksRemoved).toBe(0);
          expect(warnings).toEqual([expect.stringMatching(CANNOT_TELL)]);
          expect(warnings[0]).toMatch(LEFT);
        }
        expect(has(k, k.link, kind)).toBe(true);
        expect(has(k, { fromId: k.second.id, toId: other.id }, "blocks")).toBe(true);
        expect(k.sync()).toBe("edited");
        expect(k.read()).toBe(text);
      });

      it("is kept, and the file left, when slate has no record of what the file listed", () => {
        const k = board();
        k.services.links.add({ ...k.link, kind });
        k.sync();
        // A store from before this was recorded, its file edited.
        k.store.db.exec("UPDATE projects SET roadmap_links = NULL");
        cut(k, "third", k.first.id);
        if (kind === "relates") cut(k, "first", k.third.id);
        for (let i = 0; i < 2; i++) expect(loadBoth(k)).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(CANNOT_TELL)] });
        expect(has(k, k.link, kind)).toBe(true);
        expect(k.sync()).toBe("edited");
      });

      it("survives an import of another text than the roadmap file", () => {
        const k = board();
        const text = rename(k);
        k.services.links.add({ ...k.link, kind });
        const result = k.services.import.project(k.project.id, text.trimEnd());
        expect(result).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(MADE_SINCE), expect.stringContaining("not the roadmap file as it is on disk")] });
        expect(has(k, k.link, kind)).toBe(true);
      });

      it("follows the file, by name, in a project that keeps no roadmap file", () => {
        const k = board();
        k.services.projects.update({ id: k.project.id, roadmapFile: null });
        k.services.links.add({ ...k.link, kind });
        const { linksRemoved, warnings } = loadBoth(k);
        expect(linksRemoved).toBe(1);
        expect(warnings).toEqual([expect.stringMatching(/^removed from the board, as the file does not list it: 'first' (blocks|relates to) 'third'/)]);
      });
    });
  }

  const NOT_AGAIN = /^not linked again, as removed on the board since slate last wrote the roadmap file: /;
  for (const kind of kinds) {
    describe(`${kind}, once more`, () => {
      const drop = (k: ReturnType<typeof board>) => {
        cut(k, "third", k.first.id);
        if (kind === "relates") cut(k, "first", k.third.id);
      };
      const linked = () => {
        const k = board();
        k.services.links.add({ ...k.link, kind });
        k.sync();
        return k;
      };

      it("is removed when taken out after an import of a file slate had no record of, which did not settle", () => {
        const k = linked();
        k.store.db.exec("UPDATE projects SET roadmap_links = NULL");
        k.edit("## In motion\n", "## In motion\n\nSome prose.\n");
        expect(k.load().warnings).toEqual([expect.stringContaining("no place for the text")]);
        drop(k);
        expect(loadBoth(k)).toMatchObject({ linksRemoved: 1, warnings: [expect.stringContaining("no place for the text")] });
      });

      it("is not taken for made since when that import could not see it, on an item in conflict", () => {
        const k = linked();
        k.store.db.exec("UPDATE projects SET roadmap_links = NULL");
        drop(k);
        k.services.items.update({ id: k.third.id, title: "third, on the board" });
        expect(k.load().conflicts).toHaveLength(1);
        const result = loadBoth(k, { force: true });
        expect(result).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(CANNOT_TELL)] });
        expect(k.sync()).toBe("edited");
      });

      it("removed by a text that is not the roadmap file is named", () => {
        const k = board();
        const copy = k.read();
        k.services.links.add({ ...k.link, kind });
        k.sync();
        const dry = k.services.import.project(k.project.id, copy, { dryRun: true });
        expect(dry.warnings).toEqual([expect.stringMatching(/^would be removed from the board, as the file does not list it: 'first' (blocks|relates to) 'third'$/)]);
        expect(k.services.import.project(k.project.id, copy)).toMatchObject({ linksRemoved: 1, warnings: [expect.stringMatching(/^removed from the board/)] });
      });

      it("removed on the board while the file was edited is not added back, and is named", () => {
        const k = linked();
        rename(k);
        k.edit("## In motion\n", "## In motion\n\nSome prose.\n");
        k.services.links.remove({ ...k.link, kind });
        for (let i = 0; i < 2; i++) expect(loadBoth(k)).toMatchObject({ linksAdded: 0, warnings: [expect.stringMatching(NOT_AGAIN), expect.stringMatching(LEFT)] });
        k.edit("\nSome prose.\n", "");
        expect(loadBoth(k)).toMatchObject({ linksAdded: 0, warnings: [expect.stringMatching(NOT_AGAIN)] });
        expect(has(k, k.link, kind)).toBe(false);
        expect(k.state()).toBe("current");
      });

      it("removed on the board stays removed when the write that follows the import fails", () => {
        const k = linked();
        const text = rename(k);
        k.services.links.remove({ ...k.link, kind });
        const spy = vi.spyOn(k.services.export, "project").mockImplementation(() => {
          throw new Error("no write for the test");
        });
        k.load();
        spy.mockRestore();
        expect(k.read()).toBe(text);
        expect(k.load().linksAdded).toBe(0);
        expect(has(k, k.link, kind)).toBe(false);
      });

      it("typed back into an export that did not list it is added", () => {
        const k = linked();
        const line = new RegExp(`third <!--.*\\n(  - .*\\n)`).exec(k.read())![1]!;
        k.services.links.remove({ ...k.link, kind });
        k.sync();
        k.edit(/(third <!--.*\n)/, `$1${line}`);
        expect(loadBoth(k)).toMatchObject({ linksAdded: 1, warnings: [] });
        expect(k.state()).toBe("current");
      });

      it("comes back with an item deleted on the board that the file restores", () => {
        const k = linked();
        rename(k);
        k.services.items.remove(k.third.id);
        expect(loadBoth(k)).toMatchObject({ created: [{ title: "third" }], linksAdded: 1, warnings: [] });
        expect(has(k, k.link, kind)).toBe(true);
      });

      it("unsure, is no conflict when the same file is imported again", () => {
        const k = linked();
        drop(k);
        k.edit("third <!--", "third, by hand <!--");
        k.services.links.remove({ ...k.link, kind });
        k.services.links.add({ ...k.link, kind });
        for (let i = 0; i < 2; i++) expect(loadBoth(k)).toMatchObject({ conflicts: [], warnings: [expect.stringMatching(CANNOT_TELL)] });
      });
    });
  }

  for (const reversed of [false, true]) {
    it(`links removed on the board stay so when an earlier import of the file restored an item${reversed ? ", also with the blocker reversed" : ""}`, () => {
      const k = board();
      const [d, e, f] = [k.add("fourth"), k.add("fifth"), k.add("sixth")];
      const relation = { ...k.link, kind: "relates" as const };
      const blocker = { fromId: d.id, toId: k.third.id, kind: "blocks" as const };
      // One that goes with the item deleted, to the one in conflict: nobody unlinks it.
      const lost = { fromId: f.id, toId: e.id, kind: "blocks" as const };
      for (const l of [relation, blocker, lost]) k.services.links.add(l);
      k.sync();
      rename(k);
      k.services.items.update({ id: e.id, title: "fifth, on the board" });
      k.services.items.remove(f.id);
      for (const l of [relation, blocker]) k.services.links.remove(l);
      if (reversed) k.services.links.add({ fromId: blocker.toId, toId: blocker.fromId, kind: "blocks" });
      const first = loadBoth(k);
      expect(first).toMatchObject({ created: [{ title: "sixth" }], linksAdded: 0, conflicts: [{ title: "fifth, on the board" }] });
      const second = loadBoth(k, { force: true });
      for (const { warnings } of [first, second]) expect(warnings.find((w) => NOT_AGAIN.test(w))).toMatch(/'first' relates to 'third'.*'fourth' blocks 'third'|'fourth' blocks 'third'.*'first' relates to 'third'/);
      expect(second.linksAdded).toBe(1);
      // The one that is back with its item was not removed by anybody: nothing to name.
      expect(second.warnings.filter((w) => w.startsWith("linked on the board"))).toEqual([]);
      expect(has(k, lost, "blocks")).toBe(true);
      expect(has(k, relation, "relates")).toBe(false);
      expect(has(k, blocker, "blocks")).toBe(false);
      expect(k.state()).toBe("current");
    });
  }

  it("a link removed on the board stays so when the file slate wrote, not edited, restored an item before", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "relates" });
    k.sync();
    k.services.links.remove({ ...k.link, kind: "relates" });
    k.services.items.remove(k.second.id);
    expect(k.load()).toMatchObject({ created: [{ title: "second" }], warnings: [expect.stringMatching(NOT_AGAIN)] });
    expect(k.load()).toMatchObject({ created: [], linksAdded: 0, warnings: [expect.stringMatching(NOT_AGAIN)] });
  });

  for (const settles of [false, true]) {
    it(`a relation removed on the board stays so when the file moves it to its other end${settles ? ", and the write that follows fails" : ""}`, () => {
      const k = board();
      const line = `  - relates \`${k.third.id}\`\n`;
      k.edit(/(first <!--.*\n)/, `$1${line}\nSome prose.\n`);
      expect(k.load().linksAdded).toBe(1);
      k.services.links.remove({ ...k.link, kind: "relates" });
      k.edit(line, "");
      k.edit(/(third <!--.*\n)/, `$1  - relates \`${k.first.id}\`\n`);
      if (settles) k.edit("\nSome prose.\n", "");
      const spy = vi.spyOn(k.services.export, "project").mockImplementation(() => {
        throw new Error("no write for the test");
      });
      for (let i = 0; i < 2; i++) {
        const { linksAdded, warnings } = k.load();
        expect(linksAdded).toBe(0);
        expect(warnings[0]).toMatch(NOT_AGAIN);
      }
      spy.mockRestore();
      expect(has(k, k.link, "relates")).toBe(false);
    });
  }

  for (const kind of kinds) {
    it(`${kind}: a backup of the file, imported while the file is edited, does not decide what the file listed`, () => {
      const k = board();
      k.services.links.add({ ...k.link, kind });
      k.sync();
      const backup = k.read();
      cut(k, "third", k.first.id);
      if (kind === "relates") cut(k, "first", k.third.id);
      const text = rename(k);
      k.services.links.remove({ ...k.link, kind });
      k.services.links.add({ ...k.link, kind });
      expect(k.services.import.project(k.project.id, backup)).toMatchObject({ linksAdded: 0, linksRemoved: 0 });
      expect(loadBoth(k)).toMatchObject({ linksRemoved: 0, warnings: [expect.stringMatching(CANNOT_TELL)] });
      expect(has(k, k.link, kind)).toBe(true);
      expect(k.sync()).toBe("edited");
      expect(k.read()).toBe(text);
    });
  }

  for (const kind of kinds) {
    it(`${kind}: a backup adds back what the board removed, by name, also while the file is edited`, () => {
      const k = board();
      k.services.links.add({ ...k.link, kind });
      k.sync();
      const backup = k.read();
      const text = rename(k);
      k.services.links.remove({ ...k.link, kind });
      const load = (dryRun = false) => k.services.import.project(k.project.id, backup, { dryRun });
      const named = (w: string) => new RegExp(`^${w} on the board, as the file lists it: 'first' (blocks|relates to) 'third'$`);
      for (let i = 0; i < 2; i++) {
        expect(load(true)).toMatchObject({ linksAdded: 1, warnings: [expect.stringMatching(named("would be linked")), expect.stringContaining("not the roadmap file as it is on disk")] });
        expect(load()).toMatchObject({ linksAdded: 1, warnings: [expect.stringMatching(named("linked")), expect.stringContaining("not the roadmap file as it is on disk")] });
        expect(has(k, k.link, kind)).toBe(true);
        expect(load()).toMatchObject({ linksAdded: 0, linksRemoved: 0 });
        k.services.links.remove({ ...k.link, kind });
      }
      expect(k.read()).toBe(text);
      // The file on disk, and a copy that says the same, holds it back still.
      expect(loadBoth(k)).toMatchObject({ linksAdded: 0, warnings: [expect.stringMatching(NOT_AGAIN)] });
    });
  }

  it("a backup with a blocker the board has reversed since applies all but that", () => {
    const k = board();
    const relation = { fromId: k.second.id, toId: k.third.id, kind: "relates" as const };
    k.services.links.add({ ...k.link, kind: "blocks" });
    k.services.links.add(relation);
    k.sync();
    const backup = k
      .read()
      .replace("- [ ] `", "- [ ] Typed in the backup\n\n- [ ] `")
      .replace(/(first <!--.*\n)/, `$1  - relates \`${k.second.id}\`\n`);
    rename(k);
    const back = { fromId: k.third.id, toId: k.first.id };
    k.services.links.remove({ ...k.link, kind: "blocks" });
    k.services.links.remove(relation);
    k.services.links.add({ ...back, kind: "blocks" });
    const result = k.services.import.project(k.project.id, backup);
    expect(result).toMatchObject({ created: [{ title: "Typed in the backup" }], linksAdded: 2, linksRemoved: 0 });
    expect(result.warnings.find((w) => NOT_AGAIN.test(w))).toContain("'first' blocks 'third'");
    expect(result.warnings.find((w) => w.startsWith("linked on the board"))).toContain("'second' relates to 'third'");
    expect(has(k, back, "blocks")).toBe(true);
    // Once more: the link it added is newer than the roadmap file, which makes no difference to the one left out.
    const typed = backup.replace("- [ ] Typed in the backup\n\n", "");
    const again = k.services.import.project(k.project.id, typed);
    expect(again).toMatchObject({ linksAdded: 0, linksRemoved: 0 });
    expect(again.warnings.find((w) => NOT_AGAIN.test(w))).toContain("'first' blocks 'third'");
  });

  it("a later export, imported twice, leaves out a blocker the board has reversed both times", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "blocks" });
    k.sync();
    k.edit(/(second <!--.*\n  - blocked by \S+)/, `$1 · relates \`${k.third.id}\``);
    k.edit("## In motion\n", "## In motion\n\nSome prose.\n");
    k.services.links.add({ fromId: k.second.id, toId: k.third.id, kind: "relates" });
    k.services.links.remove({ ...k.link, kind: "blocks" });
    // Through the second: the file lacks this, and does not say that it was taken out.
    k.edit(/(third <!--.*\n)/, `$1  - relates \`${k.second.id}\`\n`);
    k.services.links.add({ fromId: k.third.id, toId: k.first.id, kind: "blocks" });
    for (let i = 0; i < 2; i++) {
      const { linksAdded, linksRemoved, warnings } = loadBoth(k);
      expect({ linksAdded, linksRemoved }).toEqual({ linksAdded: 0, linksRemoved: 0 });
      expect(warnings.find((w) => NOT_AGAIN.test(w))).toContain("'first' blocks 'third'");
    }
  });

  it("a later export, imported twice, decides the same of a link on an item in conflict", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "blocks" });
    k.sync();
    // The file lists a link made on the board since, so it may be an export slate was not told of.
    k.edit(/(second <!--.*\n  - blocked by \S+)/, `$1 · relates \`${k.third.id}\``);
    k.services.links.add({ fromId: k.second.id, toId: k.third.id, kind: "relates" });
    k.services.links.remove({ ...k.link, kind: "blocks" });
    k.services.items.update({ id: k.third.id, tags: ["x"] });
    k.services.items.update({ id: k.third.id, tags: [] });
    for (let i = 0; i < 2; i++) expect(loadBoth(k)).toMatchObject({ linksAdded: 0, conflicts: [{ title: "third" }] });
  });

  for (const kind of kinds) {
    for (const conflict of [false, true]) {
      const NAMED = /^linked on the board, as the file lists it: 'first' (blocks|relates to) 'third'$/;
      // Another tag and back: newer than the file, and the same but for the link.
      const touch = (k: Kept & { third: { id: string } }) => {
        for (const tags of [["x"], []]) k.services.items.update({ id: k.third.id, tags });
      };
      /** What the import that adds the link says, after one that left it for the conflict. */
      const added = (k: Kept) => {
        if (conflict) expect(loadBoth(k)).toMatchObject({ linksAdded: 0, conflicts: [{ title: "third" }] });
        return loadBoth(k, { force: conflict });
      };

      it(`${kind}: one the board removed is named when slate has no record of what the file listed${conflict ? ", also when a conflict left it for later" : ""}`, () => {
        const k = board();
        k.services.links.add({ ...k.link, kind });
        k.sync();
        rename(k);
        k.store.db.exec("UPDATE projects SET roadmap_links = NULL");
        k.services.links.remove({ ...k.link, kind });
        if (conflict) touch(k);
        expect(added(k)).toMatchObject({ linksAdded: 1, warnings: [expect.stringMatching(NAMED)] });
        expect(has(k, k.link, kind)).toBe(true);
        expect(k.state()).toBe("current");
      });

      it(`${kind}: one the board removed is named when the file is a later export${conflict ? ", also when a conflict left it for later" : ""}`, () => {
        const k = board();
        rename(k);
        // Both made since slate wrote the file, and in an export it was not told of.
        k.services.links.add({ ...k.link, kind });
        k.services.links.add({ fromId: k.first.id, toId: k.second.id, kind: "relates" });
        writeFileSync(k.file, k.services.export.project(k.project.id).replace("second <!--", "second, by hand <!--"));
        k.services.links.remove({ ...k.link, kind });
        if (conflict) touch(k);
        expect(added(k)).toMatchObject({ linksAdded: 1, warnings: [expect.stringMatching(NAMED)] });
        expect(has(k, k.link, kind)).toBe(true);
      });
    }
  }

  it("a relation typed at one end, left for a conflict once, is not taken for one that was listed at both", () => {
    const k = board();
    k.sync();
    k.edit(/(third <!--.*)/, `$1\n  - relates \`${k.first.id}\`\n\nSome prose.`);
    k.store.db.exec("UPDATE projects SET roadmap_links = NULL");
    for (const tags of [["x"], []]) k.services.items.update({ id: k.third.id, tags });
    expect(loadBoth(k)).toMatchObject({ linksAdded: 0, conflicts: [{ title: "third" }] });
    expect(loadBoth(k, { force: true })).toMatchObject({ linksAdded: 1 });
    // The prose still keeps the file from being settled, so what it lists is compared again.
    const { warnings } = loadBoth(k);
    expect(warnings).toEqual([expect.stringContaining("no place for the text")]);
    expect(warnings[0]).not.toContain("one end only");
  });

  it("nor is one in a later export, however often a conflict leaves it", () => {
    const k = board();
    k.sync();
    k.add("newer");
    writeFileSync(k.file, k.services.export.project(k.project.id).replace(/(third <!--.*)/, `$1\n  - relates \`${k.first.id}\`\n\nSome prose.`));
    for (const tags of [["x"], []]) k.services.items.update({ id: k.third.id, tags });
    for (let i = 0; i < 2; i++) expect(loadBoth(k)).toMatchObject({ linksAdded: 0, conflicts: [{ title: "third" }] });
    expect(loadBoth(k, { force: true })).toMatchObject({ linksAdded: 1 });
    k.edit("\nSome prose.", "");
    expect(loadBoth(k).warnings).toEqual([]);
    expect(k.state()).toBe("current");
  });

  it("a link typed in a file is not named in a project that keeps no roadmap file", () => {
    const k = board();
    const text = k.read().replace(/(third <!--.*\n)/, `$1  - blocked by \`${k.first.id}\`\n`);
    k.services.projects.update({ id: k.project.id, roadmapFile: null });
    expect(k.services.import.project(k.project.id, text)).toMatchObject({ linksAdded: 1, warnings: [] });
  });

  it("a link added back by a text that is not the roadmap file is named", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "blocks" });
    k.sync();
    const copy = k.read();
    k.services.links.remove({ ...k.link, kind: "blocks" });
    k.sync();
    expect(k.services.import.project(k.project.id, copy, { dryRun: true }).warnings).toEqual(["would be linked on the board, as the file lists it: 'first' blocks 'third'"]);
    expect(k.services.import.project(k.project.id, copy)).toMatchObject({ linksAdded: 1, warnings: ["linked on the board, as the file lists it: 'first' blocks 'third'"] });
  });

  it("a blocker reversed on the board while the file was edited stays reversed", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "blocks" });
    k.sync();
    rename(k);
    k.services.links.remove({ ...k.link, kind: "blocks" });
    const back = { fromId: k.third.id, toId: k.first.id };
    k.services.links.add({ ...back, kind: "blocks" });
    expect(loadBoth(k)).toMatchObject({ linksAdded: 0, linksRemoved: 0, warnings: [expect.stringMatching(MADE_SINCE), expect.stringMatching(NOT_AGAIN)] });
    expect(has(k, back, "blocks")).toBe(true);
    expect(k.state()).toBe("current");
  });

  it("a cycle names items by key and title", () => {
    const k = board();
    k.edit(/(first <!--.*\n)/, `$1  - blocked by \`${k.third.id}\`\n`);
    k.services.links.add({ ...k.link, kind: "blocks" });
    const { message } = errorOf(() => k.load());
    expect(message).toContain(`${k.third.key} 'third' blocking ${k.first.key} 'first' would create a cycle`);
    expect(message).not.toContain(k.first.id);
  });

  it("a relation with another project is named from this one", () => {
    const k = board();
    const lib = k.services.projects.create({ name: "lib", path: gitRepo(mkdirs(k.root, "lib")) });
    const away = k.services.items.create({ projectId: lib.id, title: "away" });
    rename(k);
    k.services.links.add({ fromId: away.id, toId: k.third.id, kind: "relates" });
    expect(k.load().warnings[0]).toContain("'third' relates to 'away'");
  });

  it("a relation made again while the file was edited, then taken out at one end, is not written over", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "relates" });
    k.sync();
    rename(k);
    k.services.links.remove({ ...k.link, kind: "relates" });
    k.services.links.add({ ...k.link, kind: "relates" });
    expect(k.sync()).toBe("edited");
    const text = cut(k, "first", k.third.id);
    for (let i = 0; i < 2; i++) expect(loadBoth(k).warnings).toEqual([expect.stringContaining("is listed at one end only")]);
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
  });

  it("a relation in an export slate was not told of, taken out at one end, is not written over", () => {
    const k = board();
    rename(k);
    k.services.links.add({ ...k.link, kind: "relates" });
    writeFileSync(k.file, k.services.export.project(k.project.id));
    const text = cut(k, "first", k.third.id);
    expect(loadBoth(k).warnings).toEqual([expect.stringContaining("is listed at one end only")]);
    expect(k.sync()).toBe("edited");
    expect(k.read()).toBe(text);
  });

  it("a file that lists a newer link leaves nothing to doubt when it lacks none", () => {
    const k = board();
    k.services.links.add({ ...k.link, kind: "blocks" });
    k.edit(/(third <!--.*\n)/, `$1  - blocked by \`${k.first.id}\`\n`);
    rename(k);
    expect(loadBoth(k).warnings).toEqual([]);
    expect(k.state()).toBe("current");
  });
});
