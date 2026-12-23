import { canonical } from "@slate/core/content";
import type { Artifact } from "./api";

/** Whether the `stored` content of an artifact is what the server makes of `written`: it words some kinds its own way. */
export function sameText(kind: Artifact["kind"], stored: string, written: string): boolean {
  if (stored === written) return true;
  try {
    return canonical(kind, stored) === canonical(kind, written);
  } catch {
    // Not one the server takes.
    return false;
  }
}
