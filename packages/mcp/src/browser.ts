import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { expandHome, slateHome } from "@slate/core";
import { CDN_HOSTS, FONT_HOSTS } from "./page.js";

/**
 * The Chromium browser already on the machine, found and driven headless: it draws HTML frames, which need a real
 * browser. slate never downloads one, and never touches the user's own: each launch has a new, empty profile that is
 * deleted afterwards. The pages are untrusted, so the browser keeps its sandbox, and what a page may load is refused
 * three times over: by the page's own policy, by the answers given here to each request, and by a resolver that knows
 * no host (which also covers what those two do not see, such as a preconnect or a WebSocket). Where a page may go is
 * decided here too: nowhere. Its policy and sandbox came with its one document, and another, even from a CDN it may
 * load from, would have neither.
 */

export interface BrowserInfo {
  name: string;
  path: string;
}

export interface FindOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  /** Where slate's config.json is. */
  slateHome?: string;
  isProgram?: (file: string) => boolean;
}

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Per browser, in the order they are looked for: its app on macOS, its folder on Windows, its commands on Linux. */
const KNOWN = [
  { name: "Google Chrome", mac: "Google Chrome", win: "Google\\Chrome\\Application\\chrome.exe", linux: ["google-chrome-stable", "google-chrome", "/opt/google/chrome/chrome"] },
  { name: "Microsoft Edge", mac: "Microsoft Edge", win: "Microsoft\\Edge\\Application\\msedge.exe", linux: ["microsoft-edge-stable", "microsoft-edge", "/opt/microsoft/msedge/msedge"] },
  { name: "Chromium", mac: "Chromium", win: "Chromium\\Application\\chrome.exe", linux: ["chromium", "chromium-browser", "/snap/bin/chromium"] },
  { name: "Brave", mac: "Brave Browser", win: "BraveSoftware\\Brave-Browser\\Application\\brave.exe", linux: ["brave-browser-stable", "brave-browser", "/opt/brave.com/brave/brave"] },
];

function places(b: (typeof KNOWN)[number], platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === "darwin") return ["/Applications", path.posix.join(home, "Applications")].map((dir) => `${dir}/${b.mac}.app/Contents/MacOS/${b.mac}`);
  if (platform === "win32") return [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((d) => d).map((d) => `${d}\\${b.win}`);
  const dirs = [...new Set([...(env.PATH ?? "").split(":").filter((d) => d.startsWith("/")), "/usr/bin", "/usr/local/bin"])];
  return b.linux.flatMap((c) => (c.startsWith("/") ? [c] : dirs.map((d) => `${d}/${c}`)));
}

/** The path the user set: SLATE_BROWSER, or `browser` in $SLATE_HOME/config.json (which a login service sees too). */
function configured(env: NodeJS.ProcessEnv, home: string): { file: string; by: string } | null {
  if (env.SLATE_BROWSER?.trim()) return { file: env.SLATE_BROWSER.trim(), by: "SLATE_BROWSER" };
  try {
    const { browser } = JSON.parse(readFileSync(path.join(home, "config.json"), "utf8")) as { browser?: unknown };
    return typeof browser === "string" && browser.trim() ? { file: browser.trim(), by: "browser in slate's config.json" } : null;
  } catch {
    return null;
  }
}

/** The browser to draw with, or null. One the user set is the only one tried, so a wrong path shows instead of another browser. */
export function findBrowser(options: FindOptions = {}): BrowserInfo | null {
  const { env = process.env, platform = process.platform, home = homedir() } = options;
  const runs = options.isProgram ?? isProgram;
  const set = configured(env, options.slateHome ?? slateHome());
  if (set) {
    let file = expandHome(set.file);
    // An app's own path, as it is dragged from the Finder: the program is inside it, under the same name.
    const app = /([^/]+)\.app\/?$/.exec(file);
    if (platform === "darwin" && app) file = path.posix.join(file, "Contents/MacOS", app[1]!);
    if (!runs(file)) return null;
    const known = KNOWN.find((b) => places(b, platform, env, home).includes(file));
    return { name: known?.name ?? path.basename(file), path: file };
  }
  for (const b of KNOWN) for (const file of places(b, platform, env, home)) if (runs(file)) return { name: b.name, path: file };
  return null;
}

