import { MAX_ARTIFACT_BYTES } from "@slate/core";
import { z } from "zod";

/** What is written by hand about a route; its fields' types and limits come from the schema, its answer from running the example. */
export interface Entry {
  title: string;
  /** `POST /api/items`, as the server registers it. */
  route: string;
  /** Other addresses that answer the same. */
  also?: string[];
  what: string;
  /** What core checks the body with. `id` and the names in `not` are given in the address, or are no caller's business. */
  body?: z.ZodType;
  /** The same for the query. */
  query?: z.ZodType;
  not?: string[];
  /** What each field is for. One the schema has and this has not, or the reverse, is an error. */
  fields?: Record<string, string>;
  /** Fields the schema needs and the route does not. */
  optional?: string[];
  /** Fields the route reads by itself, with no schema: [type, what it is for]. */
  own?: Record<string, [type: string, what: string]>;
  /** The example, as typed. */
  run: string;
  /** Shell variables the examples after this one use, by the field of the answer they hold. */
  keep?: Record<string, string>;
  /** Fields of the answer to show, when it is long. */
  show?: string[];
  /** What to say of an answer that is a file, or differs from one machine to another; the example still runs. */
  says?: string;
  /** Runs after all the others, wherever it stands: it takes away what they use. */
  last?: boolean;
  /** Expected of the example. Default: 200 or 201. */
  status?: number[];
}

/** What the fields that come back in many routes are for. */
const COMMON: Record<string, string> = {
  position: "Its place in the column: first or last. Instead of `after` or `before`.",
  after: "Put it right after this item (id or key) of the same column.",
  before: "Put it right before this item (id or key) of the same column.",
  expectedRevision: "The revision you read. Refused with 409 `conflict` when it changed since.",
  includeDone: "Also those in a done column.",
  projectId: "The project, by id or key.",
  workspaceId: "The workspace's id.",
  priority: "0 is none, 3 the highest.",
  tags: "The tags it has from now on.",
  milestone: "One of the project's milestones; a new name adds it to them.",
  cwd: "The absolute directory you work in.",
  author: "Who is recorded as the revision's author. Default: `user`.",
  note: "What changed, for the list of revisions.",
};

interface Json {
  type?: string;
  enum?: unknown[];
  const?: unknown;
  anyOf?: Json[];
  oneOf?: Json[];
  items?: Json | Json[];
  prefixItems?: Json[];
  properties?: Record<string, Json>;
  required?: string[];
  additionalProperties?: Json | boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
}

/** A schema as it takes values, with the limits it sets once they are tidied (a text is trimmed, then measured). */
function shape(schema: z.ZodType): Json {
  const options = { unrepresentable: "any", override: () => {} } as const;
  const input = z.toJSONSchema(schema, { ...options, io: "input" }) as Json;
  const output = z.toJSONSchema(schema, { ...options, io: "output" }) as Json;
  return merged(output, input);
}
function merged(out: Json, given: Json): Json {
  const all: Json = { ...out, ...given };
  if (given.properties) all.properties = Object.fromEntries(Object.entries(given.properties).map(([k, v]) => [k, merged(out.properties?.[k] ?? {}, v)]));
  if (given.items && out.items && !Array.isArray(given.items) && !Array.isArray(out.items)) all.items = merged(out.items, given.items);
  if (given.anyOf && out.anyOf?.length === given.anyOf.length) all.anyOf = given.anyOf.map((v, i) => merged(out.anyOf![i]!, v));
  return all;
}

const range = (min: number | undefined, max: number | undefined) => {
  const [a, b] = [min || undefined, max !== undefined && max < Number.MAX_SAFE_INTEGER ? max : undefined].map((n) => n?.toLocaleString("en-US"));
  return a && b ? `${a} to ${b}` : b ? `up to ${b}` : a ? `at least ${a}` : "";
};

function typeName(s: Json): string {
  if (s.enum) return s.enum.map((v) => `\`${v}\``).join(", ");
  if (s.const !== undefined) return `\`${s.const}\``;
  if (s.oneOf) return "object";
  if (s.anyOf) {
    const empty = s.anyOf.some((o) => o.type === "null");
    const some = [...new Set(s.anyOf.filter((o) => o.type !== "null").map(typeName))].join(", or ");
    return empty ? `${some}, or null` : some;
  }
  switch (s.type) {
    case "string": {
      // "not empty" is what anyone expects of a text that is asked for.
      // An artifact's content is only roughly bounded by its schema: the words say its limits.
      const size = range(s.minLength === 1 ? undefined : s.minLength, s.maxLength && s.maxLength > MAX_ARTIFACT_BYTES ? undefined : s.maxLength);
      return size ? `text, ${size} characters` : "text";
    }
    case "integer":
    case "number": {
      const from = s.minimum !== undefined && s.minimum > Number.MIN_SAFE_INTEGER ? s.minimum : undefined;
      const to = s.maximum !== undefined && s.maximum < Number.MAX_SAFE_INTEGER ? s.maximum : undefined;
      const kind = s.type === "integer" ? "whole number" : "number";
      return from !== undefined && to !== undefined ? `${kind}, ${from} to ${to.toLocaleString("en-US")}` : from !== undefined ? `${kind}, from ${from}` : kind;
    }
    case "boolean":
      return "true or false";
    case "array": {
      const size = range(s.minItems === 1 ? undefined : s.minItems, s.maxItems);
      const of = s.items && !Array.isArray(s.items) ? s.items : {};
      return `list${size ? ` of ${size}` : ""}: ${of.type === "object" || of.oneOf ? "objects" : typeName(of)}`;
    }
    case "object":
      return typeof s.additionalProperties === "object" && !s.properties ? `object: name → ${typeName(s.additionalProperties)}` : "object";
    default:
      return "text";
  }
}

