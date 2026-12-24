/** Calls back about 25 times a second even in a hidden or fully covered window, where the browser stops drawing frames.
 *  An online race can not wait for one player's window to come back. */
export function heartbeat(tick: () => void) {
  const code = 'setInterval(() => postMessage(0), 40)',
    url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })),
    worker = new Worker(url);
  worker.onmessage = tick;
  return () => {
    worker.terminate();
    URL.revokeObjectURL(url);
  };
}
