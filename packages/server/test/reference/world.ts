import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAdaptorServer } from "@hono/node-server";
import { type Services, Store, createServices } from "@slate/core";
import type { Hono } from "hono";
import { createApp } from "../../src/index.js";

/** Where the reader's repositories are, in the examples. */
export const CODE = "/home/you/code";
export const ADDRESS = "127.0.0.1:4848";

const START = Date.parse("2026-03-02T09:00:00.000Z");

export interface World {
  services: Services;
  app: Hono;
  /** Shell variables the commands may use. */
  vars: Record<string, string>;
  /** Runs a command as it is written; what it prints, and the status the server answered. */
  run(command: string): Promise<{ status: number; out: string; type: string }>;
  /** Runs one that goes on until it is stopped, while `meanwhile` happens; what it printed up to `until`. */
  follow(command: string, meanwhile: () => unknown, until: RegExp): Promise<string>;
  close(): Promise<void>;
}

/** A slate of its own, on a port of its own, where the ids and times are the same each time, with two repositories to work in. */
export async function world(): Promise<World> {
  // A week begins at the machine's own midnight.
  process.env.TZ = "UTC";
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-reference-")));
  const code = path.join(dir, "code");
  let [minutes, ids] = [0, 0];
  const store = Store.open({ memory: true });
  const services = createServices(store, {
    now: () => new Date(START + minutes * 60_000).toISOString(),
    newId: () => createHash("sha256").update(String(ids++)).digest("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 10),
    projectsRoot: path.join(dir, "projects"),
    personalRoot: path.join(dir, "personal"),
  });

  const site = path.join(code, "website");
  mkdirSync(path.join(site, "src"), { recursive: true });
  mkdirSync(path.join(site, "docs", "architecture"), { recursive: true });
  mkdirSync(path.join(code, "app", ".git"), { recursive: true });
  mkdirSync(path.join(code, "tools", ".git"), { recursive: true });
  writeFileSync(path.join(code, "backup.sh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(path.join(site, "PLAN.md"), "# Plan\n\nSign in with a link sent by mail.\nNo passwords.\n");
  writeFileSync(path.join(site, "src", "login.ts"), "// TODO: say when the link is too old\nexport const login = () => true;\n");
  writeFileSync(path.join(site, "docs", "architecture", "system.md"), "# System\n\nThe website and its mail sender.\n");
  const at = { GIT_AUTHOR_DATE: "2026-03-01T10:00:00Z", GIT_COMMITTER_DATE: "2026-03-01T10:00:00Z", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: site, env: { ...process.env, ...at }, stdio: "pipe" });
  git("init", "-q", "-b", "main", "--object-format=sha1");
  git("add", "-A");
  git("commit", "-q", "-m", "Send the sign-in link\n\nslate: WEB-1");

  let app: Hono;
  /** Called once a request for the events is being answered: from then on, a change is heard. */
  let listens: () => void = () => {};
  const server = createAdaptorServer({
    fetch: async (req: Request, env: unknown) => {
      const res = await app.fetch(req, env as object);
      if (new URL(req.url).pathname.endsWith("/events")) listens();
      return res;
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  app = createApp({ services, port, version: "1.0.0", uiDir: dir, home: dir });

  const vars: Record<string, string> = {};
  const here = (text: string) => text.replaceAll(ADDRESS, `127.0.0.1:${port}`).replaceAll(CODE, code);
  const there = (text: string) => text.replaceAll(`127.0.0.1:${port}`, ADDRESS).replaceAll(code, CODE).replaceAll(dir, "/home/you/.slate");
  const env = () => ({ ...process.env, ...vars, NO_PROXY: "*" });

  return {
    services,
    vars,
    app,
    async run(command) {
      minutes += 5;
      const [out, notes] = await new Promise<string[]>((resolve, reject) => {
        // The status goes to stderr, out of the way of what the reader sees; the last request's is the one that counts.
        const script = `curl() { command curl -w '%{stderr}\\n%{http_code} %{content_type}\\n' "$@"; }\n${here(command)}`;
        const child = execFile("bash", ["-euc", script], { cwd: code, env: env(), timeout: 20_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) =>
          err ? reject(new Error(`${command}\n${stderr || err.message}`)) : resolve([stdout, stderr]),
        );
        child.stdin?.end();
      });
      const last = [...notes!.matchAll(/^(\d{3}) (.*)$/gm)].at(-1);
      if (!last) throw new Error(`${command}\nasked nothing: ${notes}`);
      return { status: Number(last[1]), out: there(out!), type: last[2]! };
    },
    async follow(command, meanwhile, until) {
      minutes += 5;
      const child = spawn("bash", ["-c", here(command)], { cwd: code, env: env(), stdio: ["ignore", "pipe", "ignore"], detached: true });
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`${command}\nprinted no ${until}, only: ${out}`)), 15_000);
          let out = "";
          listens = () => {
            listens = () => {};
            meanwhile();
          };
          child.stdout.on("data", (b) => {
            out += b;
            if (!until.test(out)) return;
            clearTimeout(timer);
            resolve(there(out).trim());
          });
        });
      } finally {
        process.kill(-child.pid!, "SIGTERM");
      }
    },
    async close() {
      server.close();
      if ("closeAllConnections" in server) server.closeAllConnections();
      services.prs.close();
      services.architecture.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
