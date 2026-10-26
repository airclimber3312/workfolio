import { it, expect } from "vitest";
import { GoogleSheetsQuota } from "../../electron/features/career/sheetsQuota";
import { threeMonthCutoff } from "../../electron/features/career/nativeSheets";
it("shares a rolling read budget across concurrent profiles while allowing an independent write budget", async () => {
  let now = 0;
  const waits: number[] = [];
  const limiter = new GoogleSheetsQuota(
    () => now,
    async (ms) => {
      waits.push(ms);
      now += ms;
    },
    3,
  );
  await Promise.all([
    limiter.take("read"),
    limiter.take("read"),
    limiter.take("read"),
  ]);
  await limiter.take("write");
  expect(waits).toEqual([]);
  await limiter.take("read");
  expect(waits).toEqual([60001]);
  expect(now).toBe(60001);
  await limiter.take("write");
  expect(waits).toHaveLength(1);
});
it("uses three calendar months and clamps month-end days", () => {
  expect(threeMonthCutoff("2026-10-24")).toBe("2026-07-24");
  expect(threeMonthCutoff("2026-05-31")).toBe("2026-02-28");
  expect(threeMonthCutoff("2024-05-31")).toBe("2024-02-29");
  expect(threeMonthCutoff("2026-01-31")).toBe("2025-10-31");
});

it("reports quota wait duration before waiting without changing the request budget", async () => {
  let now = 0;
  const events: string[] = [];
  const limiter = new GoogleSheetsQuota(
    () => now,
    async (ms) => {
      events.push(`wait ${ms}`);
      now += ms;
    },
    1,
  );
  await limiter.take("read");
  await limiter.take("read", undefined, (ms) =>
    events.push(`diagnostic ${ms}`),
  );
  expect(events).toEqual(["diagnostic 60001", "wait 60001"]);
});

it("cancels a batch quota wait without sending or reserving another request", async () => {
  const limiter = new GoogleSheetsQuota(() => 1, undefined, 1);
  await limiter.take("read");
  const controller = new AbortController();
  const pending = limiter.take("read", controller.signal);
  const rejected = expect(pending).rejects.toMatchObject({
    name: "AbortError",
  });
  await Promise.resolve();
  controller.abort();
  await rejected;
});
