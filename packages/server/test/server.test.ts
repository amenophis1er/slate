import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Store, createServices, loadMigrations } from "@slate/core";
import { afterEach, describe, expect, it } from "vitest";
import { type RunningServer, createApp, lockPath, readLock, start } from "../src/index.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-server-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

async function started(home: string, port: number): Promise<RunningServer> {
  const result = await start({ home, port, version: "9.9.9" });
  if (result.status !== "started") throw new Error("expected a fresh server");
  cleanups.push(() => result.close());
  return result;
}

describe("app", () => {
  const store = Store.open({ memory: true });
  const app = createApp({ services: createServices(store), port: 4848, version: "1.0.0" });

  it("serves /health for our own host", async () => {
    for (const host of ["127.0.0.1:4848", "localhost:4848"]) {
      const res = await app.request("/health", { headers: { host } });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, version: "1.0.0", schemaVersion: loadMigrations().at(-1)!.version, pid: process.pid });
    }
  });

  it("says which browser draws HTML frames, as soon as it is there", async () => {
    const health = async () => (await (await app.request("/api/health", { headers: { host: "localhost:4848" } })).json()) as { browser: unknown; browserSetTo: string | null };
    const browser = async () => (await health()).browser;
    const before = process.env.SLATE_BROWSER;
    cleanups.push(() => void (process.env.SLATE_BROWSER = before));
    expect(await browser()).toBeNull();
    // One is set for these tests, and is not there.
    expect((await health()).browserSetTo).toBe(before);
    process.env.SLATE_BROWSER = process.execPath;
    expect(await browser()).toEqual({ name: path.basename(process.execPath), path: process.execPath });
  });

  it("rejects foreign hosts and origins with 403 and no CORS headers", async () => {
    const cases: Record<string, string>[] = [
      { host: "evil.com" },
      { host: "127.0.0.1:9999" },
      { host: "127.0.0.1:4848", origin: "http://evil.com" },
      // What a sandboxed frame sends: an HTML artifact's page, whose origin is opaque.
      { host: "127.0.0.1:4848", origin: "null" },
      { host: "127.0.0.1:4848", origin: "http://localhost:5173" },
      {},
    ];
    for (const headers of cases) {
      const res = await app.request("/health", { headers });
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
    const mcp = await app.request("/mcp", { method: "POST", headers: { host: "evil.com", "content-type": "application/json" }, body: "{}" });
    expect(mcp.status).toBe(403);
    const same = await app.request("/health", { headers: { host: "localhost:4848", origin: "http://localhost:4848" } });
    expect(same.status).toBe(200);
  });
});

describe("start", () => {
  it("serves MCP over streamable HTTP against a real database and writes the lock", async () => {
    const home = tempDir();
    const port = await freePort();
    const server = await started(home, port);
    expect(server.url).toBe(`http://127.0.0.1:${port}`);
    expect(readLock(home)).toMatchObject({ pid: process.pid, port });

    const health = await (await fetch(`${server.url}/health`)).json();
    expect(health).toMatchObject({ ok: true, version: "9.9.9" });

    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
    const root = tempDir();
    const created = await client.callTool({ name: "create_workspace", arguments: { name: "w", root_path: root } });
    expect(created.isError).toBeFalsy();
    const listed = await client.callTool({ name: "list_workspaces", arguments: {} });
    expect(JSON.parse((listed.content as { text: string }[])[0]!.text)).toEqual([expect.objectContaining({ name: "w", project_count: 0 })]);
    await client.close();

    await server.close();
    expect(existsSync(lockPath(home))).toBe(false);
    expect(existsSync(path.join(home, "slate.db"))).toBe(true);
  });

  it("a second start reports the live server instead of starting", async () => {
    const home = tempDir();
    const port = await freePort();
    writeFileSync(lockPath(home), JSON.stringify({ pid: process.ppid, port, startedAt: "x" }));
    const second = await start({ home, port: port + 1 });
    expect(second).toEqual({ status: "running", url: `http://127.0.0.1:${port}`, port, pid: process.ppid });
  });

  it("replaces a stale lock", async () => {
    const home = tempDir();
    const port = await freePort();
    writeFileSync(lockPath(home), JSON.stringify({ pid: 2 ** 22 + 12345, port: 1, startedAt: "x" }));
    await started(home, port);
    expect(readLock(home)).toMatchObject({ pid: process.pid, port });
  });

  it("replaces an unreadable lock", async () => {
    const home = tempDir();
    writeFileSync(lockPath(home), "garbage");
    await started(home, await freePort());
    expect(readLock(home)?.pid).toBe(process.pid);
  });

  it("fails clearly on a port held by a foreign process and releases the lock", async () => {
    const home = tempDir();
    const blocker = net.createServer();
    const port = await new Promise<number>((resolve) => blocker.listen(0, "127.0.0.1", () => resolve((blocker.address() as net.AddressInfo).port)));
    cleanups.push(() => new Promise((r) => blocker.close(r)));
    await expect(start({ home, port })).rejects.toThrow(`port ${port} is already in use by another process; pass --port`);
    expect(existsSync(lockPath(home))).toBe(false);
  });
});

describe("mcp endpoint", () => {
  it("answers GET and DELETE with 405 since the endpoint is stateless", async () => {
    const store = Store.open({ memory: true });
    const app = createApp({ services: createServices(store), port: 4848, version: "1.0.0" });
    for (const method of ["GET", "DELETE"]) {
      const res = await app.request("/mcp", { method, headers: { host: "127.0.0.1:4848", accept: "text/event-stream" } });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
    store.close();
  });
});

describe("/api/agents", () => {
  const services = createServices(Store.open({ memory: true }));
  type Agents = { tools: { name: string }[]; prompts: { name: string; args: string[] }[]; claude: { plugin: boolean; mcp: boolean } };
  const get = async (home: string) => (await (await createApp({ services, port: 4848, version: "1.0.0", home }).request("/api/agents", { headers: { host: "127.0.0.1:4848" } })).json()) as Agents;

  it("lists the MCP server's tools and prompts, marking which only read and which delete", async () => {
    const body = await get(tempDir());
    expect(body.tools.length).toBeGreaterThan(30);
    expect(body.tools).toContainEqual(expect.objectContaining({ name: "get_board", readOnly: true, destructive: false }));
    expect(body.tools).toContainEqual(expect.objectContaining({ name: "delete_item", destructive: true }));
    expect(body.prompts.map((p) => p.name)).toEqual(["plan_phase", "status_report"]);
    expect(body.prompts[0]!.args).toEqual(["project_id", "milestone"]);
  });

  it("says whether Claude Code has the plugin, or slate added by hand, from its own files", async () => {
    const home = tempDir();
    expect((await get(home)).claude).toEqual({ plugin: false, mcp: false });
    writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { slate: { command: "slate", args: ["mcp"] } } }));
    expect((await get(home)).claude).toEqual({ plugin: false, mcp: true });
    mkdirSync(path.join(home, ".claude", "plugins"), { recursive: true });
    writeFileSync(path.join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "slate@slate": [{}] } }));
    expect((await get(home)).claude).toEqual({ plugin: true, mcp: true });
    writeFileSync(path.join(home, ".claude.json"), "not json");
    expect((await get(home)).claude).toEqual({ plugin: true, mcp: false });
  });
});
