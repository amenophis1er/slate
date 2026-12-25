export const ERROR_CODES = [
  "not_found",
  "invalid_argument",
  "invalid_anchor",
  "conflict",
  "claimed",
  "containment",
  "status_in_use",
  "milestone_in_use",
  "inbox_full",
  "thread_full",
  "reviews_full",
  "wakes_off",
  "link_cycle",
  "no_project",
  "no_context",
  "sandbox",
  "browser",
  "too_large",
  "schema_too_new",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class SlateError extends Error {
  readonly code: ErrorCode;
  readonly data: unknown;

  constructor(code: ErrorCode, message: string, data?: unknown) {
    super(message);
    this.name = "SlateError";
    this.code = code;
    this.data = data;
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.data === undefined ? {} : { data: this.data }) };
  }
}

export function isSlateError(err: unknown): err is SlateError {
  return err instanceof SlateError;
}

export function notFound(what: string, id: string): SlateError {
  return new SlateError("not_found", `${what} ${id} not found`, { id });
}

export function invalid(message: string, data?: unknown): SlateError {
  return new SlateError("invalid_argument", message, data);
}
