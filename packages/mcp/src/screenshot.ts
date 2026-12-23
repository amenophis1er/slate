import { createHash } from "node:crypto";
import { type Answer, type Answerer, Browser, BrowserBusy, BrowserError, type BrowserInfo, BrowserStopped, type Page, oneAtATime, within } from "./browser.js";
import { CDN_HOSTS, FONT_HOSTS, pageCsp } from "./page.js";

/** An HTML page to draw: at this viewport, the picture `scale` times its size. */
export interface Shot {
  content: string;
  width: number;
  height: number;
  scale: number;
  /** For paper: a photo of a page is far smaller as a JPEG, and a PDF takes it as it is. Default PNG. */
  jpeg?: boolean;
}

export interface ShotLimits {
  /** For the browser to start, which no page's time is spent on. */
  startMs: number;
  /** For a page to load, before it is drawn as it is by then. */
  settleMs: number;
  /** For one page in all; past it the page is given up (a script that never ends). */
  pageMs: number;
  /** For all the pages of one call, from when it is asked: the wait for the browser counts. */
  totalMs: number;
}
export const SHOT_LIMITS: ShotLimits = { startMs: 30_000, settleMs: 5_000, pageMs: 10_000, totalMs: 40_000 };

/** The address a page has while it is drawn: nobody's, and answered from here. */
const PAGE_URL = "https://frame.slate.invalid/";

/** What a page may load: itself (once, Browser.open sees to that), and code, styles, pictures and fonts from the project's CDNs. Everything else is refused, redirects included. */
export function shotAnswer(content: string, cdns: boolean): Answerer {
  const page: Answer = {
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `sandbox allow-scripts; ${pageCsp(cdns)}`, "Referrer-Policy": "no-referrer" },
    // As the board's frame holds it: always in standards mode.
    body: `<!doctype html><meta charset="utf-8">${content}`,
  };
  const hosts = new Set(cdns ? [...CDN_HOSTS, ...FONT_HOSTS] : []);
  return (url, type) => {
    if (type === "Document") return url === PAGE_URL ? page : null;
    return URL.canParse(url) && hosts.has(new URL(url).origin) ? "network" : null;
  };
}

/** Run in the page, apart from its scripts: its fonts are in, and what moves on arrival has arrived. */
const SETTLED = `(async () => {
  const until = performance.now() + 1500;
  const frame = () => new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 100); });
  await document.fonts.ready;
  for (;;) {
    await frame(); await frame();
    const moving = document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime));
    const left = until - performance.now();
    if (moving.length === 0 || left <= 0) return;
    await Promise.race([Promise.allSettled(moving.map((a) => a.finished)), new Promise((r) => setTimeout(r, left))]);
  }
})()`;

/** Waits until a page has loaded with its fonts, at most `ms`: what is not there by then is left out. Whether it all was. */
export async function settle(page: Page, ms: number): Promise<boolean> {
  const ready = async () => {
    await page.loaded;
    const { frameTree } = await page.send("Page.getFrameTree");
    const { executionContextId } = await page.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
    await page.send("Runtime.evaluate", { contextId: executionContextId, expression: SETTLED, awaitPromise: true });
  };
  return within(ms, "", ready()).then(
    () => true,
    () => false,
  );
}

const CACHE_BYTES = 48 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let cached = 0;

/** Keeps a picture, or a PDF, by its content, up to a total size. */
export function remember(key: string, png: Buffer): void {
  if (png.length > CACHE_BYTES / 4 || cache.has(key)) return;
  cache.set(key, png);
  cached += png.length;
  for (const [oldest, { length }] of cache) {
    if (cached <= CACHE_BYTES) break;
    cache.delete(oldest);
    cached -= length;
  }
}

export function recall(key: string): Buffer | undefined {
  const png = cache.get(key);
  if (png) {
    // The last used is the last to go.
    cache.delete(key);
    cache.set(key, png);
  }
  return png;
}

/** Pages that hung, until when they are not tried again: each would hold the browser, and all who wait for it, for `pageMs`. */
const hung = new Map<string, number>();
const HUNG_MS = 5 * 60_000;
const HUNG = "the page did not finish loading";

function hangs(key: string): string | undefined {
  const until = hung.get(key);
  if (until === undefined) return undefined;
  if (Date.now() < until) return HUNG;
  hung.delete(key);
  return undefined;
}

/** Pictures of pages that had not all loaded, kept for the next go at the same job, or the same job again: nobody else may take them as final. */
const partial = new Map<string, { png: Buffer; timer: NodeJS.Timeout }>();
const PARTIAL_MS = 5 * 60_000;
const PARTIAL_BYTES = 100 * 1024 * 1024;
let partials = 0;

function drop(key: string): void {
  const had = partial.get(key);
  if (!had) return;
  clearTimeout(had.timer);
  partial.delete(key);
  partials -= had.png.length;
}

/** Keeps one for `PARTIAL_MS` from now; past the total size the oldest go. */
export function keepForRetry(key: string, png: Buffer): void {
  drop(key);
  partial.set(key, { png, timer: setTimeout(() => drop(key), PARTIAL_MS).unref() });
  partials += png.length;
  for (const oldest of partial.keys()) {
    if (partials <= PARTIAL_BYTES) break;
    drop(oldest);
  }
}

