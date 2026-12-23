/**
 * Runs sends one at a time, in the order they were asked for. The browser puts requests made together on connections
 * of their own, so the server may read a later one first; what depends on the write before it goes through here. A
 * send that fails does not stop the ones after it.
 */
export function inOrder(): <T>(send: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (send) => {
    const sent = last.then(send, send);
    last = sent;
    return sent;
  };
}
