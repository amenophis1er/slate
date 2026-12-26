import { createInterface } from "node:readline/promises";

/** Asks at the terminal; anything but yes is a no. */
export async function askYes(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    // Ctrl-C and Ctrl-D close the prompt without an answer, which is a no, and leave the cursor behind the question.
    const answer = await Promise.race([rl.question(question), new Promise<null>((resolve) => rl.once("close", () => resolve(null)))]);
    if (answer === null) process.stdout.write("\n");
    return answer !== null && /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** Whether there is somebody to ask. */
export const atTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** How a delete command asks: `yes` for --yes, `ask` null where nobody can answer. */
export interface Sure {
  yes: boolean;
  ask: ((question: string) => Promise<boolean>) | null;
}

/** Goes on only with --yes or a yes; `what` is what will be gone. */
export async function sure({ yes, ask }: Sure, what: string): Promise<void> {
  if (yes) return;
  if (!ask) throw new Error(`nothing was deleted: this deletes ${what} for good; when the user wants that, run it again with --yes`);
  if (!(await ask(`Delete ${what} for good? [y/N] `))) throw new Error("nothing was deleted");
}
