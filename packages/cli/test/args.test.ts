import { describe, expect, it } from "vitest";
import { UsageError, parseCommand } from "../src/args.js";

describe("parseCommand", () => {
  it("--project names a project in place of the cwd's, but not beside --all-projects or --personal", () => {
    for (const argv of [["add", "x"], ["ls"], ["next"], ["search", "x"], ["artifact", "ls"], ["artifact", "create", "x", "-"], ["import", "f"]]) {
      expect(parseCommand([...argv, "--project", "TRP"])).toMatchObject({ project: "TRP" });
      expect(parseCommand(argv)).not.toHaveProperty("project");
      expect(() => parseCommand([...argv, "--project", " "])).toThrow(/--project cannot be empty/);
    }
    expect(parseCommand(["artifact", "ls", "--project", "TRP", "--item", "2"])).toMatchObject({ project: "TRP", item: "2" });
    expect(() => parseCommand(["search", "x", "--project", "TRP", "--all-projects"])).toThrow(UsageError);
    expect(() => parseCommand(["artifact", "ls", "--project", "TRP", "--personal"])).toThrow(/--project and --personal cannot be combined/);
    expect(() => parseCommand(["artifact", "create", "x", "-", "--project", "TRP", "--personal"])).toThrow(UsageError);
  });

  it("bare slate starts in the foreground and opens the browser", () => {
    expect(parseCommand([])).toEqual({ name: "start", daemon: false, service: false, open: true });
  });

  it("parses start flags", () => {
    expect(parseCommand(["start"])).toEqual({ name: "start", daemon: false, service: false, open: false });
    expect(parseCommand(["start", "--daemon", "--port", "5000"])).toEqual({ name: "start", daemon: true, service: false, open: false, port: "5000" });
    expect(parseCommand(["start", "--service"])).toMatchObject({ service: true, daemon: false, open: false });
    expect(() => parseCommand(["start", "--daemon", "--service"])).toThrow(UsageError);
    expect(() => parseCommand(["start", "--detach"])).toThrow(/Unknown option '--detach'.*usage: slate start/);
    expect(parseCommand(["start", "SLT-42"])).toEqual({ name: "start-item", item: "SLT-42" });
    expect(parseCommand(["start", "42", "--port", "5000"])).toEqual({ name: "start-item", item: "42", port: "5000" });
    expect(() => parseCommand(["start", "42", "--daemon"])).toThrow(/takes no --daemon/);
    expect(() => parseCommand(["start", "1", "2"])).toThrow(UsageError);
    expect(parseCommand(["current"])).toEqual({ name: "current" });
    expect(parseCommand(["hooks", "install"])).toEqual({ name: "hooks", action: "install" });
    expect(parseCommand(["ls", "--all", "--status", "planned"])).toEqual({ name: "ls", all: true, status: "planned" });
    for (const flag of ["--status", "--milestone"]) expect(() => parseCommand(["ls", flag, ""])).toThrow(`${flag} cannot be empty`);
    expect(parseCommand(["show"])).toEqual({ name: "show" });
    expect(parseCommand(["show", "SLT-3"])).toEqual({ name: "show", item: "SLT-3" });
    expect(parseCommand(["mv", "42", "in_motion", "--top"])).toEqual({ name: "mv", item: "42", column: "in_motion", top: true });
    expect(() => parseCommand(["mv", "42"])).toThrow(/usage: slate mv/);
    expect(parseCommand(["done", "--commit", "HEAD"])).toEqual({ name: "done", commit: "HEAD" });
    expect(parseCommand(["done", "SLT-1"])).toEqual({ name: "done", item: "SLT-1" });
    expect(parseCommand(["hooks", "status"])).toEqual({ name: "hooks", action: "status" });
    expect(() => parseCommand(["hooks"])).toThrow(/usage: slate hooks/);
    expect(() => parseCommand(["hooks", "install", "extra"])).toThrow(UsageError);
    expect(parseCommand(["hooks", "install", "--require", "--shipped-check"])).toEqual({ name: "hooks", action: "install", require: true, shippedCheck: true });
    expect(parseCommand(["hooks", "check", ".git/COMMIT_EDITMSG", "--port", "5000"])).toEqual({ name: "hooks", action: "check", file: ".git/COMMIT_EDITMSG", port: "5000" });
    expect(() => parseCommand(["hooks", "check"])).toThrow(/usage: slate hooks/);
    expect(() => parseCommand(["hooks", "status", "--require"])).toThrow(UsageError);
    expect(parseCommand(["shipped"])).toEqual({ name: "shipped", check: false, dryRun: false });
    expect(parseCommand(["shipped", "v1.2.0", "--since", "v1.1.0", "--dry-run"])).toEqual({ name: "shipped", ref: "v1.2.0", since: "v1.1.0", check: false, dryRun: true });
    expect(parseCommand(["shipped", "--check", "--port", "5000"])).toEqual({ name: "shipped", check: true, dryRun: false, port: "5000" });
    expect(() => parseCommand(["shipped", "--check", "--dry-run"])).toThrow(/cannot be combined/);
    expect(() => parseCommand(["shipped", "a", "b"])).toThrow(/usage: slate shipped/);
  });

  it("parses lifecycle, doctor and upgrade", () => {
    expect(parseCommand(["stop"])).toEqual({ name: "stop" });
    expect(parseCommand(["restart", "--port", "4900"])).toEqual({ name: "restart", port: "4900" });
    expect(parseCommand(["status"])).toEqual({ name: "status" });
    expect(parseCommand(["doctor"])).toEqual({ name: "doctor" });
    expect(parseCommand(["upgrade"])).toEqual({ name: "upgrade", check: false });
    expect(parseCommand(["upgrade", "--check"])).toEqual({ name: "upgrade", check: true });
    expect(() => parseCommand(["stop", "now"])).toThrow(/usage: slate stop/);
  });

  it("parses service actions; only install takes a port", () => {
    for (const action of ["install", "uninstall", "start", "stop", "restart", "status"]) {
      expect(parseCommand(["service", action])).toEqual({ name: "service", action });
    }
    expect(parseCommand(["service", "install", "--port", "4871"])).toEqual({ name: "service", action: "install", port: "4871" });
    expect(() => parseCommand(["service"])).toThrow(/usage: slate service install\|uninstall/);
    expect(() => parseCommand(["service", "enable"])).toThrow(UsageError);
    expect(() => parseCommand(["service", "stop", "--port", "1"])).toThrow(UsageError);
  });

  it("parses ws, add, next and export", () => {
    expect(parseCommand(["project", "path", "CR"])).toEqual({ name: "project-path", project: "CR", dir: "." });
    expect(parseCommand(["project", "path", "CR", "../new"])).toEqual({ name: "project-path", project: "CR", dir: "../new" });
    expect(() => parseCommand(["project", "path"])).toThrow(/usage: slate project path <project> \[<folder>\]/);
    expect(parseCommand(["project", "add", "Trip"])).toEqual({ name: "project-add", project: "Trip" });
    expect(parseCommand(["project", "add", "app", "--path", ".", "--workspace", "home"])).toEqual({ name: "project-add", project: "app", path: ".", workspace: "home" });
    expect(() => parseCommand(["project", "add"])).toThrow(/usage: slate project add <name>/);
    expect(() => parseCommand(["project", "add", "Trip", "--path", ""])).toThrow(/--path needs a folder/);
    expect(parseCommand(["project", "pin"])).toEqual({ name: "project-pin" });
    expect(parseCommand(["project", "pin", "CR", "--at", "2"])).toEqual({ name: "project-pin", project: "CR", at: 2 });
    for (const at of ["0", "-1", "x", ""]) expect(() => parseCommand(["project", "pin", "CR", `--at=${at}`])).toThrow(/--at is a place in the list, from 1/);
    expect(parseCommand(["project", "unpin", "CR"])).toEqual({ name: "project-unpin", project: "CR" });
    expect(parseCommand(["project", "pins", "--json"])).toEqual({ name: "project-pins", json: true });
    expect(() => parseCommand(["project", "pins", "CR"])).toThrow(UsageError);
    expect(parseCommand(["ws", "path", "crm"])).toEqual({ name: "ws-path", workspace: "crm", dir: "." });
    expect(parseCommand(["ws", "path", "crm", "~/x"])).toEqual({ name: "ws-path", workspace: "crm", dir: "~/x" });
    expect(parseCommand(["ws", "add", "home", "~/code"])).toEqual({ name: "ws-add", workspace: "home", path: "~/code" });
    expect(parseCommand(["ws", "scan", "home", "--register"])).toEqual({ name: "ws-scan", workspace: "home", register: true });
    expect(() => parseCommand(["ws", "add", "home"])).toThrow(/usage: slate ws add <name> <path>/);
    expect(() => parseCommand(["ws", "drop", "home"])).toThrow(UsageError);
    expect(parseCommand(["add", "Ship it", "--status", "planned", "--milestone", "v1", "--blocked-by", "a", "--blocked-by", "b"])).toEqual({
      name: "add",
      title: "Ship it",
      status: "planned",
      milestone: "v1",
      blockedBy: ["a", "b"],
    });
    expect(parseCommand(["add", "Plain"])).toEqual({ name: "add", title: "Plain", blockedBy: [] });
    expect(() => parseCommand(["add"])).toThrow(/usage: slate add "title"/);
    expect(() => parseCommand(["add", "  "])).toThrow(/cannot be empty/);
    expect(parseCommand(["scan", "todos"])).toEqual({ name: "scan-todos", add: false });
    expect(parseCommand(["scan", "todos", "--add", "--port", "4900"])).toEqual({ name: "scan-todos", add: true, port: "4900" });
    expect(() => parseCommand(["scan"])).toThrow(/usage: slate scan todos/);
    expect(() => parseCommand(["scan", "fixmes"])).toThrow(UsageError);
    expect(() => parseCommand(["scan", "todos", "src"])).toThrow(/usage: slate scan todos/);
    expect(parseCommand(["next"])).toEqual({ name: "next" });
    expect(parseCommand(["next", "--milestone", "v1"])).toEqual({ name: "next", milestone: "v1" });
    expect(parseCommand(["next", "--milestone", "none", "--port", "4900"])).toEqual({ name: "next", milestone: null, port: "4900" });
    expect(() => parseCommand(["next", "--milestone", " "])).toThrow(/--milestone none/);
    expect(() => parseCommand(["next", "--milestone"])).toThrow(/usage: slate next/);
    expect(parseCommand(["export"])).toEqual({ name: "export" });
    expect(parseCommand(["export", "app", "--port", "4900"])).toEqual({ name: "export", project: "app", port: "4900" });
    expect(() => parseCommand(["export", "a", "b"])).toThrow(UsageError);
    expect(parseCommand(["export", "-o", "docs/ROADMAP.md"])).toEqual({ name: "export", output: "docs/ROADMAP.md" });
    expect(parseCommand(["import", "docs/ROADMAP.md"])).toEqual({ name: "import", file: "docs/ROADMAP.md", dryRun: false, prune: false, force: false });
    expect(parseCommand(["import", "f.md", "--project", "app", "--dry-run", "--prune", "--force"])).toEqual({
      name: "import",
      file: "f.md",
      project: "app",
      dryRun: true,
      prune: true,
      force: true,
    });
    expect(() => parseCommand(["import"])).toThrow(UsageError);
  });

  it("parses issue", () => {
    expect(parseCommand(["issue", "It broke", "--project", "../lib", "--by", "cron", "--fingerprint", "x1", "--details", "d"])).toEqual({
      name: "issue", title: "It broke", project: "../lib", by: "cron", fingerprint: "x1", details: "d",
    });
    expect(() => parseCommand(["issue"])).toThrow(/usage: slate issue "title"/);
    expect(() => parseCommand(["issue", "x", "--by", ""])).toThrow(/--by cannot be empty/);
  });

  it("parses threads", () => {
    expect(parseCommand(["thread"])).toEqual({ name: "thread" });
    expect(parseCommand(["thread", "SLT-4", "--json"])).toEqual({ name: "thread", item: "SLT-4", json: true });
    expect(parseCommand(["thread", "note", "Slow parser"])).toEqual({ name: "thread-post", kind: "note", text: "Slow parser" });
    expect(parseCommand(["thread", "ask", "4", "-", "--agent", "--by", "me"])).toEqual({ name: "thread-post", kind: "question", item: "4", text: "-", to: "agent", by: "me" });
    expect(parseCommand(["thread", "handoff", "--done", "a", "--left", "b", "--watch-out", "c"])).toEqual({ name: "thread-post", kind: "handoff", done: "a", left: "b", watchOut: "c" });
    expect(parseCommand(["thread", "resolve", "M3", "CSV"])).toEqual({ name: "thread-resolve", message: "M3", answer: "CSV" });
    expect(parseCommand(["thread", "resolve", "M3"])).toEqual({ name: "thread-resolve", message: "M3" });
    expect(parseCommand(["thread", "rm", "SLT-M3"])).toEqual({ name: "thread-rm", message: "SLT-M3" });
    expect(parseCommand(["questions", "--json"])).toEqual({ name: "questions", json: true });
    expect(parseCommand(["questions", "--workspace", "acme"])).toEqual({ name: "questions", workspace: "acme" });
    expect(parseCommand(["questions", "--project", "SLT"])).toEqual({ name: "questions", project: "SLT" });
    expect(parseCommand(["thread", "--project", "SLT", "--json"])).toEqual({ name: "thread", project: "SLT", json: true });
    // With the project named, what is left is the text, whatever it looks like.
    expect(parseCommand(["thread", "note", "--project", "SLT", "SLT-4"])).toEqual({ name: "thread-post", kind: "note", project: "SLT", text: "SLT-4" });
    expect(parseCommand(["thread", "ask", "42", "--project", "SLT", "--agent"])).toEqual({ name: "thread-post", kind: "question", project: "SLT", text: "42", to: "agent" });
    for (const wrong of [["4", "--project", "SLT"], ["note", "4", "x", "--project", "SLT"], ["note", "--project", "SLT"], ["note", "x", "--project", ""], ["handoff", "--done", "a", "--left", "b", "--project", "SLT"]]) {
      expect(() => parseCommand(["thread", ...wrong]), wrong.join(" ")).toThrow(UsageError);
    }
    // An item alone is a text that was forgotten.
    for (const wrong of [["note"], ["note", "SLT-4"], ["ask", "4"], ["note", "4", " "], ["note", "a", "--agent"], ["handoff", "--done", "a"], ["resolve"], ["resolve", "M3", ""], ["rm"], ["a", "b"]]) {
      expect(() => parseCommand(["thread", ...wrong]), wrong.join(" ")).toThrow(UsageError);
    }
  });

  it("reads slate review and its commands", () => {
    expect(parseCommand(["review"])).toEqual({ name: "review" });
    expect(parseCommand(["review", "SLT-4", "--all", "--json"])).toEqual({ name: "review", item: "SLT-4", all: true, json: true });
    expect(parseCommand(["review", "show", "R2", "--as", "R1"])).toEqual({ name: "review-show", review: "R2", as: "R1" });
    expect(parseCommand(["review", "start", "4", "--by", "Codex", "--pr", "12"])).toEqual({ name: "review-start", item: "4", by: "Codex", pr: "12" });
    expect(parseCommand(["review", "file", "r12", "--changes", "--finding", "HIGH src/a b.ts:12 - Loses - the last row", "--finding", "low - Slow", "--finding", "medium a.ts - x"])).toEqual({
      name: "review-file",
      review: "r12",
      verdict: "changes",
      findings: [{ severity: "high", file: "src/a b.ts", line: 12, text: "Loses - the last row" }, { severity: "low", text: "Slow" }, { severity: "medium", file: "a.ts", text: "x" }],
    });
    expect(parseCommand(["review", "file", "SLT-4", "--clear", "--by", "Codex", "--findings", "-"])).toEqual({ name: "review-file", item: "SLT-4", verdict: "clear", findings: [], findingsFile: "-", by: "Codex" });
    expect(parseCommand(["review", "fixed", "R1.1", "R1.2", "--commit", "HEAD"])).toEqual({ name: "review-settle", findings: ["R1.1", "R1.2"], state: "fixed", commit: "HEAD" });
    expect(parseCommand(["review", "duplicate", "R1.1", "--of", "R2.1"])).toEqual({ name: "review-settle", findings: ["R1.1"], state: "duplicate", of: "R2.1" });
    expect(parseCommand(["review", "reopen", "R1.1"])).toEqual({ name: "review-settle", findings: ["R1.1"], state: "open" });
    for (const wrong of [["file"], ["file", "--clear", "--changes"], ["file", "--changes", "--finding", "bad"], ["file", "R1", "--clear", "--by", "x"], ["file", "--clear", "--summary", "-", "--findings", "-"], ["fixed"], ["declined", "R1.1"], ["duplicate", "R1.1"], ["reopen", "R1.1", "--reason", "x"], ["rm"]]) {
      expect(() => parseCommand(["review", ...wrong]), wrong.join(" ")).toThrow(UsageError);
    }
  });

  it("parses issues", () => {
    expect(parseCommand(["issues"])).toEqual({ name: "issues-ls", state: "open" });
    expect(parseCommand(["issues", "--all", "--project", "../lib", "--json"])).toEqual({ name: "issues-ls", state: "all", project: "../lib", json: true });
    expect(parseCommand(["issues", "ls", "--closed"])).toEqual({ name: "issues-ls", state: "closed" });
    expect(parseCommand(["issues", "show", "I3", "--json"])).toEqual({ name: "issues-show", issue: "I3", json: true });
    expect(parseCommand(["issues", "accept", "I3", "--status", "Planned", "--top"])).toEqual({ name: "issues-decide", action: "accept", issue: "I3", status: "Planned", top: true });
    expect(parseCommand(["issues", "accept", "I3", "--after", "4", "--port", "5000"])).toEqual({ name: "issues-decide", action: "accept", issue: "I3", after: "4", port: "5000" });
    expect(parseCommand(["issues", "duplicate", "I3", "42"])).toEqual({ name: "issues-decide", action: "duplicate", issue: "I3", item: "42" });
    expect(parseCommand(["issues", "list"])).toEqual({ name: "issues-ls", state: "open" });
    expect(parseCommand(["issues", "dismiss", "I3", "--json"])).toEqual({ name: "issues-decide", action: "dismiss", issue: "I3", json: true });
    expect(parseCommand(["issues", "reopen", "I3"])).toEqual({ name: "issues-decide", action: "reopen", issue: "I3" });
    expect(parseCommand(["issues", "dismiss", "I3", "I4", "--json"])).toEqual({ name: "issues-decide-many", action: "dismiss", issues: ["I3", "I4"], json: true });
    expect(parseCommand(["issues", "dismiss", "--reporter", "cron", "--project", "../lib"])).toEqual({ name: "issues-decide-many", action: "dismiss", reporter: "cron", project: "../lib" });
    expect(parseCommand(["issues", "reopen", "I3", "I4"])).toEqual({ name: "issues-decide-many", action: "reopen", issues: ["I3", "I4"] });
    for (const [args, message] of [
      [["issues", "--all", "--closed"], /cannot be combined/],
      [["issues", "accept", "I3", "--top", "--before", "4"], /pass one of --top/],
      [["issues", "duplicate", "I3"], /usage: slate issues duplicate <issue> <item>/],
      [["issues", "dismiss"], /usage: slate issues dismiss/],
      [["issues", "dismiss", "I3", "--reporter", "cron"], /usage: slate issues dismiss/],
      [["issues", "dismiss", "I3", "--project", "lib"], /--project goes with --reporter/],
      [["issues", "reopen", "--reporter", "cron"], /usage: slate issues reopen|Unknown option/],
      [["issues", "I3"], /slate issues show <issue>[^]*to file one: slate issue "title"/],
      [["issue", "ls"], /for the inbox: slate issues \[ls\]/],
      [["issue", "list"], /for the inbox: slate issues \[ls\]/],
      [["issue", "dismiss"], /for the inbox: slate issues dismiss/],
    ] as const) {
      expect(() => parseCommand([...args])).toThrow(UsageError);
      expect(() => parseCommand([...args])).toThrow(message);
    }
  });

  it("knows version and help, rejects unknown commands", () => {
    expect(parseCommand(["--version"])).toEqual({ name: "version" });
    expect(parseCommand(["-h"])).toEqual({ name: "help" });
    expect(() => parseCommand(["deploy"])).toThrow(/unknown command: deploy/);
  });
});

