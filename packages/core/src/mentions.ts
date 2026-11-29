/**
 * What a commit message says about items. A mention is an item id or key standing as a whole token
 * (`SLT-42` never matches `SLT-420`); keys match in any case. A `slate:` line may mark a mention as
 * only part of the item's work: `slate: SLT-42 (part)` (also `(partial)`, `(part 2/3)`). Such a commit
 * starts the item and is listed with it, but never finishes it (git-driven moves, `slate shipped`).
 * Another `slate:` line naming the item without the marker lifts it; a mention in the text does not.
 * Discovery (listing commits, git-driven moves) reads every mention; `slate shipped` finishes an item
 * only from a `slate:` line, so "fix: regression from SLT-12" in the text never ships SLT-12.
 */

/** Whole tokens an item id can be: a mention is an id not touching another id character. */
const TOKEN = /[A-Za-z0-9_-]+/g;
/** Item keys match in any case (`slt-42`); ids are case-sensitive. */
export const KEY_TOKEN = /^[A-Za-z]{2,5}-\d{1,9}$/;
/** A `slate:` line of a message: the trailer `slate hooks install` writes, or one written by hand. */
const SLATE_LINE = /^[ \t]*slate[ \t]*:(.*)$/gim;
/** In a `slate:` line, a token followed by `(part)`, `(partial)` or `(part 2/3)`. */
const PART = /([A-Za-z0-9_-]+)[ \t]*\([ \t]*part(?:ial)?(?:[ \t]+[^)\n]*)?[ \t]*\)/gi;

/** The wanted id a token names: itself, or its upper case when it is a key. */
function named(token: string, wanted: ReadonlySet<string>): string | null {
  if (wanted.has(token)) return token;
  return KEY_TOKEN.test(token) && wanted.has(token.toUpperCase()) ? token.toUpperCase() : null;
}

/** How a message mentions an id. */
export interface Mention {
  /** A `slate:` line marks it `(part)` and no `slate:` line names it plainly. */
  partial: boolean;
  /** A `slate:` line names it (with or without the marker), not only the text. */
  trailer: boolean;
}

/**
 * The ids of `wanted` a message mentions, each with how (`Mention`). The message is split into tokens
 * once, so many ids cost no more than one.
 */
export function mentionsIn(message: string, wanted: ReadonlySet<string>): Map<string, Mention> {
  const out = new Map<string, Mention>();
  if (wanted.size === 0) return out;
  for (const token of message.match(TOKEN) ?? []) {
    const id = named(token, wanted);
    if (id && !out.has(id)) out.set(id, { partial: false, trailer: false });
  }
  if (out.size === 0) return out;
  const part = new Set<string>();
  const plain = new Set<string>();
  for (const line of message.matchAll(SLATE_LINE)) {
    for (const m of line[1]!.matchAll(PART)) {
      const id = named(m[1]!, wanted);
      if (id) part.add(id);
    }
    for (const token of line[1]!.replace(PART, " ").match(TOKEN) ?? []) {
      const id = named(token, wanted);
      if (id) plain.add(id);
    }
  }
  for (const id of plain) out.set(id, { partial: false, trailer: true });
  for (const id of part) if (!plain.has(id)) out.set(id, { partial: true, trailer: true });
  return out;
}

/** Whether a message says it belongs to no item: a `slate: none` line. */
export function saysNoItem(message: string): boolean {
  return /^[ \t]*slate[ \t]*:[ \t]*none[ \t]*$/im.test(message);
}

/** The key-shaped tokens of a message (`SLT-42`, but also `UTF-8`), upper case, in order, once each. */
export function keyTokens(message: string): string[] {
  const out = new Set<string>();
  for (const token of message.match(TOKEN) ?? []) if (KEY_TOKEN.test(token)) out.add(token.toUpperCase());
  return [...out];
}
