import { generateKeyBetween } from "fractional-indexing";
import { nanoid } from "nanoid";
import type { z } from "zod";
import { SlateError } from "../errors.js";
import type { EventType } from "../events.js";
import type { Store } from "../store.js";

export interface ServiceOptions {
  now?: () => string;
  newId?: () => string;
  /** Test seam for the sort-key retry path. */
  generateKey?: (a: string | null, b: string | null) => string;
  /** Where the personal space lives. Default: `personal` beside slate.db, or a temporary directory for a store in memory. */
  personalRoot?: string;
}

export interface Ctx {
  store: Store;
  now: () => string;
  newId: () => string;
  generateKey: (a: string | null, b: string | null) => string;
  emit: (type: EventType, ids: { workspaceId: string; projectId?: string; id: string; revision?: number }) => void;
}

export function createCtx(store: Store, options: ServiceOptions = {}): Ctx {
  const now = options.now ?? (() => new Date().toISOString());
  return {
    store,
    now,
    newId: options.newId ?? (() => nanoid(10)),
    generateKey: options.generateKey ?? generateKeyBetween,
    emit: (type, ids) => store.emit({ type, ...ids, at: now() }),
  };
}

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    const summary = issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; ");
    throw new SlateError("invalid_argument", summary, { issues });
  }
  return result.data;
}

export function isUniqueViolation(err: unknown, column: string): boolean {
  return err instanceof Error && /UNIQUE constraint failed/.test(err.message) && err.message.includes(column);
}
