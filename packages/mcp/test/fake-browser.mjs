#!/usr/bin/env node
// Stands in for a browser over the DevTools pipe: what it does with a page is said in the page's text.
import { spawn } from "node:child_process";
import { appendFileSync, createReadStream, writeSync } from "node:fs";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
const log = (entry) => appendFileSync(process.env.FAKE_BROWSER_LOG, `${JSON.stringify(entry)}\n`);
// A helper, as browsers have many: it must not outlive the browser.
const helper = spawn("sleep", ["60"], { stdio: "ignore" });
log({ launched: process.pid, helper: helper.pid, args: process.argv.slice(2) });

const say = (message) => writeSync(4, `${JSON.stringify(message)}\0`);
let page = "";
function answer({ id, method, params, sessionId }) {
  const reply = (result) => say({ id, result, sessionId });
  switch (method) {
    case "Browser.setDownloadBehavior":
      log({ downloads: params.behavior });
      return reply({});
    case "Target.createTarget":
      say({ method: "Target.attachedToTarget", params: { sessionId: "s", targetInfo: { targetId: "t", type: "page" }, waitingForDebugger: true } });
      return reply({ targetId: "t" });
    case "Page.navigate":
      reply({});
      return say({ sessionId, method: "Fetch.requestPaused", params: { requestId: "r", resourceType: "Document", request: { url: params.url } } });
    case "Fetch.fulfillRequest":
      page = Buffer.from(params.body, "base64").toString("utf8");
      reply({});
      if (page.includes("CRASH")) process.exit(1);
      if (page.includes("REFUSED BY POLICY")) say({ sessionId, method: "Network.loadingFailed", params: { errorText: "net::ERR_BLOCKED_BY_CSP" } });
      if (page.includes("MISSES")) say({ sessionId, method: "Network.loadingFailed", params: {} });
      if (!page.includes("NEVER LOADS")) say({ sessionId, method: "Page.loadEventFired", params: {} });
      return;
    case "Fetch.failRequest":
      log({ refused: params.requestId });
      return reply({});
    case "Page.getFrameTree":
      return reply({ frameTree: { frame: { id: "f" } } });
    case "Page.captureScreenshot":
      if (page.includes("HANGS")) return;
      log({ drew: page });
      return reply({ data: PNG });
    case "Runtime.evaluate":
      return reply({ result: {} });
    case "Page.printToPDF":
      log({ printed: params });
      return reply({ data: Buffer.from("%PDF-1.4 fake").toString("base64") });
    default:
      return reply({});
  }
}

// The first start on a machine can be slow.
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_BROWSER_START_MS ?? 0)));
let rest = "";
createReadStream(null, { fd: 3 })
  .on("data", (chunk) => {
    const parts = (rest + chunk).split("\0");
    rest = parts.pop();
    for (const part of parts) answer(JSON.parse(part));
  })
  .on("end", () => process.exit(0));
