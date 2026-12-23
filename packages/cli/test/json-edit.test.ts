import { chmodSync, lstatSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addEntry, backUp, beyondJson, parseJsonc, replaceFile } from "../src/json-edit.js";
import { tempDir } from "./helpers.js";

const entry = { command: "slate", args: ["mcp"] };
const add = (text: string) => addEntry(text, "mcpServers", "slate", entry);

describe("adding an entry to a JSON file", () => {
  it("writes a new file for an empty one", () => {
    expect(JSON.parse(add(""))).toEqual({ mcpServers: { slate: entry } });
    expect(add(" \n")).toMatch(/^\{\n {2}"mcpServers"/);
  });

  it("keeps comments, spacing, tabs and a trailing comma", () => {
    const text = `// mine\n{\n\t"a":   1, // one\n\t"mcpServers": {\n\t\t/* db, "x": { */\n\t\t"db": {"command":"db"}, // last }\n\t},\n}\n`;
    expect(add(text)).toBe(
      `// mine\n{\n\t"a":   1, // one\n\t"mcpServers": {\n\t\t/* db, "x": { */\n\t\t"db": {"command":"db"}, // last }\n\t\t"slate": {\n\t\t\t"command": "slate",\n\t\t\t"args": [\n\t\t\t\t"mcp"\n\t\t\t]\n\t\t},\n\t},\n}\n`,
    );
  });

  it("puts the comma before a comment that ends the last member", () => {
    const out = add(`{\n  "mcpServers": {\n    "db": {} // note, with a comma\n  }\n}`);
    expect(out).toContain(`"db": {}, // note, with a comma\n    "slate": {`);
  });

  it.each([
    ["one line", `{ "mcpServers": { "db": { "command": "db" } } }`],
    ["no mcpServers", `{\n  "theme": "x"\n}\n`],
    ["an empty object", "{}"],
    ["an empty mcpServers", `{\n    "mcpServers": {}\n}\n`],
    ["only a comment inside", `{\n  "mcpServers": {\n    // none yet\n  }\n}`],
    ["CRLF", `{\r\n  "mcpServers": {\r\n    "db": 1\r\n  }\r\n}\r\n`],
    ["a byte order mark", `\uFEFF{ "a": [1, 2,], "s": "\\"}//" }`],
    ["the key inside another object", `{ "x": { "mcpServers": {} }, "n": -1.5e3 }`],
  ])("adds only the entry: %s", (_, text) => {
    const before = (parseJsonc(text) ?? {}) as { mcpServers?: object };
    const out = add(text);
    expect(parseJsonc(out)).toEqual({ ...before, mcpServers: { ...before.mcpServers, slate: entry } });
    if (text.includes("\r\n")) expect(out.replaceAll("\r\n", "")).not.toContain("\n");
    if (text.includes("// none yet")) expect(out).toContain("// none yet");
  });

  it.each([
    ["not JSON", `{ "a": `],
    ["a comment that never closes", `{} /* x`],
    ["a list", "[]"],
    ["mcpServers that is no object", `{ "mcpServers": [] }`],
    ["the name taken", `{ "mcpServers": { "slate": {} } }`],
    ["mcpServers twice, of which only the last counts", `{ "mcpServers": { "a": 1 }, "mcpServers": 3 }`],
  ])("refuses %s", (_, text) => {
    expect(() => add(text)).toThrow();
  });

  it("knows a file with comments from plain JSON", () => {
    expect(beyondJson(`{ "url": "http://x/*y*/" }`)).toBeNull();
    expect(beyondJson(`{ "a": 1, }`)).toContain("trailing commas");
    expect(beyondJson(`\uFEFF{ "a": 1 }`)).toBe("starts with a byte order mark");
  });

  it("reads past any character in a comment", () => {
    expect(parseJsonc(`{ // a\u00A0b\u2028c\n "a": 1 }`)).toEqual({ a: 1 });
  });

  it.each([
    ["a comment before the first member", `/*\n * mine\n */\n{\n    /* a */ "db": 1\n}\n`],
    ["a path in a block comment", `/*\n /etc/x\n // y\n */\n{\n    "db": 1\n}\n`],
    ["a byte order mark", `\uFEFF{\n    "db": 1\n}\n`],
  ])("indents as the file does, not as %s", (_, text) => {
    expect(add(text)).toContain(`\n    "mcpServers": {\n        "slate": {`);
  });
});

describe("replacing a file", () => {
  it("keeps its permissions and the link to it, and leaves no temporary file", () => {
    const dir = tempDir();
    const real = path.join(dir, "real.json");
    const link = path.join(dir, "mcp.json");
    writeFileSync(real, "old");
    chmodSync(real, 0o640);
    symlinkSync(real, link);
    const copy = backUp(link);
    expect(backUp(link)).toBe(`${copy}-2`);
    replaceFile(link, "new");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe("new");
    expect(statSync(real).mode & 0o777).toBe(0o640);
    expect(readFileSync(copy, "utf8")).toBe("old");
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("does not put a file where a link points nowhere", () => {
    const link = path.join(tempDir(), "mcp.json");
    symlinkSync("/nowhere/mcp.json", link);
    expect(() => replaceFile(link, "new")).toThrow(/link/);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it("does not write over a read-only file", () => {
    const file = path.join(tempDir(), "mcp.json");
    writeFileSync(file, "old");
    chmodSync(file, 0o444);
    expect(() => replaceFile(file, "new")).toThrow();
    expect(readFileSync(file, "utf8")).toBe("old");
  });
});
