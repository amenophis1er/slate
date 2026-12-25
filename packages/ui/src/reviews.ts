import type { Review, ReviewList } from "./api";

const some = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** Whether the latest commit is reviewed, by how many and to what end, and what is left to settle. */
export function coverage({ latest, reviews, openFindings }: ReviewList): string {
  if (!latest) return "";
  const now = reviews.filter((r) => r.current);
  const count = (is: (r: Review) => boolean) => now.filter(is).length;
  const clear = count((r) => r.verdict === "clear");
  const changes = count((r) => r.verdict === "changes");
  const writing = count((r) => r.state === "writing");
  const said = [clear && some(clear, "says clear", "say clear"), changes && some(changes, "asks for changes", "ask for changes"), writing && `${writing} under way`].filter(Boolean);
  const commit = `The latest commit, ${latest.commit.slice(0, 7)}${latest.fromBranch ? ` of ${latest.branch}` : ""},`;
  const left = openFindings === 0 ? "" : ` ${some(openFindings, "finding is", "findings are")} open.`;
  return `${commit} ${said.length ? `is reviewed: ${said.join(", ")}.` : "has no review yet."}${left}`;
}

/** Whether a review shows its findings unasked: while one is open, or a reason is being written for one. */
export function isOpen(review: Review, reasons: Record<string, string>): boolean {
  return review.findings.some((f) => f.state === "open" || reasons[f.key] !== undefined);
}
