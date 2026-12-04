import { AsyncLocalStorage } from "node:async_hooks";
import { isRateLimitError } from "./generationControl";

// HTTP requests can retry internally before their caller sees the 429.
export const profileRequestContext = new AsyncLocalStorage<ProfileConcurrency>();

export class ProfileConcurrency {
  private active = new Map<string, number>();
  private waiting = new Map<string, (() => void)[]>();
  private limit = 10;
  private cooldownUntil = 0;
  warning = "";
  constructor(private configured: () => number, private now = Date.now) {}

  allowsTask(id: string) {
    return [...this.active.keys()].slice(0, this.limit).includes(id);
  }

  rateLimited(retryAfterMs = 0) {
    const now = this.now();
    if (now >= this.cooldownUntil) {
      const previous = this.limit;
      this.limit = Math.max(1, Math.floor(previous / 2));
      this.warning = previous === 1
        ? "Rate limit reached (HTTP 429). Processing one profile at a time."
        : `Rate limit reached (HTTP 429). Parallel profiles reduced from ${previous} to ${this.limit}. In-flight work can finish.`;
      this.cooldownUntil = now + Math.max(60000, retryAfterMs);
    } else {
      this.cooldownUntil = Math.max(this.cooldownUntil, now + retryAfterMs);
    }
  }

  async run<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (!this.active.size && !this.waiting.size && this.now() >= this.cooldownUntil) {
      this.limit = this.configured();
      this.warning = "";
    }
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
      return await profileRequestContext.run(this, work);
    } catch (error) {
      if (isRateLimitError(error)) this.rateLimited((error as {retryAfterMs?: number}).retryAfterMs);
      throw error;
    } finally {
      const remaining = this.active.get(id)! - 1;
      if (remaining) this.active.set(id, remaining);
      else this.active.delete(id);
      while (this.waiting.size && this.active.size < this.limit) {
        const [next, group] = this.waiting.entries().next().value!;
        this.waiting.delete(next);
        this.active.set(next, group.length);
        for (const resume of group) resume();
      }
      this.onCapacity?.();
    }
  }
  onCapacity?: () => void;
}
