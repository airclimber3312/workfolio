export class GoogleSheetsQuota {
  private reads: number[] = [];
  private writes: number[] = [];
  private tails = { read: Promise.resolve(), write: Promise.resolve() };
  constructor(
    private now = () => Date.now(),
    private wait = (ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        const done = () => {
          signal?.removeEventListener("abort", abort);
          resolve();
        };
        const timer = setTimeout(done, ms);
        const abort = () => {
          clearTimeout(timer);
          reject(signal?.reason);
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      }),
    private budget = 55,
  ) {}
  take(
    kind: "read" | "write",
    signal?: AbortSignal,
    onWait?: (milliseconds: number) => void,
  ): Promise<void> {
    const task = this.tails[kind].then(async () => {
      const times = kind === "read" ? this.reads : this.writes;
      while (true) {
        signal?.throwIfAborted();
        const now = this.now();
        while (times.length && times[0] <= now - 60000) times.shift();
        if (times.length < this.budget) {
          times.push(now);
          return;
        }
        const milliseconds = Math.max(1, times[0] + 60001 - now);
        try {
          onWait?.(milliseconds);
        } catch {
          /* Diagnostics only. */
        }
        await this.wait(milliseconds, signal);
      }
    });
    this.tails[kind] = task.catch(() => {});
    return task;
  }
}
