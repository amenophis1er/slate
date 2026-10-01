import { describe, expect, it } from "vitest";
import { code, parseBoard } from "../src/services/board-format.js";
import { errorOf, gitRepo, mkdirs, setup } from "./helpers.js";

/** A board with the awkward cases: odd characters in every field, details that look like the format, links, refs, done items. */
function richBoard() {
  const s = setup();
  const { services, project, add } = s;
  services.statuses.setForScope({
    scope: { type: "project", id: project.id },
    statuses: [
      { key: "inbox", label: "Inbox", kind: "backlog", isDefault: true },
      { key: "doing", label: "In motion", kind: "active" },
      { key: "review", label: "To test", kind: "review" },
      { key: "shipped", label: "Shipped", kind: "done" },
    ],
  });
  services.projects.update({ id: project.id, description: "Line one: with a colon.\n\n## Not a column\n- not an item", milestones: ["v1", "Later: maybe", "true"] });
  const a = add("Design `schema` <b>tables</b>", {
    milestone: "v1",
    priority: 3,
    tags: ["db", "two words", "a`b", "#hash"],
    details: "\nStarts with a blank line.\n\n## A heading inside\n- [ ] not an item\n</details>\n\n    indented code\n```\nfence\n```\n",
    refs: [
      { type: "file", target: "docs/SPEC.md", label: "spec — section 3" },
      { type: "url", target: "https://example.com/a?b=c", label: null },
      { type: "commit", target: "abc1234" },
      { type: "pr", target: "42", label: "the `pr`" },
    ],
  });
  const b = add("Build API", { status: "doing", milestone: "Later: maybe", blockedBy: [a.id] });
  const c = add("Ship it", { status: "shipped", priority: 1 });
  services.links.add({ fromId: c.id, toId: a.id, kind: "relates" });
  add("Second in inbox", { tags: ["x"] });
  return { ...s, a, b, c };
}

function emptyTarget() {
  const s = setup();
  return s;
}

describe("board file format", () => {
  it("round-trips byte for byte through an empty store", () => {
    const { services, project } = richBoard();
    const first = services.export.project(project.id);

    const other = emptyTarget();
    other.services.projects.update({ id: other.project.id, name: "app" });
    const result = other.services.import.project(other.project.id, first);
    expect(result.conflicts).toEqual([]);
    expect(result.created).toHaveLength(4);
    expect(other.services.export.project(other.project.id)).toBe(first);
  });

  it("is idempotent on the board it came from", () => {
    const { services, project } = richBoard();
    const md = services.export.project(project.id);
    const result = services.import.project(project.id, md);
    expect(result).toMatchObject({ created: [], updated: [], moved: [], reordered: 0, deleted: [], conflicts: [], linksAdded: 0, linksRemoved: 0 });
    expect(result.columnsChanged || result.milestonesChanged || result.descriptionChanged).toBe(false);
    expect(services.export.project(project.id)).toBe(md);
  });

  it("renders a readable checklist", () => {
    const { services, project, a, b, c } = richBoard();
    const md = services.export.project(project.id);
    expect(md).toMatch(/^---\nslate: 1\nproject: app\ndescription: "Line one: with a colon\.\\n\\n## Not a column\\n- not an item"\ncolumns:\n/);
    expect(md).toContain("  - { key: inbox, label: Inbox, kind: backlog, default: true }");
    expect(md).toContain('milestones: [v1, "Later: maybe", "true"]');
    expect(md).toContain("> ## Not a column");
    expect(md).toContain(`- [ ] ${code(a.id)} Design \`schema\` <b>tables</b> <!-- slate id:${a.id} rev:1 -->`);
    expect(md).toContain("  - `v1` · high · #db #`two words` #`` a`b `` #`#hash`");
    expect(md).toContain(`  - \`Later: maybe\` · blocked by \`${a.id}\``);
    expect(md).toContain("  - file `docs/SPEC.md` — spec — section 3");
    expect(md).toContain(`- [x] \`${c.id}\` Ship it`);
    expect(md).toMatch(new RegExp(`low · relates \`${a.id}\` · done \\d{4}-\\d{2}-\\d{2}`));
    expect(md.indexOf(b.id)).toBeGreaterThan(md.indexOf("## In motion"));
  });

  it("parses hand-written items without ids and tolerates free text", () => {
    const doc = parseBoard(
      [
        "---",
        "slate: 1",
        "columns:",
        "  - { key: todo, label: Todo, kind: backlog, default: true }",
        "  - { key: done, label: Done, kind: done }",
        "---",
        "# Notes anyone can write",
        "",
        "## Todo",
        "Some prose under the heading.",
        "- [ ] Write the docs",
        "  - `v2` · medium · #docs",
        "  - url `https://example.com` spec",
        "- [x] Already finished",
        "",
        "## Done",
      ].join("\n"),
    );
    expect(doc.description).toBeUndefined();
    expect(doc.sections[0]!.items).toMatchObject([
      { id: null, title: "Write the docs", milestone: "v2", priority: 2, tags: ["docs"], refs: [{ type: "url", target: "https://example.com", label: "spec" }] },
      { id: null, title: "Already finished", checked: true },
    ]);
  });

  it("rejects malformed files with the line number", () => {
    const head = ["---", "slate: 1", "columns:", "  - { key: todo, label: Todo, kind: backlog, default: true }", "---"];
    const bad = (lines: string[]) => errorOf(() => parseBoard([...head, ...lines].join("\n"))).message;
    expect(bad(["## Nope"])).toMatch(/^line 6: 'Nope' is not a column/);
    expect(bad(["- [ ] orphan"])).toMatch(/^line 6: an item must be under/);
    expect(bad(["## Todo", "- [] typo"])).toMatch(/^line 7: not an item line/);
    expect(bad(["## Todo", "- [ ] a", "  - `m` · urgent"])).toMatch(/^line 8: unknown metadata 'urgent'/);
    expect(bad(["## Todo", "- [ ] a", "  <details>", "", "  text"])).toMatch(/^line 8: <details> is not closed/);
    expect(bad(["## Todo", "- [ ] a <!-- slate id:abc rev:1 -->", "- [ ] b <!-- slate id:abc rev:1 -->"])).toMatch(/^line 8: item abc also appears on line 7/);
    expect(errorOf(() => parseBoard("---\nslate: 2\ncolumns: []\n---\n")).message).toMatch(/unsupported board format version/);
    expect(errorOf(() => parseBoard("# no frontmatter\n")).message).toMatch(/^line 1: a board file starts with '---'/);
  });
});