interface Row {
  name: string;
  type: string;
  required: boolean;
}
function rows(s: Json, prefix = ""): Row[] {
  return Object.entries(s.properties ?? {}).flatMap(([name, field]): Row[] => {
    const required = !!s.required?.includes(name);
    // The body has these three beside the rest: see placementOf in api.ts.
    if (name === "placement") return rows(field, prefix);
    const inner = field.type === "array" && !Array.isArray(field.items) ? field.items : field;
    const own: Row = { name: prefix + name, type: typeName(field), required };
    return [own, ...(inner?.properties ? rows(inner, `${prefix}${name}${field.type === "array" ? "[]" : ""}.`) : [])];
  });
}

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function fieldTable(entry: Entry): string {
  const where = `${entry.route} (${entry.title})`;
  const said = new Set<string>();
  const table = (heading: string, list: (Row & { what: string })[]) =>
    list.length === 0 ? "" : `| ${heading} | Type | | What |\n|---|---|---|---|\n${list.map((r) => `| \`${r.name}\` | ${cell(r.type)} | ${r.required ? "required" : ""} | ${cell(r.what)} |`).join("\n")}\n`;
  const of = (schema: z.ZodType | undefined) =>
    (schema ? rows(shape(schema)) : [])
      .filter((r) => r.name !== "id" && !entry.not?.some((n) => r.name === n || r.name.startsWith(`${n}.`) || r.name.startsWith(`${n}[]`)))
      .map((r) => {
        const what = entry.fields?.[r.name] ?? COMMON[r.name];
        if (!what) throw new Error(`${where}: what is the field '${r.name}' for?`);
        said.add(r.name);
        return { ...r, what, required: r.required && !entry.optional?.includes(r.name) };
      });
  const inQuery = entry.route.startsWith("GET ");
  const own = Object.entries(entry.own ?? {}).map(([name, [type, what]]) => ({ name, type, what: what.replace(/^Required\. ?/, ""), required: what.startsWith("Required.") }));
  const query = [...of(entry.query), ...(inQuery ? own : [])];
  const body = [...of(entry.body), ...(inQuery ? [] : own)];
  const unknown = Object.keys(entry.fields ?? {}).filter((f) => !said.has(f));
  if (unknown.length > 0) throw new Error(`${where}: there is no field ${unknown.join(", ")}`);
  return [table("In the address", query), table("In the body", body)].filter(Boolean).join("\n");
}

/** JSON on as few lines as read well: what fits on one is on one. */
export function pretty(value: unknown, indent = "", room = 96): string {
  const line = inline(value);
  if (value === null || typeof value !== "object" || line.length + indent.length <= room) return line;
  const deeper = `${indent}  `;
  const parts = Array.isArray(value) ? value.map((v) => deeper + pretty(v, deeper, room)) : Object.entries(value).map(([k, v]) => `${deeper}${JSON.stringify(k)}: ${pretty(v, deeper + " ".repeat(0), room - k.length - 4)}`);
  return Array.isArray(value) ? `[\n${parts.join(",\n")}\n${indent}]` : `{\n${parts.join(",\n")}\n${indent}}`;
}
function inline(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(inline).join(", ")}]`;
  const parts = Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`);
  return parts.length === 0 ? "{}" : `{ ${parts.join(", ")} }`;
}

/** The answer, or the fields of it to show; the "…" says that there are others. */
export function shown(value: unknown, show: string[] | undefined): string {
  if (!show || value === null || typeof value !== "object") return pretty(value);
  const pick = (v: Record<string, unknown>) => {
    for (const name of show) if (!(name in v)) throw new Error(`the answer has no '${name}': ${JSON.stringify(v).slice(0, 300)}`);
    return Object.fromEntries(show.map((k) => [k, v[k]]));
  };
  const cut = (text: string) => text.replace(/\s*\}$/, (end) => (end.includes("\n") ? `,\n${end.replace(/\n/, "").replace("}", "")}  …\n${end.slice(1)}` : ", … }"));
  if (Array.isArray(value) && value.length === 0) return "[]";
  if (Array.isArray(value)) return `[\n${value.map((v) => `  ${cut(pretty(pick(v), "  "))}`).join(",\n")}\n]`;
  return cut(pretty(pick(value as Record<string, unknown>)));
}
