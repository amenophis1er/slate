/**
 * An action the command palette can run. `detail` is shown in mono after the label and `meta` in
 * mono at the right edge (the workspace of a project); both are searchable.
 */
export interface Command {
  id: string;
  label: string;
  detail?: string;
  meta?: string;
  hint?: string;
  run: () => void;
}

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the query appears somewhere in the label or detail, in any order. */
export function matches(command: Pick<Command, "label" | "detail" | "meta">, q: string): boolean {
  const text = `${command.label} ${command.detail ?? ""} ${command.meta ?? ""}`.toLowerCase();
  return words(q).every((w) => text.includes(w));
}

/** Matching commands, those whose label or detail starts with the query first, otherwise in the given order. */
export function filterCommands<T extends Pick<Command, "label" | "detail" | "meta">>(commands: T[], q: string): T[] {
  const query = q.trim().toLowerCase();
  if (!query) return commands;
  const rank = (c: T) => (c.label.toLowerCase().startsWith(query) || c.detail?.toLowerCase().startsWith(query) ? 0 : 1);
  return commands
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => matches(c, query))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c);
}

/** Next row index for ArrowUp/ArrowDown, wrapping at the ends. */
export function step(index: number, delta: number, length: number): number {
  if (length === 0) return 0;
  return (index + delta + length) % length;
}
