import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { type Project, type Services, Store, createServices } from "@slate/core";
import { closeBrowsers, findBrowser } from "@slate/mcp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";
import { missingNote, printAnswer, printData } from "../src/print.js";
import { DEFAULT_UI_DIR } from "../src/static.js";

const FAKE = fileURLToPath(new URL("../../mcp/test/fake-browser.mjs", import.meta.url));
const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-print-")));
mkdirSync(path.join(dir, "shop"));
const unset = process.env.SLATE_BROWSER;
afterAll(() => {
  closeBrowsers();
  process.env.SLATE_BROWSER = unset;
  delete process.env.FAKE_BROWSER_LOG;
  rmSync(dir, { recursive: true, force: true });
});

let services: Services;
let app: ReturnType<typeof createApp>;
let project: Project;
beforeEach(() => {
  process.env.SLATE_BROWSER = path.join(dir, "no-browser");
  services = createServices(Store.open({ memory: true }));
  app = createApp({ services, port: 4848, version: "1.0.0" });
  const ws = services.workspaces.create({ name: "W", rootPath: dir });
  project = services.projects.create({ workspaceId: ws.id, name: "Shop", path: path.join(dir, "shop") });
});
const make = (kind: string, title: string, content: unknown) =>
  services.artifacts.create({ projectId: project.id, kind: kind as "markdown", title, content: typeof content === "string" ? content : JSON.stringify(content), author: "agent" });
const get = (url: string) => app.request(url, { headers: { host: "127.0.0.1:4848" } });
const pdfOf = (id: string, query = "") => get(`/api/artifacts/${id}/pdf${query}`);
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

