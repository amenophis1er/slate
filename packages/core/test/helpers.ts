import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { RoadboardError, type RoadboardEvent, Store, createServices, type ServiceOptions } from "../src/index.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

export function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "roadboard-test-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function mkdirs(...parts: string[]): string {
  const dir = path.join(...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function write(file: string, content: string | Buffer): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

export function gitRepo(dir: string): string {
  mkdirs(dir, ".git");
  return dir;
}

export function setup(options: ServiceOptions = {}) {
  const store = Store.open({ memory: true });
  cleanups.push(() => store.close());
  const services = createServices(store, options);
  const events: RoadboardEvent[] = [];
  services.events.subscribe((e) => events.push(e));
  const root = tempDir();
  const workspace = services.workspaces.create({ name: "personal", rootPath: root });
  const projectPath = gitRepo(mkdirs(root, "app"));
  const project = services.projects.create({ name: "app", path: projectPath });
  events.length = 0;
  const add = (title: string, extra: Record<string, unknown> = {}) => services.items.create({ projectId: project.id, title, ...extra });
  const titles = (status: string) =>
    services.items.board({ projectId: project.id, includeDone: true }).columns.find((c) => c.key === status)!.items.map((i) => i.title);
  return { store, services, events, root, workspace, project, add, titles };
}

export function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof RoadboardError) return err.code;
    throw err;
  }
  return undefined;
}

export function errorOf(fn: () => unknown): RoadboardError {
  try {
    fn();
  } catch (err) {
    if (err instanceof RoadboardError) return err;
    throw err;
  }
  throw new Error("expected a RoadboardError");
}
