import { AsyncLocalStorage } from "node:async_hooks";
import { careerProfileRateLimitThreshold } from "../../../shared/career";

// HTTP requests can retry internally before their caller sees the 429.
export const profileRequestContext = new AsyncLocalStorage<() => void>();

export class ProfileConcurrency {
  private active = new Map<string, number>();
  private waiting = new Map<string, (() => void)[]>();
  private configuredLimit: number;
  private limit: number;
  private batchActive = false;
  private lowerBound?: number;
  private nextProbe?: number;
  warning = "";
  warningId = 0;
  constructor(private configured: () => number) {
    this.limit = this.configuredLimit = configured();
  }

  allowsTask(id: string) {
    return [...this.active.keys()].slice(0, this.limit).includes(id);
  }

  private refreshConfiguredLimit() {
    const configured = this.configured();
    if (configured === this.configuredLimit) return;
    this.limit = this.configuredLimit = configured;
    this.lowerBound = undefined;
    this.nextProbe = undefined;
  }

  beginBatch() {
    this.refreshConfiguredLimit();
    this.batchActive = true;
    this.warning = "";
    if (this.nextProbe !== undefined) {
      this.limit = this.nextProbe;
      this.nextProbe = undefined;
    }
    this.admitWaiting();
    let responses = 0;
    let finished = false;
    return {
      rateLimited: () => {
        if (finished || ++responses !== careerProfileRateLimitThreshold) return;
        this.reduceLimit();
      },
      finish: (cancelled: boolean) => {
        finished = true;
        this.batchActive = false;
        if (!cancelled && responses < careerProfileRateLimitThreshold)
          this.lowerBound = undefined;
      },
    };
  }

  private reduceLimit() {
    const previous = this.limit;
    const lower = this.lowerBound;
    if (lower !== undefined && previous > lower) {
      // Rounding up must still move down from the failed probe.
      this.limit = Math.min(previous - 1, lower + Math.ceil((previous - lower) / 2));
    } else {
      this.limit = Math.max(1, Math.floor(previous / 2));
      const probe = this.limit + Math.ceil((previous - this.limit) / 2);
      this.lowerBound = probe < previous ? this.limit : undefined;
      this.nextProbe = probe < previous ? probe : undefined;
    }
    this.warning = previous === 1
      ? "Rate limit reached (HTTP 429). Processing one profile at a time."
      : `Rate limit reached (HTTP 429). Parallel profiles reduced from ${previous} to ${this.limit}. In-flight work can finish.`;
    this.warningId++;
  }

  private admitWaiting() {
    while (this.waiting.size && this.active.size < this.limit) {
      const [next, group] = this.waiting.entries().next().value!;
      this.waiting.delete(next);
      this.active.set(next, group.length);
      for (const resume of group) resume();
    }
  }

  async run<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (!this.batchActive && !this.active.size && !this.waiting.size)
      this.refreshConfiguredLimit();
    if (!this.active.has(id) && this.active.size >= this.limit) {
      await new Promise<void>(resolve => {
        const group = this.waiting.get(id) || [];
        group.push(resolve);
        this.waiting.set(id, group);
      });
    } else {
      this.active.set(id, (this.active.get(id) || 0) + 1);
    }
    try {
      return await work();
    } finally {
      const remaining = this.active.get(id)! - 1;
      if (remaining) this.active.set(id, remaining);
      else this.active.delete(id);
      this.admitWaiting();
      this.onCapacity?.();
    }
  }
  onCapacity?: () => void;
}