/** What is kept for retries, for tests. */
export const keptForRetry = (): { pictures: number; bytes: number } => ({ pictures: partial.size, bytes: partials });

/** With less of a call's time left, a browser is not started: it would hardly be there before the time is over. */
const START_MIN_MS = 1_000;

const NO_TIME = "no time was left for it; draw it on its own";
export const BUSY = "the browser was busy with other pages; ask again";
export const NOT_STARTED = "the browser took too long to start; ask again";
/** Whether a page was not drawn for want of time, not for what it is: it may be on the next call. */
export const outOfTime = (answer: Buffer | string): boolean => answer === NO_TIME || answer === BUSY || answer === NOT_STARTED;

/**
 * These pages as pictures, in order; for one that could not be drawn, why. Drawn before, a page is not drawn again.
 * With `goesOn`, a job too long for one call goes on in the next, also past pages that never finish loading: their
 * pictures are kept too, for a while. Without `cdns`, the same job done again soon takes them rather than wait for each once more.
 */
export async function drawPages(browser: BrowserInfo, shots: Shot[], cdns: boolean, limits: ShotLimits = SHOT_LIMITS, goesOn = false): Promise<(Buffer | string)[]> {
  const keys = shots.map((s) => createHash("sha256").update(JSON.stringify([browser.path, cdns, s.width, s.height, s.scale, s.jpeg ?? false, s.content])).digest("hex"));
  const hungKeys = shots.map((s) => createHash("sha256").update(JSON.stringify([browser.path, cdns, s.content])).digest("hex"));
  const found = (): (Buffer | string | undefined)[] => keys.map((key, i) => recall(key) ?? (goesOn ? partial.get(key)?.png : undefined) ?? hangs(hungKeys[i]!));
  const before = found();
  if (before.every((b) => b !== undefined)) return before as (Buffer | string)[];
  const asked = Date.now();
  let end = asked + limits.totalMs;
  const draw = async () => {
    // What the time went on, for a page it did not suffice for.
    const late = Date.now() - asked > 1_000 ? BUSY : NO_TIME;
    // Another call may have drawn them while this one waited.
    const out = found();
    let run: Browser | null = null;
    try {
      for (const [i, shot] of shots.entries()) {
        // The same page may have hung earlier in this call.
        out[i] ??= hangs(hungKeys[i]!);
        if (out[i]) continue;
        let left = end - Date.now();
        if (left <= 0 || (!run && left < START_MIN_MS)) {
          out[i] = late;
          continue;
        }
        try {
          if (!run) {
            run = new Browser(browser, cdns);
            // Cut well short by the call's time, it is not the browser that was slow.
            await within(Math.min(left, limits.startMs), left < limits.startMs / 2 ? late : NOT_STARTED, Promise.race([run.ready, run.ended]));
            left = end - Date.now();
          }
          const { png, whole } = await within(Math.min(left, limits.pageMs), HUNG, Promise.race([drawPage(run, shot, cdns, limits.settleMs), run.ended]));
          // Without a font or an image that failed to come this time, or not yet done, it is worth another try.
          if (whole) remember(keys[i]!, png);
          else if (goesOn) keepForRetry(keys[i]!, png);
          out[i] = png;
        } catch (err) {
          out[i] = err instanceof BrowserError ? err.message : "the browser failed";
          // Whatever state it is in, the next page gets a new one.
          run?.close();
          run = null;
          if (err instanceof BrowserStopped) end = 0;
          // Hung for all of a page's time; with less, it may only have been late.
          if (out[i] === HUNG && left >= limits.pageMs) hung.set(hungKeys[i]!, Date.now() + HUNG_MS);
          else if (out[i] === HUNG) out[i] = late;
        }
      }
    } finally {
      run?.close();
    }
    return out as (Buffer | string)[];
  };
  const out = await oneAtATime(draw, limits.totalMs).catch((err: unknown) => {
    if (!(err instanceof BrowserBusy)) throw err;
    return found().map((f) => f ?? BUSY);
  });
  if (goesOn) {
    for (const key of keys) {
      const kept = partial.get(key);
      if (!kept) continue;
      if (out.some(outOfTime)) keepForRetry(key, kept.png);
      // All are there. A CDN may have failed or been slow just then: the next time they may be whole. Without one, they would be the same again.
      else if (cdns) drop(key);
    }
  }
  return out;
}

async function drawPage(run: Browser, shot: Shot, cdns: boolean, settleMs: number): Promise<{ png: Buffer; whole: boolean }> {
  const page = await run.open(PAGE_URL, shot, shotAnswer(shot.content, cdns));
  const settled = await settle(page, settleMs);
  const { data } = await page.send("Page.captureScreenshot", { ...(shot.jpeg ? { format: "jpeg", quality: 88 } : { format: "png" }), clip: { x: 0, y: 0, width: shot.width, height: shot.height, scale: shot.scale } });
  await page.close();
  return { png: Buffer.from(data, "base64"), whole: settled && !page.missed };
}
