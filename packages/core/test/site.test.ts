import { describe, expect, it } from "vitest";
import { MAX_SITE_REVISIONS, applySiteOps, parseSite, serializeSite, siteFile } from "../src/index.js";
import { codeOf, setup } from "./helpers.js";

const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64")}`;

describe("a site", () => {
  it("is files by path, an entry, stored a file per line, sorted", () => {
    const site = parseSite(JSON.stringify({ files: { "./assets/app.js": "go()", "index.html": "<h1>x</h1>", "logo.png": png } }));
    expect(site.entry).toBe("index.html");
    const text = serializeSite(site);
    expect(text.split("\n").filter((l) => l.startsWith("    "))).toEqual([`    "assets/app.js": "go()",`, `    "index.html": "<h1>x</h1>",`, `    "logo.png": ${JSON.stringify(png)}`]);
    expect(parseSite(text)).toEqual(site);
  });

  it("refuses paths that leave it, and an entry that is not a file", () => {
    for (const bad of ["../x", "a/../../b", "a\\\\b", "a//b"]) expect(codeOf(() => parseSite(JSON.stringify({ files: { [bad]: "x", "index.html": "" } })))).toBe("invalid_argument");
    expect(codeOf(() => parseSite(JSON.stringify({ entry: "home.html", files: { "index.html": "" } })))).toBe("invalid_argument");
    expect(codeOf(() => parseSite("<html>"))).toBe("invalid_argument");
  });

  it("serves a file, a folder's index, an app route as the entry, and binary files as bytes", () => {
    const site = parseSite(JSON.stringify({ files: { "index.html": "<h1>home</h1>", "docs/index.html": "docs", "assets/app.js": "go()", "logo.png": png } }));
    expect(siteFile(site, "/assets/app.js")).toMatchObject({ type: "text/javascript; charset=utf-8", body: "go()" });
    expect(siteFile(site, "/")).toMatchObject({ path: "index.html" });
    expect(siteFile(site, "/docs/")).toMatchObject({ path: "docs/index.html" });
    expect(siteFile(site, "/settings/profile")).toMatchObject({ path: "index.html" });
    expect(siteFile(site, "/missing.css")).toBeNull();
    const logo = siteFile(site, "/logo.png")!;
    expect(logo.type).toBe("image/png");
    expect([...(logo.body as Uint8Array)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("changes by ops: put, remove, the entry", () => {
    let site = parseSite(JSON.stringify({ files: { "index.html": "a" } }));
    site = applySiteOps(site, [{ op: "put_file", path: "about.html", content: "b" }, { op: "set_entry", path: "about.html" }, { op: "remove_file", path: "index.html" }]);
    expect(site).toEqual({ entry: "about.html", files: { "about.html": "b" } });
    expect(codeOf(() => applySiteOps(site, [{ op: "remove_file", path: "nope" }]))).toBe("invalid_argument");
  });

  it("is an artifact up to 5 MB, its ops named in the revision, fewer revisions kept", () => {
    const { services, project } = setup();
    const made = services.artifacts.create({ projectId: project.id, kind: "site", title: "App", content: JSON.stringify({ files: { "index.html": "x".repeat(2 * 1024 * 1024) } }) });
    expect(made.kind).toBe("site");
    services.artifacts.update({ id: made.id, ops: [{ op: "put_file", path: "a.js", content: "1" }] });
    expect(services.artifacts.revisions(made.id)[0]!.note).toBe("Wrote a.js");
    expect(codeOf(() => services.artifacts.update({ id: made.id, ops: [{ op: "append", rows: [["x"]] }] }))).toBe("invalid_argument");
    for (let i = 0; i < MAX_SITE_REVISIONS + 3; i++) services.artifacts.update({ id: made.id, ops: [{ op: "put_file", path: "a.js", content: String(i) }], note: `step ${i}` });
    expect(services.artifacts.revisions(made.id)).toHaveLength(MAX_SITE_REVISIONS);
    expect(codeOf(() => services.artifacts.update({ id: made.id, content: JSON.stringify({ files: { "index.html": "x".repeat(6 * 1024 * 1024) } }) }))).toBe("too_large");
    // Other kinds stay at 1 MB.
    expect(codeOf(() => services.artifacts.create({ projectId: project.id, title: "Big", content: "x".repeat(2 * 1024 * 1024) }))).toBe("too_large");
  });
});