/** Why there is none, and what to do about it, for an agent to pass on. */
export function noBrowser(options: Pick<FindOptions, "env" | "slateHome"> = {}): string {
  const set = configured(options.env ?? process.env, options.slateHome ?? slateHome());
  if (set) return `slate is set to draw with ${set.file} (${set.by}), which is not a program there: correct that, or remove it and install Chrome (or another Chromium browser).`;
  return "slate found no browser to draw with: install Chrome (or another Chromium browser), or set SLATE_BROWSER, or browser in slate's config.json, to one's path.";
}

/** The path the user set where there is no program, or null. */
export function wrongBrowser(options: FindOptions = {}): string | null {
  const set = configured(options.env ?? process.env, options.slateHome ?? slateHome());
  return set && !findBrowser(options) ? set.file : null;
}

/** Why something was not drawn, in a few words that can be shown. */
export class BrowserError extends Error {}
/** Others held the browser for all the time there was. */
export class BrowserBusy extends BrowserError {}
/** slate itself is stopping: nothing more is to be drawn. */
export class BrowserStopped extends BrowserError {}

const PROFILE = "slate-browser-";

function flags(profile: string, cdns: boolean): string[] {
  const hosts = cdns ? [...CDN_HOSTS, ...FONT_HOSTS].map((h) => `, EXCLUDE ${new URL(h).hostname}`).join("") : "";
  return [
    "--headless=new",
    // The protocol over two pipes: no port that others on the machine could reach, and a browser that ends when slate does, however slate ends.
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    // Addresses count as hosts here, so localhost and 127.0.0.1 (slate itself, other local services) are not found either.
    `--host-resolver-rules=MAP * ~NOTFOUND${hosts}`,
    // A proxy would look hosts up in its own way.
    "--no-proxy-server",
    // WebRTC goes round the page's policy and the resolver both; with this and its preference, it has no way out.
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-background-networking",
    "--disable-breakpad",
    "--disable-component-update",
    "--disable-crash-reporter",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-features=MediaRouter,Translate,OptimizationHints",
    "--disable-sync",
    "--force-color-profile=srgb",
    "--hide-scrollbars",
    "--metrics-recording-only",
    "--mute-audio",
    "--no-default-browser-check",
    "--no-first-run",
    // Never the user's keychain.
    "--password-store=basic",
    "--use-mock-keychain",
    // Not the new tab page, which has work of its own to do.
    "about:blank",
  ];
}

type Json = Record<string, any>;
type Listener = (method: string, params: Json) => void;

/** What a page asked for gets: an answer from here, the network (a CDN the project allows), or a refusal. */
export type Answer = { headers: Record<string, string>; body: string | Uint8Array; status?: number } | "network" | null;
/** Decides on a request by its address and what it is for (the protocol's ResourceType: Document, Script, Image, …). */
export type Answerer = (url: string, type: string) => Answer;

const running = new Set<Browser>();
let watchingExit = false;

/** One run of the browser, with its throwaway profile. */
export class Browser {
  private readonly child: ChildProcess;
  private readonly profile: string;
  private next = 1;
  private readonly waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  private readonly listeners = new Map<string, Listener>();
  /** The pages opened here, by target, each with its session. */
  private readonly opened = new Map<string, string>();
  private opening = false;
  /** Pages that came while one was being opened: one of them is it. */
  private arrived: { targetId: string; sessionId: string }[] = [];
  /** The browser's own first tab is known, so any other page is ours or refused. */
  private started = false;
  /** Once the browser has started: the first time on a machine, that alone can take longer than any page. */
  readonly ready: Promise<unknown>;
  private gone: Error | null = null;
  private end: (why: Error) => void = () => {};
  /** Rejects once the browser is gone: for work that waits on a page rather than on an answer. */
  readonly ended = new Promise<never>((_, reject) => {
    this.end = reject;
  });

