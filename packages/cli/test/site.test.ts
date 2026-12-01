import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readSite, rootLinks } from "../src/site.js";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a folder read as a site", () => {
  it("keeps text as text and binary as data: URIs, by relative path, without dot files or node_modules", () => {
    dir = mkdtempSync(path.join(tmpdir(), "slate-site-"));
    mkdirSync(path.join(dir, "assets"));
    mkdirSync(path.join(dir, "node_modules"));
    writeFileSync(path.join(dir, "index.html"), '<script type="module" src="./assets/app.js"></script>');
    writeFileSync(path.join(dir, "assets", "app.js"), "go()");
    writeFileSync(path.join(dir, "assets", "logo.png"), Buffer.from([1, 2, 3]));
    writeFileSync(path.join(dir, ".env"), "SECRET=1");
    writeFileSync(path.join(dir, "node_modules", "x.js"), "x");
    const files = readSite(dir);
    expect(Object.keys(files)).toEqual(["assets/app.js", "assets/logo.png", "index.html"]);
    expect(files["assets/logo.png"]).toBe(`data:image/png;base64,${Buffer.from([1, 2, 3]).toString("base64")}`);
    expect(rootLinks(files)).toEqual([]);
    expect(rootLinks({ "index.html": '<!doctype html><script src="/assets/app.js"></script>', "b.html": '<html><a href="//cdn.x/y">' })).toEqual(["index.html"]);
    // A snippet to paste into another site is not a page here.
    expect(rootLinks({ "head-snippet.html": '<link rel="icon" href="/favicon.svg">' })).toEqual([]);
  });
});
