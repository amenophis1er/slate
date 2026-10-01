export const ERROR_CODES = [
  "not_found",
  "invalid_argument",
  "invalid_anchor",
  "conflict",
  "containment",
  "status_in_use",
  "milestone_in_use",
  "link_cycle",
  "no_project",
  "no_context",
  "sandbox",
  "too_large",
  "schema_too_new",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class RoadboardError extends Error {
  readonly code: ErrorCode;
  readonly data: unknown;

  constructor(code: ErrorCode, message: string, data?: unknown) {
    super(message);
    this.name = "RoadboardError";
    this.code = code;
    this.data = data;
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.data === undefined ? {} : { data: this.data }) };
  }
}

export function isRoadboardError(err: unknown): err is RoadboardError {
  return err instanceof RoadboardError;
}

export function notFound(what: string, id: string): RoadboardError {
  return new RoadboardError("not_found", `${what} ${id} not found`, { id });
}

export function invalid(message: string, data?: unknown): RoadboardError {
  return new RoadboardError("invalid_argument", message, data);
}