  constructor(info: BrowserInfo, cdns: boolean) {
    sweep();
    this.ended.catch(() => {});
    this.profile = mkdtempSync(path.join(tmpdir(), `${PROFILE}${process.pid}-`));
    mkdirSync(path.join(this.profile, "Default"));
    writeFileSync(path.join(this.profile, "Default", "Preferences"), JSON.stringify({ webrtc: { ip_handling_policy: "disable_non_proxied_udp", multiple_routes_enabled: false, nonproxied_udp_enabled: false } }));
    // A process group of its own, so that everything it started can be stopped together.
    this.child = spawn(info.path, flags(this.profile, cdns), { detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    running.add(this);
    if (!watchingExit) {
      watchingExit = true;
      process.on("exit", closeBrowsers);
    }
    this.child.once("error", () => this.close(new BrowserError(`${info.name} could not start`)));
    this.child.once("exit", () => this.close(new BrowserError(`${info.name} stopped`)));
    const [, , , input, output] = this.child.stdio as unknown as [null, null, null, Writable, Readable];
    input.on("error", () => {});
    output.on("error", () => {});
    let parts: Buffer[] = [];
    output.on("data", (chunk: Buffer) => {
      let from = 0;
      for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, from)) {
        this.receive(Buffer.concat([...parts, chunk.subarray(from, end)]).toString("utf8"));
        parts = [];
        from = end + 1;
      }
      if (from < chunk.length) parts.push(chunk.subarray(from));
    });
    // Nothing is ever downloaded, and a page has no other: one that opens is held before it loads anything, then closed.
    this.ready = Promise.all([
      this.send("Browser.setDownloadBehavior", { behavior: "deny" }),
      this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }] }).then(() => {
        // The browser's own first tab was there before.
        for (const { targetId, sessionId } of this.arrived.splice(0)) this.opened.set(targetId, sessionId);
        this.started = true;
      }),
    ]);
    this.ready.catch(() => {});
  }

  /** A page is there: the one being opened, or one a page opened, which is not to be. */
  private attached(targetId: string, sessionId: string): void {
    if (!this.started || this.opening) this.arrived.push({ targetId, sessionId });
    else if (!this.opened.has(targetId)) this.refuse(targetId, sessionId);
  }

  private refuse(targetId: string, sessionId: string): void {
    // Its requests are held, and nobody answers them; then it goes on, since the page that opened it waits for it, and closes.
    for (const [method, params, session] of [["Fetch.enable", {}, sessionId], ["Target.closeTarget", { targetId }], ["Runtime.runIfWaitingForDebugger", {}, sessionId]] as const) this.send(method, params, session).catch(() => {});
  }

  private receive(text: string): void {
    // Called from a stream: anything thrown here would end slate, not the drawing.
    try {
      this.take(JSON.parse(text) as Json);
    } catch (err) {
      this.close(new BrowserError(`the browser could not be followed (${err instanceof Error ? err.message : String(err)})`));
    }
  }

  private take(message: Json): void {
    if (message.id === undefined) {
      if (message.method === "Target.attachedToTarget") this.attached(message.params.targetInfo.targetId, message.params.sessionId);
      this.listeners.get(message.sessionId)?.(message.method, message.params);
      return;
    }
    const waiting = this.waiting.get(message.id);
    this.waiting.delete(message.id);
    if (message.error) waiting?.reject(new BrowserError(message.error.message));
    else waiting?.resolve(message.result);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    if (this.gone) return Promise.reject(this.gone);
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      (this.child.stdio[3] as Writable).write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }

  private async newPage(): Promise<{ targetId: string; sessionId: string }> {
    await this.ready;
    this.opening = true;
    try {
      const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
      const arrived = this.arrived.splice(0);
      const mine = arrived.find((t) => t.targetId === targetId);
      for (const other of arrived) if (other !== mine) this.refuse(other.targetId, other.sessionId);
      if (!mine) throw new BrowserError("the browser opened no page");
      this.opened.set(targetId, mine.sessionId);
      return mine;
    } finally {
      this.opening = false;
    }
  }

  /**
   * A new page of this size that loads `url`; `answer` decides on every request it makes, the first included. That
   * one is the only document there is: the page, and any frame in it, is refused every other, wherever it is from.
   */
  async open(url: string, size: { width: number; height: number }, answer: Answerer): Promise<Page> {
    const { targetId, sessionId } = await this.newPage();
    const send = (method: string, params: Json = {}) => this.send(method, params, sessionId);
    const page: Page = { send, loaded: new Promise(() => {}), missed: false, close: async () => void (await this.send("Target.closeTarget", { targetId })) };
    let served = false;
    const decide = (asked: string, type: string): Answer => {
      if (type === "Document") {
        if (served || asked !== url) return null;
        served = true;
      }
      try {
        return answer(asked, type);
      } catch {
        return null;
      }
    };
    page.loaded = new Promise((resolve) => {
      this.listeners.set(sessionId, (method, params) => {
        if (method === "Page.loadEventFired") resolve();
        if (method === "Network.loadingFailed" && !params.blockedReason && !params.canceled && params.errorText !== "net::ERR_BLOCKED_BY_CSP") page.missed = true;
        if (method !== "Fetch.requestPaused") return;
        const { requestId, request, resourceType } = params;
        const said = decide(request.url, resourceType);
        const done =
          said === null
            ? // Aborted, so that a page which tries to go elsewhere stays as it is rather than turn into an error page.
              send("Fetch.failRequest", { requestId, errorReason: "Aborted" })
            : said === "network"
              ? send("Fetch.continueRequest", { requestId })
              : send("Fetch.fulfillRequest", {
                  requestId,
                  responseCode: said.status ?? 200,
                  responseHeaders: Object.entries(said.headers).map(([name, value]) => ({ name, value })),
                  body: Buffer.from(said.body as string).toString("base64"),
                });
        done.catch(() => {});
      });
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    await Promise.all([
      send("Page.enable"),
      send("Network.enable"),
      send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false }),
      // As in slate, whose frames are light whatever its theme.
      send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }),
      // It was held as it opened, as every page is.
      send("Runtime.runIfWaitingForDebugger"),
    ]);
    const { errorText } = await send("Page.navigate", { url });
    if (errorText) throw new BrowserError(errorText);
    return page;
  }

  /** Stops the browser with all it started, and deletes its profile. */
  close(why: Error = new BrowserError("the browser was stopped")): void {
    if (this.gone) return;
    this.gone = why;
    this.end(why);
    running.delete(this);
    const { pid } = this.child;
    if (pid !== undefined) {
      try {
        if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        else process.kill(-pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    this.listeners.clear();
    for (const { reject } of this.waiting.values()) reject(why);
    this.waiting.clear();
    removeProfile(this.profile);
  }
}

export interface Page {
  send(method: string, params?: Json): Promise<Json>;
  loaded: Promise<void>;
  /** Something it was allowed to load did not arrive. */
  missed: boolean;
  close(): Promise<void>;
}

/** A process that is still ending may write once more, hence the retries. */
function removeProfile(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // The next launch's sweep takes it.
  }
}

/** Deletes the profiles of slates that were killed before they could. */
function sweep(): void {
  for (const name of readdirSync(tmpdir())) {
    const pid = name.startsWith(PROFILE) ? Number(/^\d+/.exec(name.slice(PROFILE.length))?.[0]) : 0;
    if (!pid) continue;
    if (pid === process.pid) {
      // Ours, and none runs: the one before was not all deleted.
      if (running.size === 0) removeProfile(path.join(tmpdir(), name));
      continue;
    }
    try {
      process.kill(pid, 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") removeProfile(path.join(tmpdir(), name));
    }
  }
}

/** Stops every browser running now: when slate stops. */
export function closeBrowsers(): void {
  for (const b of [...running]) b.close(new BrowserStopped("slate is stopping"));
}

let turn: Promise<unknown> = Promise.resolve();
/** Runs `job` once no other holds the browser: one runs at a time, however many ask. Not run at all, and a BrowserBusy, when its turn has not come within `waitMs`. */
export function oneAtATime<T>(job: () => Promise<T>, waitMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new BrowserBusy("the browser was busy with other pages; ask again"));
    }, waitMs);
    turn = turn.then(async () => {
      if (late) return;
      clearTimeout(timer);
      await job().then(resolve, reject);
    });
  });
}

/** `work`, or a BrowserError saying `what` once `ms` have passed. */
export function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BrowserError(what)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
