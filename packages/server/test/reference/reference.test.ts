import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SECTIONS } from "./entries.js";
import { INTRO, RECIPES, refusal } from "./guide.js";
import { type Entry, fieldTable, shown } from "./render.js";
import { type World, world } from "./world.js";

/**
 * docs/API.md is made here: the words are written in entries.ts and guide.ts, the types and limits of the fields come from
 * core's schemas, and the answers from running each example against a slate of its own. The test fails when the file is not
 * what comes out. After a change to the API:
 *
 *   SLATE_WRITE_DOCS=1 pnpm --filter @slate/server exec vitest run test/reference
 */
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "docs", "API.md");
const entries = SECTIONS.flatMap((s) => s.entries);
const block = (language: string, text: string) => `\`\`\`${language}\n${text}\n\`\`\`\n`;
const anchor = (title: string) => title.toLowerCase().replace(/[^\w\s-]/g, "").replace(/\s/g, "-");

let slate: World;
let recipes: World;
beforeAll(async () => {
  [slate, recipes] = await Promise.all([world(), world()]);
});
afterAll(async () => {
  await Promise.all([slate?.close(), recipes?.close()]);
});

async function answer(entry: Entry): Promise<string> {
  if (entry.route === "GET /api/events") {
    const change = () => slate.services.items.update({ id: "WEB-3", priority: 1 });
    return block("text", await slate.follow(entry.run, change, /data: .*\n/));
  }
  const { status, out, type } = await slate.run(entry.run.replace(/ -o (?!\/dev\/null)\S+/, " -o /dev/null"));
  expect(entry.status ?? [200, 201], `${entry.run}\nanswered ${status}: ${out.slice(0, 500)}`).toContain(status);
  const data = type.includes("json") && out.trim() !== "" ? JSON.parse(out) : undefined;
  for (const [name, field] of Object.entries(entry.keep ?? {})) slate.vars[name] = data[field];
  if (entry.says) return `Answers: ${entry.says}\n`;
  const code = status === 200 ? "" : `Answers ${status}:\n\n`;
  return code + (data === undefined ? block(type.includes("markdown") ? "markdown" : "text", out.trimEnd()) : block("json", shown(data, entry.show)));
}

async function reference(): Promise<string> {
  const made = await RECIPES(recipes);
  const text = [INTRO.trim().replace("@ERROR@", await refusal(recipes)), "## Recipes"];
  for (const recipe of made) text.push(`### ${recipe.title}`, recipe.what, block("bash", recipe.run).trim(), ...(recipe.answer ? [recipe.answer] : []));
  text.push("## Every route", SECTIONS.map((s) => `- [${s.title}](#${anchor(s.title)}): ${s.entries.map((e) => `[${e.title.toLowerCase().replace("todo", "TODO").replace("pdf", "PDF").replace("mcp", "MCP")}](#${anchor(e.title)})`).join(", ")}`).join("\n"));
  const wrong: string[] = [];
  const answers = new Map<Entry, string>();
  for (const entry of [...entries.filter((e) => !e.last), ...entries.filter((e) => e.last)]) answers.set(entry, (await answer(entry).catch((err: Error) => (wrong.push(err.message), ""))).trim());
  for (const section of SECTIONS) {
    text.push(`## ${section.title}`, ...(section.intro ? [section.intro] : []));
    for (const entry of section.entries) {
      const kept = Object.keys(entry.keep ?? {});
      text.push(
        ...[
          `### ${entry.title}`,
          [entry.route, ...(entry.also ?? [])].map((r) => `\`${r}\``).join(" · "),
          entry.what,
          fieldTable(entry).trim(),
          block("bash", entry.run).trim(),
          answers.get(entry)!,
          kept.length > 0 ? `The examples below call its \`id\` \`$${kept[0]}\`.` : "",
        ].filter(Boolean),
      );
    }
  }
  if (wrong.length > 0) throw new Error(`${wrong.length} examples fail:\n\n${wrong.join("\n\n")}`);
  return `${text.join("\n\n")}\n`;
}

describe("docs/API.md", () => {
  it("has every route the server registers, and no other", () => {
    const registered = new Set(slate.app.routes.filter((r) => r.method !== "ALL" && r.path !== "/*").map((r) => `${r.method} ${r.path}`));
    const documented = entries.flatMap((e) => [e.route, ...(e.also ?? [])]);
    expect(documented.toSorted()).toEqual([...registered].toSorted());
    const titles = [...SECTIONS, ...entries].map((e) => e.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("says what the schemas say, and what the examples answer when they are run", async () => {
    const made = await reference();
    if (process.env.SLATE_WRITE_DOCS) writeFileSync(FILE, made);
    expect(readFileSync(FILE, "utf8"), "docs/API.md is out of date: SLATE_WRITE_DOCS=1 pnpm --filter @slate/server exec vitest run test/reference").toBe(made);
  }, 90_000);
});
