import path from "node:path";
import { invalid } from "../errors.js";
import { headCommit } from "../git.js";
import type { ProjectService } from "./projects.js";

/** The branch and commit checked out at `cwd`, when it is in the project: nothing elsewhere, or where it cannot be read. */
export async function checkedOut(projects: ProjectService, cwd: string, projectId: string): Promise<{ branch?: string; commit?: string }> {
  try {
    const { project, branch } = projects.resolve(cwd);
    if (project?.id !== projectId) return {};
    const commit = await headCommit(cwd);
    return { ...(branch ? { branch } : {}), ...(commit ? { commit } : {}) };
  } catch {
    return {};
  }
}

/** Refuses a relative directory: read against the server's own, it would name another project. */
export function absolute(cwd: string | undefined): void {
  if (cwd !== undefined && !path.isAbsolute(cwd)) throw invalid("cwd must be an absolute path");
}
