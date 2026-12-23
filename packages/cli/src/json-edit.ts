import { accessSync, chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

// Adding one entry to someone else's JSON file, where everything already in it stays as it is written: comments,
// spacing, trailing commas. So the text is added to, never printed again from the parsed data.

type Json = Record<string, unknown>;
export const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** `text` as strict JSON of the same length: comments, trailing commas and a byte order mark become spaces. */
export const plainJson = (text: string): string => scan(text).plain;

/** That, and where the comments are. */
function scan(text: string): { plain: string; comments: { from: number; to: number }[] } {
  const comments = [];
  const out = text.split("");
  const blank = (from: number, to: number) => {
    // All but JSON's own white space: a no-break space in a comment would stop the parser.
    for (let k = from; k < to; k++) if (!/[ \t\r\n]/.test(out[k]!)) out[k] = " ";
  };
  if (text.startsWith("\uFEFF")) blank(0, 1);
  let comma = -1; // a comma with nothing but blanks after it so far
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      i = stringEnd(text, i) - 1;
      comma = -1;
    } else if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      const line = text[i + 1] === "/";
      const found = text.indexOf(line ? "\n" : "*/", i + 2);
      const end = found < 0 ? text.length : line ? found : found + 2;
      if (found < 0 && !line) return { plain: text, comments }; // never closed: not JSON, and the parser says so
      blank(i, end);
      comments.push({ from: i, to: end });
      i = end - 1;
    } else if (c === ",") comma = i;
    else if ((c === "}" || c === "]") && comma >= 0) {
      blank(comma, comma + 1);
      comma = -1;
    } else if (!/\s/.test(c)) comma = -1;
  }
  return { plain: out.join(""), comments };
}

/** The data in a JSON or JSONC file; null when it is empty. Throws when it is not one object. */
export function parseJsonc(text: string): Json | null {
  const plain = plainJson(text);
  if (plain.trim() === "") return null;
  const data = JSON.parse(plain) as unknown;
  if (!isObject(data)) throw new Error("it does not hold a JSON object");
  return data;
}

/** What `text` has that strict JSON has not; null when it is strict. */
export function beyondJson(text: string): string | null {
  const rest = text.replace(/^\uFEFF/, "");
  if (plainJson(rest) !== rest) return "has comments or trailing commas";
  return rest === text ? null : "starts with a byte order mark";
}

function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}

/** The members of the object that opens at `open`, and where it closes; `plain` has passed JSON.parse. */
function members(plain: string, open: number): { list: { key: string; start: number; end: number }[]; close: number } {
  const skip = (i: number) => {
    while (/\s/.test(plain[i]!)) i++;
    return i;
  };
  const list = [];
  let i = skip(open + 1);
  while (plain[i] !== "}") {
    const keyEnd = stringEnd(plain, i);
    const key = JSON.parse(plain.slice(i, keyEnd)) as string;
    const start = skip(skip(keyEnd) + 1);
    let end = start;
    for (let depth = 0; ; ) {
      const c = plain[end]!;
      if (depth === 0 && end > start && /[\s,}\]]/.test(c)) break;
      if (c === '"') end = stringEnd(plain, end);
      else {
        if (c === "{" || c === "[") depth++;
        if (c === "}" || c === "]") depth--;
        end++;
      }
      if (depth === 0 && /["{[]/.test(plain[start]!)) break;
    }
    list.push({ key, start, end });
    i = skip(end);
    if (plain[i] === ",") i = skip(i + 1);
  }
  return { list, close: i };
}