describe("import", () => {
  function board() {
    const s = setup();
    const a = s.add("Alpha");
    const b = s.add("Beta");
    const c = s.add("Gamma", { status: "in_motion" });
    return { ...s, a, b, c };
  }

  it("applies edits: fields, moves, reorders, ticks and new lines", () => {
    const { services, project, a, b, c, titles } = board();
    let md = services.export.project(project.id);
    md = md
      .replace(`Alpha <!--`, `Alpha renamed <!--`)
      .replace(`- [ ] \`${c.id}\``, `- [x] \`${c.id}\``)
      .replace("## Planned\n", "## Planned\n\n- [ ] Brand new\n  - `v2` · #fresh\n");
    // Swap Alpha and Beta.
    const lines = md.split("\n");
    const ia = lines.findIndex((l) => l.includes(a.id));
    const ib = lines.findIndex((l) => l.includes(b.id));
    [lines[ia], lines[ib]] = [lines[ib]!, lines[ia]!];
    const result = services.import.project(project.id, lines.join("\n"));

    expect(result.updated).toEqual([{ id: a.id, title: "Alpha renamed", fields: ["title"] }]);
    expect(result.moved).toEqual([{ id: c.id, title: "Gamma", from: "in_motion", to: "done" }]);
    expect(result.created).toMatchObject([{ title: "Brand new" }]);
    expect(result.reordered).toBe(1);
    expect(titles("backlog")).toEqual(["Beta", "Alpha renamed"]);
    expect(titles("planned")).toEqual(["Brand new"]);
    expect(titles("done")).toEqual(["Gamma"]);
    expect(services.items.get(result.created[0]!.id)).toMatchObject({ milestone: "v2", tags: ["fresh"] });
    expect(services.projects.get(project.id).milestones).toContain("v2");
  });

  it("syncs links from 'blocked by' and 'relates', and refs in order", () => {
    const { services, project, a, b, c } = board();
    services.links.add({ fromId: a.id, toId: b.id, kind: "blocks" });
    let md = services.export.project(project.id);
    md = md
      .replace(`  - blocked by \`${a.id}\`\n`, "")
      .replace(`Gamma <!-- slate id:${c.id} rev:1 -->`, `Gamma <!-- slate id:${c.id} rev:1 -->\n  - blocked by \`${b.id}\` · relates \`${a.id}\`\n  - file \`README.md\` — readme\n  - pr \`7\``);
    const result = services.import.project(project.id, md);
    expect(result).toMatchObject({ linksAdded: 2, linksRemoved: 1 });
    const gamma = services.items.get(c.id);
    expect(gamma.links.blockedBy.map((l) => l.id)).toEqual([b.id]);
    expect(gamma.links.relates.map((l) => l.id)).toEqual([a.id]);
    expect(gamma.refs.map((r) => [r.type, r.target, r.label])).toEqual([
      ["file", "README.md", "readme"],
      ["pr", "7", null],
    ]);
    expect(services.items.get(b.id).links.blockedBy).toEqual([]);
  });

  it("reports items changed on the board since the export as conflicts, unless forced", () => {
    const { services, project, a } = board();
    const md = services.export.project(project.id).replace("Alpha <!--", "Alpha from the file <!--");
    services.items.update({ id: a.id, title: "Alpha from the board" });

    const result = services.import.project(project.id, md);
    expect(result.conflicts).toEqual([{ id: a.id, title: "Alpha from the board", line: expect.any(Number), boardRevision: 2, fileRevision: 1 }]);
    expect(services.items.get(a.id).title).toBe("Alpha from the board");

    expect(services.import.project(project.id, md, { force: true }).updated).toMatchObject([{ id: a.id }]);
    expect(services.items.get(a.id).title).toBe("Alpha from the file");
  });

  it("an item changed on the board but identical in the file is not a conflict", () => {
    const { services, project, a } = board();
    const md = services.export.project(project.id);
    services.items.update({ id: a.id, priority: 2 });
    services.items.update({ id: a.id, priority: 0 });
    expect(services.import.project(project.id, md).conflicts).toEqual([]);
  });

  it("keeps what the file lacks, and prunes it on request", () => {
    const { services, project, a, b } = board();
    services.projects.update({ id: project.id, milestones: ["old"] });
    const md = services.export.project(project.id);
    const without = md
      .split("\n")
      .filter((l) => !l.includes(b.id))
      .join("\n")
      .replace("milestones: [old]", "milestones: []");

    const kept = services.import.project(project.id, without);
    expect(kept.deleted).toEqual([]);
    expect(services.items.get(b.id).title).toBe("Beta");
    expect(services.projects.get(project.id).milestones).toEqual(["old"]);

    const pruned = services.import.project(project.id, without, { prune: true });
    expect(pruned.deleted).toEqual([{ id: b.id, title: "Beta" }]);
    expect(services.projects.get(project.id).milestones).toEqual([]);
    expect(services.items.get(a.id).title).toBe("Alpha");
  });

  it("a dry run reports the plan and changes nothing, emitting no events", () => {
    const { services, project, events } = board();
    const before = services.export.project(project.id);
    events.length = 0;
    const result = services.import.project(project.id, before.replace("## Planned\n", "## Planned\n\n- [ ] Planned only\n"), { dryRun: true });
    expect(result).toMatchObject({ dryRun: true, created: [{ title: "Planned only" }] });
    expect(services.export.project(project.id)).toBe(before);
    expect(events).toEqual([]);
  });

  it("refuses an item that belongs to another project, and leaves the board untouched", () => {
    const { services, project, root } = board();
    const lib = services.projects.create({ name: "lib", path: gitRepo(mkdirs(root, "lib")) });
    const foreign = services.items.create({ projectId: lib.id, title: "Foreign" });
    const before = services.export.project(project.id);
    const md = before.replace("## Planned\n", `## Planned\n\n- [ ] Stolen <!-- slate id:${foreign.id} rev:1 -->\n- [ ] Also new\n`);
    expect(errorOf(() => services.import.project(project.id, md)).message).toMatch(/belongs to another project/);
    expect(services.export.project(project.id)).toBe(before);
  });

  it("drops the board's empty columns the file lacks, keeps ones with items, and refuses a label clash", () => {
    const { services, project } = board();
    const header = (cols: string[]) => ["---", "slate: 1", "columns:", ...cols, "milestones: []", "---", ""].join("\n");
    const todo = "  - { key: todo, label: Todo, kind: backlog, default: true }";
    services.import.project(project.id, header([todo]));
    expect(services.statuses.forProject(project.id).map((s) => s.key)).toEqual(["todo", "backlog", "in_motion"]);

    const clash = header([todo, "  - { key: doing, label: Backlog, kind: active }"]);
    expect(errorOf(() => services.import.project(project.id, clash)).message).toMatch(/share the label 'Backlog'/);
  });

  it("keeps the project's statuses inherited when the file's columns match them", () => {
    const { services, project } = board();
    services.import.project(project.id, services.export.project(project.id));
    expect(services.projects.get(project.id).inheritsStatuses).toBe(true);
  });
});
