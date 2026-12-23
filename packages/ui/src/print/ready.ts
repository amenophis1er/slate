/** What the layout still waits for (a diagram, a drawing): it is printed once nothing is left. */
const waits: Promise<unknown>[] = [];

/** What fails here fails the whole: something would be missing from the paper. A layout with something to show instead catches it. */
export function waitFor(work: Promise<unknown>): void {
  waits.push(work);
  // Heard in everythingIn, which may be later.
  work.catch(() => {});
}

/** Resolves once everything waited for has come, that which came to wait meanwhile too, with fonts and pictures in; rejects if any of it failed. */
export async function everythingIn(): Promise<void> {
  const frame = () => new Promise((resolve) => setTimeout(resolve, 20));
  await frame();
  for (let done = 0; done < waits.length; ) {
    const now = waits.slice(done);
    done = waits.length;
    await Promise.all(now);
    await frame();
  }
  await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((resolve) => (img.onload = img.onerror = resolve)))));
  await document.fonts.ready;
}
