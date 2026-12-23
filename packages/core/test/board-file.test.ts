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

describe("artifact refs in a board file", () => {
  const LABELS = ["the plan", "a `tick`, a comma — and a dash", "— starts with a dash", "- `x` · #tag (`file`)", "`all code`"];

  /** Items with artifact refs among the other types, and labels that look like the format. */
  function boardWithArtifacts() {
    const s = setup();
    const { services, project, add } = s;
    const plan = services.artifacts.create({ projectId: project.id, title: "Plan, `v1` — draft", content: "# Plan" });
    const page = services.artifacts.create({ projectId: project.id, title: "Page", content: "# Page" });
    const items = LABELS.map((label, i) =>
      add(`Item ${i}, \`code\` — and more`, {
        refs: [
          { type: "file", target: "docs/a`b.md#L4-8", label },
          { type: "artifact", target: plan.key!, label },
          { type: "url", target: "https://example.com/?q=a,b", label },
          { type: "artifact", target: page.id },
          { type: "commit", target: "abc1234", label },
          { type: "pr", target: "https://example.com/pull/7", label },
        ],
      }),
    );
    return { ...s, plan, page, items };
  }
  const refsOf = (s: ReturnType<typeof setup>, id: string) => s.services.items.get(id).refs.map((r) => [r.type, r.target, r.label]);

  it("reads every ref type back into the same project, changing nothing", () => {
    const s = boardWithArtifacts();
    const { services, project, plan } = s;
    const md = services.export.project(project.id);
    expect(md).toContain(`  - artifact \`${plan.id}\` — the plan\n`);
    expect(services.import.project(project.id, md)).toMatchObject({ created: [], updated: [], conflicts: [], warnings: [] });
    expect(services.export.project(project.id)).toBe(md);
  });

  it("puts them back on items deleted since, in order", () => {
    const s = boardWithArtifacts();
    const { services, project, items } = s;
    const md = services.export.project(project.id);
    const before = items.map((i) => refsOf(s, i.id));
    for (const item of items) services.items.remove(item.id);
    expect(services.import.project(project.id, md)).toMatchObject({ created: LABELS.map(() => ({})), warnings: [] });
    expect(items.map((i) => refsOf(s, i.id))).toEqual(before);
    expect(services.export.project(project.id)).toBe(md);
  });

  it("keeps the ref without its artifact on a machine that lacks it, and says so", () => {
    const { services, project, plan, page, items } = boardWithArtifacts();
    const md = services.export.project(project.id);
    const other = emptyTarget();
    const dry = other.services.import.project(other.project.id, md, { dryRun: true });
    const result = other.services.import.project(other.project.id, md);
    expect(result.created).toHaveLength(LABELS.length);
    expect(result.warnings).toHaveLength(2 * LABELS.length);
    expect(result.warnings).toEqual(dry.warnings);
    const line = (id: string) => md.split("\n").findIndex((l) => l.startsWith(`  - artifact \`${id}\``)) + 1;
    expect(result.warnings.slice(0, 2)).toEqual([
      `line ${line(plan.id)}: artifact ${plan.id} (the plan) is not on this machine; ref kept without its artifact`,
      `line ${line(page.id)}: artifact ${page.id} is not on this machine; ref kept without its artifact`,
    ]);
    expect(refsOf(other, items[1]!.id)).toEqual(refsOf({ ...other, services }, items[1]!.id));
    const [, kept] = other.services.items.get(items[0]!.id).refs;
    expect(kept).toMatchObject({ target: plan.id, artifact: null });
    expect(errorOf(() => other.services.refs.read(kept!.id)).message).toContain("is an artifact ref; only file refs can be read");
    expect(other.services.export.project(other.project.id)).toBe(md);
    expect(other.services.import.project(other.project.id, md)).toMatchObject({ created: [], updated: [], conflicts: [] });

    // Should that artifact be here one day, the ref has it.
    other.store.db
      .prepare("INSERT INTO artifacts (id, number, project_id, kind, title, content, revision, created_at, updated_at) VALUES (?, 1, ?, 'markdown', 'Plan', '# Plan', 1, 'now', 'now')")
      .run(plan.id, other.project.id);
    expect(other.services.items.get(items[0]!.id).refs[1]!.artifact).toMatchObject({ id: plan.id, title: "Plan" });
    expect(other.services.artifacts.get(plan.id).referencedBy).toHaveLength(LABELS.length);
    expect(other.services.import.project(other.project.id, md).updated).toEqual([]);
  });

  it("loses no ref on the way to another machine and back", () => {
    const a = boardWithArtifacts();
    const [first] = a.items;
    const before = a.items.map((i) => refsOf(a, i.id));
    const b = emptyTarget();
    b.services.import.project(b.project.id, a.services.export.project(a.project.id));
    b.services.items.update({ id: first!.id, title: "Renamed there" });
    const result = a.services.import.project(a.project.id, b.services.export.project(b.project.id));
    expect(result).toMatchObject({ updated: [{ id: first!.id, fields: ["title"] }], conflicts: [], warnings: [] });
    expect(a.items.map((i) => refsOf(a, i.id))).toEqual(before);
  });

  it("keeps the ref to an artifact deleted since, also when the item's other refs change", () => {
    const s = boardWithArtifacts();
    const { services, project, plan, items } = s;
    const [first] = items;
    services.artifacts.remove(plan.id);
    const md = services.export.project(project.id);
    const same = services.import.project(project.id, md);
    expect(same.updated).toEqual([]);
    expect(same.warnings[0]).toContain(`artifact ${plan.id} (the plan) is not on this machine; ref kept without its artifact`);
    const edited = md.replace("  - commit `abc1234` — the plan\n", "");
    expect(services.import.project(project.id, edited)).toMatchObject({ updated: [{ id: first!.id, fields: ["refs"] }] });
    expect(refsOf(s, first!.id).map((r) => r[0])).toEqual(["file", "artifact", "url", "artifact", "pr"]);
    expect(services.export.project(project.id)).toBe(edited);
  });

  it("keeps a target the item already has, whatever its shape, and warns once of one listed twice", () => {
    const s = setup();
    const { services, project, store } = s;
    const item = s.add("Card");
    const at = "2026-01-01T00:00:00.000Z";
    for (const [id, type, target] of [["r1", "artifact", "old-style"], ["r2", "file", "a.md"]] as const) {
      store.db.prepare("INSERT INTO refs (id, item_id, type, target, created_at) VALUES (?, ?, ?, ?, ?)").run(id, item.id, type, target, at);
    }
    const md = services.export.project(project.id);
    expect(services.import.project(project.id, md)).toMatchObject({ updated: [], warnings: [expect.stringContaining("artifact old-style is not on this machine; ref kept without its artifact")] });
    const twice = md.replace("  - artifact `old-style`\n", "  - artifact `old-style`\n  - artifact `old-style`\n");
    expect(twice).not.toBe(md);
    expect(services.import.project(project.id, twice)).toMatchObject({ updated: [], warnings: [expect.stringContaining("old-style")] });
    expect(services.export.project(project.id)).toBe(md);
  });

  it.each(["0", "-1", "1.5", "two", "1000000001", "9007199254740991", "99999999999999999999999"])("refuses rev:%s, which is no revision or would break the item", (rev) => {
    const { services, project, add } = setup();
    const item = add("Card");
    const md = services.export.project(project.id);
    const err = errorOf(() => services.import.project(project.id, md.replace("rev:1 ", `rev:${rev} `)));
    expect(err).toMatchObject({ code: "invalid_argument", message: expect.stringMatching(new RegExp(`^line \\d+: rev:${rev} is not a revision, a whole number from 1 to 1000000000`)) });
    expect(services.items.get(item.id).revision).toBe(1);
    services.import.project(project.id, md.replace("rev:1 ", "rev:1000000000 "));
    expect(services.items.update({ id: item.id, title: "Still works" }).revision).toBe(1_000_000_001);
  });

  it("skips a key that names no artifact, and what is no id", () => {
    const { services, project, add } = setup();
    const item = add("Card");
    const anchor = `<!-- slate id:${item.id} rev:1 -->`;
    const typed = ["ZZ-A9", "A9", "ABCDE-A123", "A123456789", "the plan"];
    const md = services.export.project(project.id).replace(anchor, `${anchor}\n${typed.map((t) => `  - artifact \`${t}\``).join("\n")}`);
    const result = services.import.project(project.id, md);
    expect(result.warnings).toEqual(typed.map((t) => expect.stringContaining(`artifact ${t} is not on this machine; ref skipped`)));
    expect(result.updated).toEqual([]);
    expect(services.items.get(item.id).refs).toEqual([]);
  });

  it("does not take a blank label for a change", () => {
    const { services, project, add } = setup();
    add("Card", { refs: [{ type: "pr", target: "7", label: " " }] });
    expect(services.import.project(project.id, services.export.project(project.id)).updated).toEqual([]);
  });

  it("takes a key written by hand, and the same artifact twice as once", () => {
    const s = setup();
    const { services, project, add } = s;
    const plan = services.artifacts.create({ projectId: project.id, title: "Plan", content: "# Plan" });
    const item = add("Card");
    const anchor = `<!-- slate id:${item.id} rev:1 -->`;
    const md = services.export.project(project.id).replace(anchor, `${anchor}\n  - artifact \`${plan.key}\` — plan\n  - artifact \`${plan.id}\``);
    expect(services.import.project(project.id, md)).toMatchObject({ updated: [{ id: item.id, fields: ["refs"] }], warnings: [] });
    expect(refsOf(s, item.id)).toEqual([["artifact", plan.id, "plan"]]);
    expect(services.import.project(project.id, md).updated).toEqual([]);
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