describe("slate site push", () => {
  it("takes a folder, and where to put it", () => {
    expect(parseCommand(["site", "push", "dist"])).toEqual({ name: "site-push", dir: "dist", personal: false });
    expect(parseCommand(["site", "push", "dist", "--to", "ME-A9", "--title", "App", "--entry", "home.html"])).toEqual({ name: "site-push", dir: "dist", to: "ME-A9", title: "App", entry: "home.html", personal: false });
    expect(parseCommand(["site", "push", "out", "--personal"])).toMatchObject({ personal: true });
    expect(() => parseCommand(["site", "push"])).toThrow(UsageError);
    expect(() => parseCommand(["site", "pull", "x"])).toThrow(UsageError);
    expect(() => parseCommand(["site", "push", "x", "--to", "A", "--personal"])).toThrow(/cannot be combined/);
  });

  it("parses artifact export: a PDF by its flag or by the file's name", () => {
    expect(parseCommand(["artifact", "export", "A3"])).toEqual({ name: "artifact-export", artifact: "A3", pdf: false, chosen: false, force: false });
    expect(parseCommand(["artifact", "export", "A3", "-o", "board.pdf", "--chosen", "--revision", "2", "--force"])).toEqual({ name: "artifact-export", artifact: "A3", output: "board.pdf", pdf: true, chosen: true, revision: 2, force: true });
    expect(() => parseCommand(["artifact", "export", "A3", "--chosen"])).toThrow(/--chosen is for a design's PDF/);
    expect(() => parseCommand(["artifact", "export"])).toThrow(UsageError);
  });
});
