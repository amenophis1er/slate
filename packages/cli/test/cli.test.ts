import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { start } from "@slate/server";
import { afterEach, describe, expect, it } from "vitest";
import { connectUpstream, createProxyServer, ensureServer, resolvePort, watchTools } from "../src/index.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  delete process.env.SLATE_HOME;
  delete process.env.SLATE_PORT;
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-cli-")));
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

async function serve(home: string, port: number) {
  const server = await start({ home, port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  cleanups.push(() => server.close());
  return server;
}

function text(result: unknown): any {
  return JSON.parse((result as { content: { text: string }[] }).content[0]!.text);
}

describe("stdio proxy", () => {
  it("forwards tools, resources and prompts and injects the process cwd", async () => {
    const home = tempDir();
    const port = await freePort();
    await serve(home, port);
    const root = tempDir();
    const repo = path.join(root, "app");
    mkdirSync(path.join(repo, ".git"), { recursive: true });

    const upstream = await connectUpstream(port, "test");
    cleanups.push(() => upstream.close());
    const proxy = createProxyServer(upstream, { cwd: repo, version: "test" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await proxy.connect(a);
    const client = new Client({ name: "some-agent", version: "0" });
    await client.connect(b);
    cleanups.push(() => client.close());

    expect(client.getInstructions()).toContain("slate");
    expect((await client.listTools()).tools).toHaveLength(53);

    await client.callTool({ name: "create_workspace", arguments: { name: "w", root_path: root } });
    const project = text(await client.callTool({ name: "create_project", arguments: { name: "app", path: "." } }));
    expect(project.path).toBe(repo);

    const item = text(await client.callTool({ name: "add_item", arguments: { title: "From the agent" } }));
    expect(item.project_id).toBe(project.id);
    const next = text(await client.callTool({ name: "get_next", arguments: {} }));
    expect(next).toMatchObject({ item: { id: item.id }, skipped_blocked: 0 });

    // The daemon is told which program moved it; a call without the name, as an older proxy sends, works as before.
    await client.callTool({ name: "move_item", arguments: { item_id: item.id, status: "in_motion" }, _meta: { theirs: 1 } });
    await upstream.callTool({ name: "move_item", arguments: { item_id: item.id, status: "to_test" } });
    const moves = (await (await fetch(`http://127.0.0.1:${port}/api/items/${item.id}/moves`)).json()) as { by: string; client: string | null }[];
    expect(moves.map((m) => [m.by, m.client])).toEqual([["agent", "some-agent"], ["agent", "some-agent"], ["agent", null]]);

    const elsewhere = await client.callTool({ name: "get_board", arguments: { cwd: tempDir() } });
    expect(elsewhere.isError).toBe(true);
    expect(text(elsewhere).error.code).toBe("no_context");

    const board = await client.readResource({ uri: `slate://project/${project.id}` });
    expect((board.contents[0] as { text: string }).text).toContain("From the agent");
    expect((await client.listResourceTemplates()).resourceTemplates).toHaveLength(2);
    expect((await client.listPrompts()).prompts.map((p) => p.name).sort()).toEqual(["plan_phase", "status_report"]);
    const prompt = await client.getPrompt({ name: "plan_phase", arguments: { project_id: project.id, milestone: "v1" } });
    expect(JSON.stringify(prompt.messages)).toContain("From the agent");

    // A wait the agent gives up is given up there too, and takes no wake-up from the item.
    const url = `http://127.0.0.1:${port}/api/items/${item.id}`;
    const send = (method: string, route: string, body: unknown) => fetch(`${url}${route}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await send("PUT", "/wakes", { wakes: 2 });
    const cut = new AbortController();
    const waits = client.callTool({ name: "wait_for_item", arguments: { item_id: item.id, seconds: 30 } }, undefined, { signal: cut.signal });
    await new Promise((r) => setTimeout(r, 200));
    cut.abort();
    await expect(waits).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 200));
    const handoff = { kind: "handoff", handoff: { done: "a", left: "b" } };
    await send("POST", "/messages", handoff);
    expect(((await (await fetch(`${url}/messages`)).json()) as { wakes: number }).wakes).toBe(2);
    const heard = client.callTool({ name: "wait_for_item", arguments: { item_id: item.id, seconds: 30 } });
    await new Promise((r) => setTimeout(r, 200));
    await send("POST", "/messages", handoff);
    expect(text(await heard)).toMatchObject({ arrived: [{ kind: "handoff" }], wakes: 1 });
  });
});

describe("the client's name", () => {
  it("is cut before it is sent, however long, and left out when there is none", async () => {
    const sent: unknown[] = [];
    const upstream = { callTool: async (params: { _meta?: Record<string, unknown> }) => (sent.push(params._meta), { content: [] }), getServerVersion: () => undefined, getServerCapabilities: () => ({ tools: {}, resources: {}, prompts: {} }), getInstructions: () => undefined };
    for (const name of ["x".repeat(8 * 1024 * 1024), " \n"]) {
      const proxy = createProxyServer(upstream as never, { cwd: "/", version: "test" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await proxy.connect(a);
      const client = new Client({ name, version: "0" });
      await client.connect(b);
      cleanups.push(() => client.close());
      await client.callTool({ name: "get_board", arguments: {} });
    }
    expect(sent).toEqual([{ "slateboard/client": "x".repeat(100) }, undefined]);
  });
});

describe("the proxy's tool list", () => {
  it("is said to have changed when the daemon's tools change, so a running agent session asks again", async () => {
    const { ToolListChangedNotificationSchema } = await import("@modelcontextprotocol/sdk/types.js");
    let tools = [{ name: "a", inputSchema: { type: "object" as const } }];
    const upstream = { listTools: async () => ({ tools }) };
    const proxy = createProxyServer({ ...upstream, getServerVersion: () => undefined, getServerCapabilities: () => ({ tools: {}, resources: {}, prompts: {} }), getInstructions: () => undefined } as never, { cwd: "/", version: "test" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await proxy.connect(a);
    const client = new Client({ name: "agent", version: "0" });
    let told = 0;
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      told++;
    });
    await client.connect(b);
    cleanups.push(() => client.close());
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(true);

    const stop = watchTools(proxy, upstream, 20);
    cleanups.push(stop);
    await new Promise((r) => setTimeout(r, 80));
    expect(told).toBe(0);
    tools = [...tools, { name: "b", inputSchema: { type: "object" as const } }];
    await expect.poll(() => told, { timeout: 2000 }).toBe(1);
    await new Promise((r) => setTimeout(r, 80));
    expect(told).toBe(1);
  });
});

describe("ensureServer", () => {
  it("does nothing when a server is healthy", async () => {
    const home = tempDir();
    const port = await freePort();
    await serve(home, port);
    let launched = 0;
    await ensureServer(port, async () => {
      launched++;
    });
    expect(launched).toBe(0);
  });

  it("launches a server when none answers, then waits for health", async () => {
    const home = tempDir();
    const port = await freePort();
    let launched = 0;
    await ensureServer(port, async (p) => {
      launched++;
      setTimeout(() => void serve(home, p), 200);
    });
    expect(launched).toBe(1);
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
  });

  it("fails when the launched server never becomes healthy", async () => {
    const port = await freePort();
    await expect(ensureServer(port, async () => {}, 300)).rejects.toThrow(/did not become healthy/);
  });
});

describe("resolvePort", () => {
  it("prefers the flag, then a live lock, then SLATE_PORT, then 4848", () => {
    const home = tempDir();
    process.env.SLATE_HOME = home;
    expect(resolvePort()).toBe(4848);
    process.env.SLATE_PORT = "5000";
    expect(resolvePort()).toBe(5000);
    writeFileSync(path.join(home, "server.lock"), JSON.stringify({ pid: process.pid, port: 6000 }));
    expect(resolvePort()).toBe(6000);
    expect(resolvePort("7000")).toBe(7000);
    writeFileSync(path.join(home, "server.lock"), JSON.stringify({ pid: 2 ** 22 + 999, port: 6000 }));
    expect(resolvePort()).toBe(5000);
    expect(() => resolvePort("nope")).toThrow(/invalid port/);
  });
});
