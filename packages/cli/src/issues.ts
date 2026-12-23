import path from "node:path";
import type { FiledIssue, Project } from "@slate/core";
import { PROJECT_HINT, contextProject, label } from "./client.js";
import { api } from "./http.js";
import { baseUrl } from "./local.js";

export interface IssueOptions {
  title: string;
  details?: string;
  fingerprint?: string;
  /** Who reports it. */
  by: string;
  /** A key, name or id, or the path of a directory in the project. */
  project?: string;
}

async function target(port: number, cwd: string, ref?: string): Promise<Project> {
  const { expandHome, isPathRef } = await import("@slate/core");
  if (ref === undefined || !isPathRef(ref)) return contextProject(port, cwd, ref, PROJECT_HINT);
  return contextProject(port, path.resolve(cwd, expandHome(ref)));
}

/** Files a report in a project's inbox and says what became of it. The server took the control characters out of the title. */
export async function fileIssue(port: number, cwd: string, options: IssueOptions): Promise<string[]> {
  const project = await target(port, cwd, options.project);
  const issue = await api<FiledIssue>(port, "POST", `/projects/${encodeURIComponent(project.id)}/issues`, {
    title: options.title,
    reporter: options.by,
    cwd,
    ...(options.details ? { details: options.details } : {}),
    ...(options.fingerprint ? { fingerprint: options.fingerprint } : {}),
  });
  const name = label(issue);
  const link = project.key && issue.key ? [`  ${baseUrl(port)}/${project.key}/issues/${issue.key}`] : [];
  if (issue.outcome === "filed") return [`filed ${name} in ${project.name}: ${issue.title}`, ...link];
  const item = issue.item ? label(issue.item) : null;
  const now = {
    open: issue.outcome === "reopened" ? (item ? `open again, since ${item} was done` : "open again, since its item is gone") : "still open",
    accepted: `accepted as ${item}`,
    duplicate: `closed as a duplicate of ${item}`,
    dismissed: "dismissed, so it stays closed",
  }[issue.state];
  return [`counted ${name} in ${project.name}, reported ${issue.count} times, ${now}: ${issue.title}`, ...link];
}