const BOARD = {
  sections: [{ name: "Marks" }, { name: "Pages" }],
  frames: [
    { name: "Home", kind: "html", width: 400, height: 300, content: "<p>HOME</p>", section: "Pages" },
    { name: "Seal", content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>', section: "Marks", chosen: true },
  ],
};

describe("what a PDF is laid out from", () => {
  it("is the artifact at a revision, a design's frames in the board's order, or the chosen ones", async () => {
    const doc = make("markdown", "Plan", "# Plan\n\none");
    services.artifacts.update({ id: doc.id, content: "# Plan\n\ntwo", author: "user" });
    expect(await (await get(`/api/artifacts/${doc.id}/print?revision=1`)).json()).toMatchObject({ kind: "markdown", key: doc.key, title: "Plan", revision: 1, content: "# Plan\n\none" });
    const board = make("design", "Board", BOARD);
    const names = async (query: string) => ((await (await get(`/api/artifacts/${board.id}/print${query}`)).json()) as { design: { frames: { name: string; content: string }[] } }).design.frames.map((f) => f.name);
    expect(await names("")).toEqual(["Seal", "Home"]);
    expect(await names("?frames=chosen")).toEqual(["Seal"]);
    const sheet = make("sheet", "Prices", { columns: ["Name"], rows: [["Tea"]] });
    expect(await (await get(`/api/artifacts/${sheet.id}/print`)).json()).toMatchObject({ sheet: { columns: [{ name: "Name", type: "text" }], rows: [["Tea"]] } });
  });

  it("is refused for a web page and a site, with or without a browser", async () => {
    for (const [kind, content] of [["html", "<p>x</p>"], ["site", { files: { "index.html": "x" } }]] as const) {
      const res = await pdfOf(make(kind, "P", content).id);
      expect(res.status).toBe(400);
      expect((await errorOf(res)).message).toMatch(/does not make a PDF/);
    }
  });

  it("needs a browser, and says how to get one", async () => {
    const res = await pdfOf(make("markdown", "Plan", "x").id);
    expect(res.status).toBe(503);
    expect(await errorOf(res)).toMatchObject({ code: "browser", message: expect.stringMatching(/install Chrome/) });
  });

  it("hands the layout its own files and the artifact, and nothing else", () => {
    const answer = printAnswer({ data: { a: 1 }, pictures: [Buffer.from("jpg")] }, path.join(dir, "ui"), false);
    expect(answer("https://print.slate.invalid/api/artifacts/x/print", "Fetch")).toMatchObject({ body: '{"a":1}' });
    expect(answer("https://print.slate.invalid/api/pictures/0", "Image")).toEqual({ headers: { "Content-Type": "image/jpeg" }, body: Buffer.from("jpg") });
    expect(answer("https://print.slate.invalid/api/pictures/1", "Image")).toMatchObject({ status: 404 });
    for (const url of ["http://127.0.0.1:4848/api/overview", "file:///etc/hosts", "https://fonts.googleapis.com/css2?family=Inter", "https://print.slate.invalid/..%2f..%2fetc%2fhosts", "https://print.slate.invalid.evil.com/", "https://print.slate.invalid/%zz", "https://print.slate.invalid/%00"]) {
      const got = answer(url, "Image");
      expect(got === null || (typeof got === "object" && got.status === 404), url).toBe(true);
    }
    expect(printAnswer({ data: {}, pictures: [] }, dir, true)("https://fonts.googleapis.com/css2?family=Inter", "Stylesheet")).toBe("network");
  });
});

describe.skipIf(process.platform === "win32" || !existsSync(path.join(DEFAULT_UI_DIR, "print.html")))("making it", () => {
  it("prints once for the same content, with the paper the layout asks for, under the artifact's name", async () => {
    chmodSync(FAKE, 0o755);
    process.env.SLATE_BROWSER = FAKE;
    const log = (process.env.FAKE_BROWSER_LOG = path.join(dir, "log"));
    const doc = make("markdown", "Résumé 計画", "x");
    const res = await pdfOf(doc.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(decodeURIComponent(res.headers.get("content-disposition")!)).toContain("filename*=UTF-8''résumé-計画.pdf");
    expect(await res.text()).toBe("%PDF-1.4 fake");
    await pdfOf(doc.id);
    const printed = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { printed?: unknown }).filter((e) => e.printed);
    expect(printed()).toEqual([{ printed: expect.objectContaining({ preferCSSPageSize: true, printBackground: true }) }]);
    services.artifacts.update({ id: doc.id, content: "y", author: "user" });
    await pdfOf(doc.id);
    expect(printed()).toHaveLength(2);
    // The other downloads carry such a name too.
    expect((await get(`/api/artifacts/${doc.id}/download`)).status).toBe(200);
  });

  it("makes a design's though a page of it cannot be drawn, and names that one", async () => {
    chmodSync(FAKE, 0o755);
    process.env.SLATE_BROWSER = FAKE;
    process.env.FAKE_BROWSER_LOG = path.join(dir, "log-missing");
    const page = (name: string, content: string) => ({ name, kind: "html", width: 300, height: 200, content });
    const res = await pdfOf(make("design", "Board", { frames: [page("Home", "fine"), page("Résumé", "CRASH")] }).id);
    expect(res.status).toBe(200);
    expect(decodeURIComponent(res.headers.get("slate-note")!)).toBe("The PDF is missing 1 frame that could not be drawn: Résumé. Its page says why.");
    expect((await pdfOf(make("design", "Board", { frames: [page("Home", "fine")] }).id)).headers.has("slate-note")).toBe(false);
  });
});

it("names some of many frames, cut short: what it says goes in a header", () => {
  const note = missingNote(Array.from({ length: 300 }, () => "計".repeat(500)))!;
  expect(note).toMatch(/^The PDF is missing 300 frames .*… and 292 more\. Their pages say why\.$/);
  expect(encodeURIComponent(note).length).toBeLessThan(8_000);
});

it.skipIf(process.platform === "win32")("does not call a frame missing for a browser slow to start: it says to ask again", async () => {
  chmodSync(FAKE, 0o755);
  process.env.FAKE_BROWSER_LOG = path.join(dir, "log-start");
  process.env.FAKE_BROWSER_START_MS = "5000";
  const board = services.artifacts.get(make("design", "Start", { frames: [{ name: "A", kind: "html", width: 300, height: 200, content: "started late" }] }).id);
  const ask = (startMs: number) => printData(board, { cdns: false }, { name: "Fake", path: FAKE }, { startMs, settleMs: 1_000, pageMs: 4_000, totalMs: 30_000 });
  try {
    await expect(ask(500)).rejects.toThrow(/^the browser took too long to start; ask again$/);
    expect((await ask(20_000)).missing).toEqual([]);
  } finally {
    delete process.env.FAKE_BROWSER_START_MS;
  }
}, 40_000);

it.skipIf(process.platform === "win32")("says that the browser was busy when it only waited", async () => {
  chmodSync(FAKE, 0o755);
  process.env.FAKE_BROWSER_LOG = path.join(dir, "log-busy");
  const fake = { name: "Fake", path: FAKE };
  const board = (name: string, content: string) => services.artifacts.get(make("design", name, { frames: [{ name, kind: "html", width: 300, height: 200, content }] }).id);
  const ahead = printData(board("Ahead", "HANGS in front"), { cdns: false }, fake, { startMs: 20_000, settleMs: 1_000, pageMs: 4_000, totalMs: 30_000 });
  await expect(printData(board("Behind", "behind"), { cdns: false }, fake, { startMs: 20_000, settleMs: 1_000, pageMs: 4_000, totalMs: 1_500 })).rejects.toThrow(/^the browser was busy with other pages; ask again$/);
  await ahead;
}, 30_000);

it.skipIf(!existsSync(path.join(DEFAULT_UI_DIR, "print.html")))("serves the layout to the reader's own browser under the policy it has in slate's, by the artifact's project", async () => {
  const doc = make("markdown", "Plan", "x");
  const policy = async (url: string) => (await get(url)).headers.get("content-security-policy");
  const inSlates = (cdns: boolean) => (printAnswer({ data: {}, pictures: [] }, DEFAULT_UI_DIR, cdns)("https://print.slate.invalid/print.html", "Document") as { headers: Record<string, string> }).headers["Content-Security-Policy"];
  expect(inSlates(false)).toContain("img-src 'self' data: blob:;");
  expect(inSlates(false)).toContain("frame-ancestors 'self'");
  for (const url of [`/print.html?artifact=${doc.key}&print`, "/print.html", "/print.html?artifact=SLT-A999", `/%70rint.html?artifact=${doc.key}`]) expect(await policy(url), url).toBe(inSlates(false));
  // However it is spelled: not every disk tells PRINT.html from print.html.
  for (const url of ["//print.html", "/PRINT.html", "/./print.html/", "/print.html%20"]) {
    const res = await get(url);
    if ((await res.clone().text()).includes("/assets/print")) expect(res.headers.get("content-security-policy"), url).toBe(inSlates(false));
  }
  services.projects.update({ id: project.id, artifactCdns: true });
  expect(await policy(`/print.html?artifact=${doc.key}`)).toBe(inSlates(true));
  expect(inSlates(true)).toContain("https://unpkg.com");
  expect(await policy("/print.html?artifact=SLT-A999")).toBe(inSlates(false));
  // The artifact the page will show decides, not another named beside it.
  expect(await policy(`/print.html?%61rtifact=SLT-A999&artifact=${doc.key}`)).toBe(inSlates(false));
  expect(await policy("/")).toBeNull();
});

it("serves a design's page by its id before another's name", async () => {
  const page = (id: string, name: string) => ({ id, name, kind: "html", width: 300, height: 200, content: `<p>content of ${id}</p>` });
  const board = make("design", "Names", { frames: [page("y", "x"), page("x", "A"), page("z1", "50% off")] });
  expect(await (await get(`/pages/${board.key}/${encodeURIComponent("50% off")}`)).text()).toContain("content of z1");
  expect(await (await get(`/pages/${board.key}/x`)).text()).toContain("content of x");
  expect(await (await get(`/pages/${board.key}/A`)).text()).toContain("content of x");
  // Another origin can frame neither one that is there nor one that is not, so it cannot tell them apart.
  for (const [url, status] of [[`/pages/${board.key}/x`, 200], [`/pages/${board.key}/z`, 404], [`/pages/${board.key}/%E0%A4%A`, 404], ["/pages/%E0%A4%A", 404], [`/pages/${board.key}`, 404], ["/pages/SLT-A999", 404]] as const) {
    const res = await get(url);
    expect([res.status, res.headers.get("content-security-policy")], url).toEqual([status, expect.stringMatching(/(^|; )frame-ancestors 'self'$/)]);
  }
});

it.skipIf(process.platform === "win32")("gets further with each ask on a board of pages that never finish loading, and counts those drawn", async () => {
  chmodSync(FAKE, 0o755);
  process.env.FAKE_BROWSER_LOG = path.join(dir, "log-slow");
  const frames = Array.from({ length: 8 }, (_, i) => ({ name: `P${i}`, kind: "html", width: 300, height: 200, content: `NEVER LOADS ${i}` }));
  const board = services.artifacts.get(make("design", "Slow", { frames }).id);
  const ask = () => printData(board, { cdns: false }, { name: "Fake", path: FAKE }, { startMs: 20_000, settleMs: 1_000, pageMs: 6_000, totalMs: 6_000 });
  const counts: number[] = [];
  for (let i = 0; i < 6; i++) {
    const got = await ask().catch((err: Error) => Number(/^(\d) of the 8 pages are drawn/.exec(err.message)![1]));
    if (typeof got !== "number") {
      expect(got.pictures).toHaveLength(8);
      break;
    }
    counts.push(got);
  }
  expect(counts.length).toBeGreaterThan(0);
  expect(counts.length).toBeLessThan(6);
  expect(counts).toEqual([...new Set(counts)].sort());
}, 60_000);

it.skipIf(process.platform === "win32")("gives the layout a design's pages as files of their own, not as text in the artifact", async () => {
  chmodSync(FAKE, 0o755);
  process.env.FAKE_BROWSER_LOG = path.join(dir, "log-pages");
  const { data, pictures } = await printData(services.artifacts.get(make("design", "Board", BOARD).id), { cdns: false }, { name: "Fake", path: FAKE });
  expect((data as { design: { frames: { image?: string; content: string }[] } }).design.frames[1]).toMatchObject({ name: "Home", image: "/api/pictures/0", content: "" });
  expect(pictures).toHaveLength(1);
});

const real = findBrowser({ env: { ...process.env, SLATE_BROWSER: "" } });
const built = existsSync(path.join(DEFAULT_UI_DIR, "print.html"));
if (!real) console.warn("no Chromium browser on this machine: the PDF tests that need a real one are skipped");
else if (!built) console.warn("the UI is not built: the PDF tests that need it are skipped");

describe.skipIf(!real || !built)("a real browser's PDF", { timeout: 180_000 }, () => {
  beforeEach(() => void (process.env.SLATE_BROWSER = real!.path));
  /** The sizes of its pages in points, turned ones as they are turned, and everything in it that is compressed, opened. */
  const read = async (res: Response) => {
    expect(res.status, res.ok ? "" : await res.clone().text()).toBe(200);
    const raw = Buffer.from(await res.arrayBuffer()).toString("latin1");
    const open = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((m) => {
      try {
        return inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
      } catch {
        return "";
      }
    });
    const all = [raw, ...open].join("\n");
    return { all, pages: [...all.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => (Number(m[1]) > Number(m[2]) ? "wide" : "tall")) };
  };

  it("lays out each kind: a wide sheet and a wide frame on their side", async () => {
    const doc = await read(await pdfOf(make("markdown", "Plan", `# Plan\n\n## Rates\n\n${"Some words. ".repeat(900)}\n\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n`).id));
    expect(doc.pages.length).toBeGreaterThan(1);
    expect(new Set(doc.pages)).toEqual(new Set(["tall"]));
    // Its headings are the outline.
    expect(doc.all).toContain("/Outlines");
    expect((await read(await pdfOf(make("sheet", "S", { columns: ["Name"], rows: [["Tea"]] }).id))).pages).toEqual(["tall"]);
    // Nothing in it yet is a page that says so.
    for (const [kind, content] of [["sheet", { columns: [], rows: [] }], ["canvas", { elements: [] }], ["design", { frames: [] }]] as const) expect((await read(await pdfOf(make(kind, "E", content).id))).pages).toEqual(["tall"]);
    const columns = Array.from({ length: 12 }, (_, i) => `Column number ${i}`);
    expect((await read(await pdfOf(make("sheet", "W", { columns, rows: [columns] }).id))).pages[0]).toBe("wide");
    expect((await read(await pdfOf(make("canvas", "C", { elements: [{ type: "rectangle", x: 0, y: 0, width: 600, height: 100, label: { text: "Shop" } }] }).id))).pages).toEqual(["wide"]);
    const board = make("design", "Board", BOARD);
    expect((await read(await pdfOf(board.id))).pages).toEqual(["tall", "wide"]);
    expect((await read(await pdfOf(board.id, "?frames=chosen"))).pages).toEqual(["tall"]);
  });

  it("makes one of a document whose picture has an address that cannot be decoded", async () => {
    // It once ended the whole server.
    expect((await read(await pdfOf(make("markdown", "Odd", "![x](/%zz) ![y](/%2e%2e%2f%2e%2e%2fetc/hosts)\n\nText.").id))).pages).toEqual(["tall"]);
  });

  it("fails, and says why, for a drawing that cannot be drawn, rather than call it empty", async () => {
    const res = await pdfOf(make("canvas", "C", { elements: [{ type: "frame", id: "f", x: 0, y: 0, width: 10, height: 10, children: ["none"] }] }).id);
    expect(res.status).toBe(503);
    expect((await errorOf(res)).message).toMatch(/the drawing could not be drawn: ./);
  });

  it("reaches nothing on the machine from what it lays out", async () => {
    const heard: string[] = [];
    const http = createServer((req, res) => {
      heard.push(req.url!);
      res.end("x");
    });
    await new Promise<void>((resolve) => void http.listen(0, "127.0.0.1", resolve));
    const at = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    try {
      await read(await pdfOf(make("markdown", "D", `![a](${at}/md) <img src="${at}/html">\n\n\`\`\`mermaid\nflowchart LR\n  A["<img src='${at}/mermaid'>"] --> B\n  click A "${at}/click"\n\`\`\``).id));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>@import url(${at}/css);</style><image href="${at}/svg" width="5" height="5"/><script>fetch("${at}/script")</script></svg>`;
      await read(await pdfOf(make("design", "B", { frames: [{ name: "S", content: svg }, { name: "P", kind: "html", width: 100, height: 100, content: `<img src="${at}/page"><script>fetch("${at}/fetch")</script>` }] }).id));
      const image = (id: string, link: string) => ({ id, type: "rectangle", x: 0, y: 0, width: 50, height: 50, link });
      await read(await pdfOf(make("canvas", "C", { elements: [image("a", `${at}/link`)], files: { f: { id: "f", mimeType: "image/png", dataURL: `${at}/file` } } }).id));
      expect(heard).toEqual([]);
    } finally {
      http.close();
    }
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith(`slate-browser-${process.pid}-`))).toEqual([]);
  });
});
