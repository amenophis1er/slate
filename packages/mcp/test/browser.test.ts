import { createSocket } from "node:dgram";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDesign } from "@slate/core";
import { Resvg } from "@resvg/resvg-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { frameCsp } from "../../ui/src/html.js";
import { type Answerer, Browser, closeBrowsers, findBrowser, noBrowser, wrongBrowser } from "../src/browser.js";
import { pageCsp } from "../src/page.js";
import { renderFrames } from "../src/render.js";
import { type Shot, drawPages, keepForRetry, keptForRetry, settle, shotAnswer } from "../src/screenshot.js";

const FAKE = { name: "Fake", path: fileURLToPath(new URL("./fake-browser.mjs", import.meta.url)) };
// Long enough for a machine that runs much else to start the fake browser.
const QUICK = { startMs: 20_000, settleMs: 1_000, pageMs: 6_000, totalMs: 60_000 };
const dirs: string[] = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-browsertest-")));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const profiles = () => readdirSync(tmpdir()).filter((n) => n.startsWith(`slate-browser-${process.pid}-`));
const shot = (content: string, over: Partial<Shot> = {}): Shot => ({ content, width: 300, height: 200, scale: 1, ...over });
const pixels = (png: Buffer) => {
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const { pixels: data } = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="${width}" height="${height}" href="data:image/png;base64,${png.toString("base64")}"/></svg>`).render();
  return { width, height, at: (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)] };
};

describe("finding the browser", () => {
  const find = (platform: NodeJS.Platform, there: string[], env: NodeJS.ProcessEnv = {}, slateHome = tempDir()) =>
    findBrowser({ platform, env, slateHome, home: "/home/ada", isProgram: (f) => there.includes(f) });

  it("takes Chrome, Edge, Chromium, then Brave, at each system's usual places", () => {
    const mac = (app: string) => `/Applications/${app}.app/Contents/MacOS/${app}`;
    expect(find("darwin", [mac("Brave Browser"), mac("Chromium"), mac("Microsoft Edge"), mac("Google Chrome")])).toEqual({ name: "Google Chrome", path: mac("Google Chrome") });
    expect(find("darwin", [mac("Brave Browser"), mac("Microsoft Edge")])?.name).toBe("Microsoft Edge");
    expect(find("darwin", [`/home/ada${mac("Chromium")}`])?.name).toBe("Chromium");
    expect(find("linux", ["/usr/bin/chromium", "/usr/bin/brave-browser"])).toEqual({ name: "Chromium", path: "/usr/bin/chromium" });
    expect(find("linux", ["/nix/bin/google-chrome-stable"], { PATH: "/nix/bin:relative" })?.path).toBe("/nix/bin/google-chrome-stable");
    expect(find("win32", ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"], { "PROGRAMFILES(X86)": "C:\\Program Files (x86)" })?.name).toBe("Microsoft Edge");
    expect(find("linux", [])).toBeNull();
  });

  it("takes the one the user set before any other, and no other when that one is not there", () => {
    const chrome = "/usr/bin/google-chrome";
    expect(find("linux", [chrome, "/opt/thorium"], { SLATE_BROWSER: "/opt/thorium" })).toEqual({ name: "thorium", path: "/opt/thorium" });
    expect(find("linux", [chrome], { SLATE_BROWSER: "/opt/thorium" })).toBeNull();
    const home = tempDir();
    // Which path is wrong, and where it was set.
    expect(noBrowser({ env: { SLATE_BROWSER: "/opt/thorium" }, slateHome: home })).toMatch(/set to draw with \/opt\/thorium \(SLATE_BROWSER\)/);
    expect(noBrowser({ env: {}, slateHome: home })).toMatch(/found no browser.*install Chrome/);
    expect(wrongBrowser({ env: { SLATE_BROWSER: "/opt/thorium" }, slateHome: home, isProgram: () => false })).toBe("/opt/thorium");
    expect(wrongBrowser({ env: {}, slateHome: home, isProgram: () => false })).toBeNull();
    writeFileSync(path.join(home, "config.json"), JSON.stringify({ browser: "/opt/helium" }));
    expect(find("linux", [chrome, "/opt/helium"], {}, home)?.path).toBe("/opt/helium");
    expect(find("linux", [chrome, "/opt/helium"], { SLATE_BROWSER: chrome }, home)).toEqual({ name: "Google Chrome", path: chrome });
    writeFileSync(path.join(home, "config.json"), "{");
    expect(find("linux", [chrome], {}, home)?.path).toBe(chrome);
    // The app itself, as a Mac user has it.
    expect(find("darwin", ["/Applications/Arc.app/Contents/MacOS/Arc"], { SLATE_BROWSER: "/Applications/Arc.app" })?.name).toBe("Arc");
  });
});

describe("what a page may load", () => {
  it("runs under the policy it has in slate's own page", () => {
    for (const cdns of [false, true]) expect(pageCsp(cdns)).toBe(frameCsp(cdns));
  });

  it("is its own document, and files from the CDNs, but no document of theirs, when the project allows them", () => {
    const off = shotAnswer("<p>x</p>", false);
    expect(off("https://frame.slate.invalid/", "Document")).toMatchObject({ headers: { "Content-Security-Policy": `sandbox allow-scripts; ${pageCsp(false)}` } });
    for (const url of ["https://frame.slate.invalid/", "http://127.0.0.1:4848/", "file:///etc/hosts", "https://unpkg.com/x.js"]) expect(off(url, "Image")).toBeNull();
    const on = shotAnswer("<p>x</p>", true);
    expect(on("https://unpkg.com/x.js", "Script")).toBe("network");
    expect(on("https://unpkg.com/some-package/page.html", "Document")).toBeNull();
    for (const url of ["http://unpkg.com/x.js", "https://unpkg.com.evil.test/x.js", "https://unpkg.com:8443/x", "http://localhost/", "nonsense"]) expect(on(url, "Script")).toBeNull();
  });
});

describe.skipIf(process.platform === "win32")("driving the browser", { timeout: 60_000 }, () => {
  let log: string;
  beforeEach(() => {
    log = path.join(tempDir(), "log");
    process.env.FAKE_BROWSER_LOG = log;
  });
  afterEach(() => {
    delete process.env.FAKE_BROWSER_LOG;
  });
  const entries = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { launched?: number; helper?: number; args?: string[]; drew?: string; downloads?: string });
  const launches = () => entries().filter((e) => e.launched);
  /** Every process of every launch is gone, and every profile. */
  const nothingLeft = async () => {
    const pids = launches().flatMap((l) => [l.launched!, l.helper!]);
    await expect.poll(() => pids.filter(alive), { timeout: 10_000 }).toEqual([]);
    expect(profiles()).toEqual([]);
  };

  it("draws the pages of a call in one run with a new profile, keeps its sandbox, and leaves nothing behind", async () => {
    const out = await drawPages(FAKE, [shot("one run A"), shot("one run B")], false, QUICK);
    expect(out.every((o) => Buffer.isBuffer(o))).toBe(true);
    const [launch, ...others] = launches();
    expect(others).toEqual([]);
    expect(entries().filter((e) => e.downloads)).toEqual([{ downloads: "deny" }]);
    const profile = launch!.args!.find((a) => a.startsWith("--user-data-dir="))!.split("=")[1]!;
    expect(profile.startsWith(path.join(tmpdir(), "slate-browser-"))).toBe(true);
    expect(existsSync(profile)).toBe(false);
    expect(launch!.args!.join(" ")).not.toMatch(/no-sandbox|disable-web-security|remote-debugging-port/);
    await nothingLeft();
  });

  it("draws the same page once, unless something it may load did not come", async () => {
    await drawPages(FAKE, [shot("cached")], false, QUICK);
    await drawPages(FAKE, [shot("cached")], false, QUICK);
    expect(launches()).toHaveLength(1);
    // Another size, or another policy, is another picture.
    await drawPages(FAKE, [shot("cached", { width: 390 })], false, QUICK);
    await drawPages(FAKE, [shot("cached")], true, QUICK);
    expect(launches()).toHaveLength(3);
    await drawPages(FAKE, [shot("MISSES a font")], true, QUICK);
    await drawPages(FAKE, [shot("MISSES a font")], true, QUICK);
    expect(launches()).toHaveLength(5);
    // Drawn as it was when the time to load ran out: the next one may be whole.
    expect(await drawPages(FAKE, [shot("NEVER LOADS here")], false, QUICK)).toEqual([expect.any(Buffer)]);
    await drawPages(FAKE, [shot("NEVER LOADS here")], false, QUICK);
    expect(launches()).toHaveLength(7);
  });

  it("does not wait again, for a while, for a page that hung", async () => {
    const hung = "the page did not finish loading";
    const short = { ...QUICK, pageMs: 2_000 };
    expect(await drawPages(FAKE, [shot("HANGS once")], false, short)).toEqual([hung]);
    expect(await drawPages(FAKE, [shot("HANGS once")], false, short)).toEqual([hung]);
    expect(launches()).toHaveLength(1);
    // Nor at another size: it is the page that hangs.
    expect(await drawPages(FAKE, [shot("HANGS once", { width: 390, scale: 0.5 })], false, short)).toEqual([hung]);
    expect(launches()).toHaveLength(1);
    // Out of the call's time rather than its own, it is tried again.
    await drawPages(FAKE, [shot("HANGS twice")], false, { ...short, totalMs: 1_500 });
    await drawPages(FAKE, [shot("HANGS twice")], false, { ...short, totalMs: 1_500 });
    expect(launches()).toHaveLength(3);
    // Frames with the same page in one call: waited for once.
    expect(await drawPages(FAKE, [shot("HANGS alike"), shot("HANGS alike", { width: 390 }), shot("HANGS alike", { height: 90 })], false, short)).toEqual([hung, hung, hung]);
    expect(launches()).toHaveLength(4);
  });

  it("does not take a browser that is slow to start for a page that hangs", async () => {
    process.env.FAKE_BROWSER_START_MS = "2500";
    try {
      expect(await drawPages(FAKE, [shot("after a slow start")], false, { ...QUICK, pageMs: 2_000 })).toEqual([expect.any(Buffer)]);
      const slow = "the browser took too long to start; ask again";
      expect(await drawPages(FAKE, [shot("never started")], false, { ...QUICK, startMs: 500 })).toEqual([slow]);
    } finally {
      delete process.env.FAKE_BROWSER_START_MS;
    }
    // Nothing is held against the page.
    expect(await drawPages(FAKE, [shot("never started")], false, QUICK)).toEqual([expect.any(Buffer)]);
    await nothingLeft();
  });

  it("does not start the browser with next to no time left, and does not call it slow when the call's time cuts its start short", async () => {
    const late = "no time was left for it; draw it on its own";
    expect(await drawPages(FAKE, [shot("too late to start")], false, { ...QUICK, totalMs: 900 })).toEqual([late]);
    expect(existsSync(log)).toBe(false);
    process.env.FAKE_BROWSER_START_MS = "8000";
    try {
      expect(await drawPages(FAKE, [shot("cut short")], false, { ...QUICK, totalMs: 1_500 })).toEqual([late]);
      expect(launches()).toHaveLength(1);
      // Had it nearly all the time a start may take, it is slow.
      expect(await drawPages(FAKE, [shot("cut short")], false, { ...QUICK, startMs: 1_600, totalMs: 1_500 })).toEqual(["the browser took too long to start; ask again"]);
      // The time went on waiting for others: it says so.
      const ahead = drawPages(FAKE, [shot("ahead of the cut")], false, { ...QUICK, startMs: 1_500 });
      expect(await drawPages(FAKE, [shot("cut short")], false, { ...QUICK, totalMs: 3_500 })).toEqual(["the browser was busy with other pages; ask again"]);
      await ahead;
    } finally {
      delete process.env.FAKE_BROWSER_START_MS;
    }
    await nothingLeft();
  });

  it("answers in the time of a call though others hold the browser, launches nothing for it, and says it was busy", async () => {
    const busy = "the browser was busy with other pages; ask again";
    const slow = drawPages(FAKE, [shot("HANGS ahead")], false, { ...QUICK, pageMs: 5_000 });
    const from = Date.now();
    expect(await drawPages(FAKE, [shot("behind")], false, { ...QUICK, totalMs: 2_000 })).toEqual([busy]);
    expect(Date.now() - from).toBeLessThan(4_500);
    await slow;
    // Its turn comes with nothing left to do, and the next gets the browser.
    expect(await drawPages(FAKE, [shot("after both")], false, QUICK)).toEqual([expect.any(Buffer)]);
    expect(launches()).toHaveLength(2);
    expect(entries().some((e) => e.drew?.includes("behind"))).toBe(false);
  });

  it("keeps a picture of a page whose policy refused something: it will again", async () => {
    await drawPages(FAKE, [shot("REFUSED BY POLICY")], false, QUICK);
    await drawPages(FAKE, [shot("REFUSED BY POLICY")], false, QUICK);
    expect(launches()).toHaveLength(1);
  });

  it("goes on in the next call from pages that never finish loading, and gives their pictures to no other", async () => {
    const pages = ["a", "b"].map((n) => shot(`NEVER LOADS ${n}`));
    const drawn = () => entries().filter((e) => e.drew).length;
    // Time for the first only.
    const first = await drawPages(FAKE, pages, false, { startMs: 20_000, settleMs: 4_000, pageMs: 6_000, totalMs: 7_000 }, true);
    expect(first).toEqual([expect.any(Buffer), "no time was left for it; draw it on its own"]);
    expect(await drawPages(FAKE, [pages[0]!], false, QUICK)).toEqual([expect.any(Buffer)]);
    expect(drawn()).toBe(2);
    expect(await drawPages(FAKE, pages, false, QUICK, true)).toEqual([expect.any(Buffer), expect.any(Buffer)]);
    expect(drawn()).toBe(3);
    // The same PDF again does not start over.
    expect(await drawPages(FAKE, pages, false, QUICK, true)).toEqual([expect.any(Buffer), expect.any(Buffer)]);
    expect(drawn()).toBe(3);
    // With the CDNs, one of them may have been slow just then: the next PDF draws the page anew.
    for (const n of [4, 5]) {
      await drawPages(FAKE, [pages[0]!], true, QUICK, true);
      expect(drawn()).toBe(n);
    }
  });

  it("keeps pictures for a retry for five minutes, and no more than 100 MB of them", () => {
    vi.useFakeTimers();
    try {
      for (const key of ["a", "b", "b"]) keepForRetry(key, Buffer.alloc(60 * 1024 * 1024));
      expect(keptForRetry()).toEqual({ pictures: 1, bytes: 60 * 1024 * 1024 });
      vi.advanceTimersByTime(5 * 60_000);
      expect(keptForRetry()).toEqual({ pictures: 0, bytes: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a request it cannot decide on, and goes on", async () => {
    const run = new Browser(FAKE, false);
    try {
      await run.open("https://frame.slate.invalid/", { width: 100, height: 100 }, () => {
        throw new URIError("malformed");
      });
      await expect.poll(() => entries().filter((e) => "refused" in e), { timeout: 10_000 }).toHaveLength(1);
    } finally {
      run.close();
    }
  });

  it("runs one browser at a time, and a page asked for twice at once is drawn once", async () => {
    await Promise.all([drawPages(FAKE, [shot("queued 1")], false, QUICK), drawPages(FAKE, [shot("queued 1")], false, QUICK), drawPages(FAKE, [shot("queued 2")], false, QUICK)]);
    // Each launch's first line comes after the picture of the one before.
    expect(entries().filter((e) => e.launched || e.drew).map((e) => (e.launched ? "launch" : "drew"))).toEqual(["launch", "drew", "launch", "drew"]);
  });

  it("draws a page that never loads as it is, gives up one that hangs or crashes, and goes on with the next", async () => {
    const out = await drawPages(FAKE, [shot("NEVER LOADS"), shot("HANGS"), shot("CRASH"), shot("fine")], false, QUICK);
    expect(out.map((o) => (typeof o === "string" ? o : "drawn"))).toEqual(["drawn", "the page did not finish loading", "Fake stopped", "drawn"]);
    await nothingLeft();
  });

  it("stops within the time for one call, and when slate stops", async () => {
    const out = await drawPages(FAKE, [shot("HANGS a"), shot("late")], false, { ...QUICK, totalMs: 1_500 });
    expect(out).toEqual(Array(2).fill("no time was left for it; draw it on its own"));
    const drawing = drawPages(FAKE, [shot("HANGS b"), shot("after the stop")], false, QUICK);
    await expect.poll(() => launches().length, { timeout: 10_000 }).toBe(2);
    closeBrowsers();
    expect(await drawing).toEqual(["slate is stopping", expect.any(String)]);
    expect(launches()).toHaveLength(2);
    await nothingLeft();
  });

  it("says so when the program is no browser, and clears profiles of a slate that was killed", async () => {
    const dead = path.join(tmpdir(), "slate-browser-999999999-abc");
    mkdirSync(dead);
    expect(await drawPages({ name: "Nothing", path: "/no/such/browser" }, [shot("x")], false, QUICK)).toEqual(["Nothing could not start"]);
    expect(existsSync(dead)).toBe(false);
    expect(profiles()).toEqual([]);
  });

  it("puts a page on the sheet at the widths asked for, and says what was not drawn", async () => {
    const { frames } = parseDesign(JSON.stringify({ frames: [{ name: "Home", kind: "html", width: 1280, height: 900, content: "home" }, { name: "Bad", kind: "html", width: 1280, height: 900, content: "CRASH" }] }));
    process.env.SLATE_BROWSER = FAKE.path;
    try {
      const sheet = (await renderFrames([frames[0]!], false, [820, 390, 1280]))!;
      expect(sheet.problem).toBeNull();
      // Three pages beside each other: its own width once, though it was asked for too.
      expect(pixels(sheet.png).width).toBe(24 + 3 * (480 + 24));
      expect((await renderFrames(frames, false))!.problem).toBe("'bad' at 1280 px was not drawn: fake-browser.mjs stopped.");
    } finally {
      process.env.SLATE_BROWSER = "/no/such/browser";
    }
    const none = (await renderFrames(frames, false))!;
    expect(none.frames).toHaveLength(2);
    expect(none.problem).toMatch(/set to draw with \/no\/such\/browser.*install Chrome/);
  });
});

it("makes a sheet of photos small enough to send", { timeout: 60_000 }, async () => {
  const noise = (seed: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed}"/><feColorMatrix values="6 0 0 0 -2.5  0 6 0 0 -2.5  0 0 6 0 -2.5  0 0 0 0 1"/></filter><rect width="400" height="400" filter="url(#n)"/></svg>`;
  const { frames } = parseDesign(JSON.stringify({ frames: Array.from({ length: 9 }, (_, i) => ({ name: `Photo ${i}`, content: noise(i) })) }));
  const { png } = (await renderFrames(frames, false))!;
  expect(png.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  // Made smaller, not tiny.
  expect(pixels(png).width).toBeGreaterThan(400);
});

