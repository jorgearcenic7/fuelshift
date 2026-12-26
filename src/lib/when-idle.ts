const CHUNK = 500;
/** Sin tiempo ocioso (o sin `requestIdleCallback`, en Safari) se hace igual. */
const TIMEOUT_MS = 1_000;

/**
 * Recorre `total` elementos por tramos con el navegador ocioso y avisa al
 * terminar. Devuelve la cancelación.
 */
export function whenIdle(
  total: number,
  work: (start: number, end: number) => void,
  done: () => void,
): () => void {
  const idle = typeof window.requestIdleCallback === "function";
  let handle: number;
  let next = 0;
  const schedule = () => {
    handle = idle
      ? window.requestIdleCallback(run, { timeout: TIMEOUT_MS })
      : window.setTimeout(run, 50);
  };
  function run(deadline?: IdleDeadline) {
    do {
      const end = Math.min(total, next + CHUNK);
      work(next, end);
      next = end;
    } while (next < total && deadline && deadline.timeRemaining() > 4);
    if (next < total) schedule();
    else done();
  }
  schedule();
  return () =>
    idle ? window.cancelIdleCallback(handle) : window.clearTimeout(handle);
}