/** On one line, spaced the way people write it. */
export function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(", ")}]`;
  if (isObject(value)) return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`).join(", ")} }`;
  return JSON.stringify(value);
}

/** `text` with `"name": value` added in its top-level object `parent`, which is made when it is not there. */
export function addEntry(text: string, parent: string, name: string, value: unknown): string {
  const data = parseJsonc(text);
  if (data === null) return `${text.trim() === "" ? "" : `${text.trimEnd()}\n`}${JSON.stringify({ [parent]: { [name]: value } }, null, 2)}\n`;
  if (data[parent] !== undefined && !isObject(data[parent])) throw new Error(`"${parent}" in it is not an object`);
  if (isObject(data[parent]) && Object.hasOwn(data[parent], name)) throw new Error(`it already has "${name}"`);

  const plain = plainJson(text);
  const root = plain.indexOf("{");
  const at = members(plain, root).list.filter((m) => m.key === parent).at(-1);
  const result = at ? insert(text, plain, at.start, name, value) : insert(text, plain, root, parent, { [name]: value });

  // Whatever is odd about the file, it is only written when it reads back as what it was plus the entry.
  const expected = { ...data, [parent]: { ...((data[parent] as Json | undefined) ?? {}), [name]: value } };
  if (!isDeepStrictEqual(parseJsonc(result), expected)) throw new Error("the entry could not be added without changing the rest of it");
  return result;
}

function insert(text: string, plain: string, open: number, key: string, value: unknown): string {
  const { list, close } = members(plain, open);
  const last = list.at(-1);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lineStart = (i: number) => text.lastIndexOf("\n", i - 1) + 1;
  const lineIndent = (i: number) => /^[ \t]*/.exec(text.slice(lineStart(i)))![0];
  // The first indented line, but not one inside a comment, which is indented its own way.
  const { comments } = scan(text);
  const indented = [...text.matchAll(/^([ \t]+)\S/gm)].find((m) => {
    const at = m.index + m[1]!.length;
    return !comments.some(({ from, to }) => from < at && at < to);
  });
  const unit = indented?.[1] ?? "  ";
  if (last && !text.slice(open, close).includes("\n")) return `${text.slice(0, last.end)}, ${JSON.stringify(key)}: ${inline(value)}${text.slice(last.end)}`;

  const outer = lineIndent(text.slice(open, close).includes("\n") ? close : open);
  const indent = last && lineStart(last.start) > open ? lineIndent(last.start) : outer + unit;
  const entry = `${nl}${indent}${JSON.stringify(key)}: ${JSON.stringify(value, null, unit).replaceAll("\n", nl + indent)}`;
  const tail = text.slice(0, close).trimEnd().length; // after a comment that ends the object
  // plainJson blanked a trailing comma, so one is there when a comma is left once the comments are gone.
  const trailing = last && trailingComma(text, last.end, close);
  const before = last && !trailing ? `${text.slice(0, last.end)},${text.slice(last.end, tail)}` : text.slice(0, tail);
  const rest = text.slice(open, close).includes("\n") ? text.slice(tail) : `${nl}${outer}${text.slice(close)}`;
  return `${before}${entry}${trailing ? "," : ""}${rest}`;
}

function trailingComma(text: string, from: number, to: number): boolean {
  return text.slice(from, to).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").includes(",");
}

/** Copies `file` beside itself, never over an earlier copy, with the file's own permissions. */
export function backUp(file: string): string {
  for (let n = 1; ; n++) {
    const copy = `${file}.slate-backup${n === 1 ? "" : `-${n}`}`;
    try {
      copyFileSync(file, copy, constants.COPYFILE_EXCL);
      return copy;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/** Throws when `file` is there and not to be changed: read-only, or a link to nothing. A rename would go over either. */
export function checkWritable(file: string): void {
  if (existsSync(file)) {
    const target = realpathSync(file);
    accessSync(target, constants.W_OK);
    accessSync(path.dirname(target), constants.W_OK);
  } else if (lstatSync(file, { throwIfNoEntry: false })) throw new Error("it is a link to a file that is not there");
}

/** Puts `text` in `file` in one step, so a reader sees the old file or the new one. A link stays a link. */
export function replaceFile(file: string, text: string): void {
  checkWritable(file);
  const there = existsSync(file);
  const target = there ? realpathSync(file) : file;
  if (!there) mkdirSync(path.dirname(target), { recursive: true });
  const mode = there ? statSync(target).mode & 0o777 : 0o600;
  const temp = `${target}.slate-${process.pid}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode, flush: true });
    chmodSync(temp, mode);
    renameSync(temp, target);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

export const readText = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
};