// CI may have a browser or not; what only a real one can show is checked where there is one.
const real = findBrowser({ env: { ...process.env, SLATE_BROWSER: "" } });
if (!real) console.warn("no Chromium browser on this machine: the tests that need a real one are skipped");

describe.skipIf(!real)("a real browser", { timeout: 60_000 }, () => {
  // Read from the disk of a fresh machine (CI), its first start has taken from one second to over thirty; the next ones 0.2.
  beforeAll(async () => {
    const run = new Browser(real!, false);
    await run.ready.finally(() => run.close());
  }, 180_000);

  it("draws a page at the asked size, with its script run, its media queries met and its entrance over", async () => {
    const page = `<style>body{margin:0;background:#f00}@media(max-width:500px){body{background:#00f}}div{width:50px;height:50px;background:#0f0;animation:in .6s both}@keyframes in{from{opacity:0}}</style><script>document.write("<div></div>")</script>`;
    const [wide, narrow] = (await drawPages(real!, [shot(page, { width: 800, height: 600, scale: 0.5 }), shot(page, { width: 390, height: 844 })], false)) as Buffer[];
    const w = pixels(wide!);
    expect([w.width, w.height]).toEqual([400, 300]);
    expect(w.at(10, 10)).toEqual([0, 255, 0]);
    expect(w.at(200, 200)).toEqual([255, 0, 0]);
    const n = pixels(narrow!);
    expect([n.width, n.height]).toEqual([390, 844]);
    expect(n.at(200, 200)).toEqual([0, 0, 255]);
  });

  it("lets a page reach nothing on the machine: no local service, no file, whatever it tries", async () => {
    const heard: string[] = [];
    const tcp = createServer((s) => {
      heard.push("tcp");
      s.on("error", () => {});
    });
    await new Promise<void>((done) => tcp.listen(0, "127.0.0.1", done));
    const { port } = tcp.address() as AddressInfo;
    const udp = createSocket("udp4").on("message", () => heard.push("udp"));
    await new Promise<void>((done) => udp.bind(port, "127.0.0.1", done));
    // Red as soon as anything answers. Everything a page has to reach the network with, WebRTC included, which no policy covers.
    const page = (more: string) => `<head><link rel="preconnect" href="http://127.0.0.1:${port}"><link rel="stylesheet" href="http://localhost:${port}/a.css"></head>
      <body style="margin:0;background:#0f0"><iframe src="http://127.0.0.1:${port}/"></iframe><script>
      const open = () => { document.body.style.background = "#f00"; };
      for (const url of ["http://127.0.0.1:${port}/", "http://localhost:${port}/", "file:///etc/hosts"]) {
        fetch(url, { mode: "no-cors" }).then(open, () => {});
        const img = new Image(); img.onload = open; img.src = url;
        const s = document.createElement("script"); s.onload = open; s.src = url; document.head.append(s);
      }
      try { new WebSocket("ws://127.0.0.1:${port}/").onopen = open; } catch {}
      try { if (window.open("http://127.0.0.1:${port}/")) open(); } catch {}
      try { localStorage.x = 1; open(); } catch {}
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${port}" }, { urls: "turn:127.0.0.1:${port}?transport=tcp", username: "a", credential: "b" }] });
      pc.createDataChannel("x");
      pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => pc.setRemoteDescription({ type: "answer", sdp: pc.localDescription.sdp.replace("setup:actpass", "setup:active") })).then(() => {
        pc.addIceCandidate({ candidate: "candidate:1 1 udp 2113937151 127.0.0.1 ${port} typ host", sdpMid: "0" });
        pc.addIceCandidate({ candidate: "candidate:2 1 tcp 1518280447 127.0.0.1 ${port} typ host tcptype passive", sdpMid: "0" });
      });
      document.body.animate([{ opacity: 1 }, { opacity: 1 }], 1200);
      ${more}</script>`;
    try {
      const pages = [shot(page("")), shot(page(`location.href = "http://127.0.0.1:${port}/?left";`)), shot(page(`location.href = "file:///etc/hosts";`))];
      for (const cdns of [false, true]) {
        const out = await drawPages(real!, cdns ? pages.slice(0, 1) : pages, cdns);
        // Still itself, and green: it neither read anything nor went anywhere.
        for (const png of out) expect(pixels(png as Buffer).at(290, 190)).toEqual([0, 255, 0]);
      }
      expect(heard).toEqual([]);
    } finally {
      tcp.close();
      udp.close();
    }
  });

  /** Opens a page whose network is played here, waits for it, and says where it is then and which pages there are. */
  const visit = async (answer: Answerer) => {
    const run = new Browser(real!, true);
    const asked: string[] = [];
    try {
      const page = await run.open("https://frame.slate.invalid/", { width: 300, height: 200 }, (url, type) => {
        asked.push(`${type} ${url}`);
        return answer(url, type);
      });
      await settle(page, 5_000);
      const { result } = await page.send("Runtime.evaluate", { expression: "location.href + ' ' + document.title", returnByValue: true });
      const { targetInfos } = (await run.send("Target.getTargets")) as { targetInfos: { type: string; url: string }[] };
      return { at: result.value as string, asked, pages: targetInfos.filter((t) => t.type === "page").map((t) => t.url) };
    } finally {
      run.close();
    }
  };
  const wait = "document.body.animate([{ opacity: 1 }, { opacity: 1 }], 1200);";

  it("keeps a page where it is: no document from a CDN, by the page, a frame in it or a script of the CDN's", async () => {
    const cdn = "https://unpkg.com/some-package";
    const own = `<title>own</title><body><iframe src="${cdn}/frame.html"></iframe><script src="${cdn}/go.js"></script><script>${wait} setTimeout(() => { location.href = "${cdn}/page.html"; }, 200)</script>`;
    const decide = shotAnswer(own, true);
    const { at, asked } = await visit((url, type) => {
      const said = decide(url, type);
      if (said !== "network") return said;
      // In the CDN's place. A document would come with no policy, as theirs do.
      return type === "Script" ? { headers: { "Content-Type": "text/javascript" }, body: `location.replace("${cdn}/script.html")` } : { headers: { "Content-Type": "text/html" }, body: "<title>elsewhere</title>" };
    });
    expect(at).toBe("https://frame.slate.invalid/ own");
    expect(asked).toContain(`Script ${cdn}/go.js`);
    // They are refused before they are even asked about.
    expect(asked.filter((a) => a.startsWith("Document"))).toEqual(["Document https://frame.slate.invalid/"]);
  });

  it("asks again where an allowed file sends it, and refuses that elsewhere", async () => {
    const heard: string[] = [];
    const tcp = createServer(() => heard.push("tcp"));
    await new Promise<void>((done) => tcp.listen(0, "127.0.0.1", done));
    const local = `http://127.0.0.1:${(tcp.address() as AddressInfo).port}/x.png`;
    try {
      const decide = shotAnswer(`<title>own</title><body><img src="https://unpkg.com/a.png"><script>${wait}</script>`, true);
      const { at, asked } = await visit((url, type) => (url === "https://unpkg.com/a.png" ? { status: 302, headers: { Location: local }, body: "" } : decide(url, type)));
      expect(at).toBe("https://frame.slate.invalid/ own");
      expect(asked).toContain("Image https://unpkg.com/a.png");
      expect(heard).toEqual([]);
    } finally {
      tcp.close();
    }
  });

  it("downloads nothing and opens no other page, even for a page without a sandbox", async () => {
    const name = `slate-test-${process.pid}-${Date.now()}.txt`;
    const body = `<title>own</title><body><script>${wait}
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["x"])); a.download = "${name}"; document.body.append(a); a.click();
      window.open("about:blank#popup"); window.open("about:blank#alone", "_blank", "noopener");</script>`;
    // A home of its own, so that this test cannot leave anything in the user's if it ever fails.
    const { HOME, CFFIXED_USER_HOME } = process.env;
    const home = (process.env.HOME = process.env.CFFIXED_USER_HOME = tempDir());
    const { at, pages } = await visit((_, type) => (type === "Document" ? { headers: { "Content-Type": "text/html" }, body } : null)).finally(() => {
      for (const [key, value] of Object.entries({ HOME, CFFIXED_USER_HOME })) value === undefined ? delete process.env[key] : (process.env[key] = value);
    });
    expect(at).toBe("https://frame.slate.invalid/ own");
    expect(pages.filter((p) => p.includes("#"))).toEqual([]);
    expect(existsSync(path.join(home, "Downloads", name))).toBe(false);
  });

  it("gives up a page whose script never ends, draws the next one, and leaves no profile", async () => {
    const [endless, next] = await drawPages(real!, [shot("<script>for (;;);</script>"), shot('<body style="background:#0f0">')], false, { startMs: 30_000, settleMs: 500, pageMs: 4_000, totalMs: 30_000 });
    expect(endless).toBe("the page did not finish loading");
    expect(pixels(next as Buffer).at(10, 10)).toEqual([0, 255, 0]);
    expect(profiles()).toEqual([]);
  });
});
