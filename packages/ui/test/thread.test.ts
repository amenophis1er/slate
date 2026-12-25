import { describe, expect, it } from "vitest";
import type { Message } from "../src/api";
import { DEFAULT_WAKES as THEIRS } from "@slate/core";
import { DEFAULT_WAKES, SHOWN, authorOf, byWhom, shownOf, wakesLine } from "../src/thread";

const message = (n: number, kind: Message["kind"] = "note", resolved: object | null = null) => ({ id: `m${n}`, kind, question: kind === "question" ? { to: "user", resolved } : null }) as Message;

describe("a thread at first sight", () => {
  it("is its newest messages, the last handoff and the open questions, in order", () => {
    const messages = [message(0, "handoff"), message(1, "question"), message(2, "handoff"), message(3, "question", {}), ...Array.from({ length: SHOWN }, (_, i) => message(4 + i))];
    expect(shownOf(messages).map((m) => m.id)).toEqual(["m1", "m2", ...messages.slice(4).map((m) => m.id)]);
    expect(shownOf(messages, new Set(["m3"])).map((m) => m.id).slice(0, 3)).toEqual(["m1", "m2", "m3"]);
    expect(shownOf(messages.slice(0, SHOWN))).toHaveLength(SHOWN);
  });

  it("names who wrote it as well as slate knows", () => {
    expect(authorOf({ by: "user", name: null, client: null })).toBe("You");
    expect(authorOf({ by: "agent", name: "reviewer", client: "codex" })).toBe("reviewer (codex agent)");
    expect(authorOf({ by: "agent", name: null, client: "codex" })).toBe("codex (agent)");
    expect(authorOf({ by: "agent", name: null, client: null })).toBe("An agent");
    expect(authorOf({ by: null, name: null, client: null })).toBe("A terminal or script");
    expect([byWhom({ by: "user", name: null, client: null }), byWhom({ by: null, name: null, client: null }), byWhom({ by: null, name: "Ada", client: null })]).toEqual(["you", "a terminal or script", "Ada (terminal or script)"]);
    // Not the user, whatever they call themselves.
    expect(authorOf({ by: "agent", name: "You", client: null })).toBe("You (agent)");
    expect(authorOf({ by: null, name: "You", client: null })).toBe("You (terminal or script)");
  });
});

describe("waiting on a card", () => {
  it("allows as many wake-ups as the CLI and says how it stands", () => {
    expect(DEFAULT_WAKES).toBe(THEIRS);
    expect([null, 0, 1, 6].map(wakesLine)).toEqual([
      "Agents may not wait on this card for each other.",
      "Agents waited on this card for each other. No wake-ups are left.",
      "Agents may wait on this card for each other: 1 wake-up left.",
      "Agents may wait on this card for each other: 6 wake-ups left.",
    ]);
  });
});
