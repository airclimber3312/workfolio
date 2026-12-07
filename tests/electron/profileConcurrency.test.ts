import { expect, it } from "vitest";
import { ProfileConcurrency } from "../../electron/features/career/profileConcurrency";

const sendRateLimits = (report: () => void, count: number) => {
  for (let i = 0; i < count; i++) report();
};

it("adjusts once per batch and lets in-flight profiles finish after the tenth 429", async () => {
  const slots = new ProfileConcurrency(() => 10);
  const batch = slots.beginBatch();
  const finish = new Map<number, () => void>();
  const sessions = Array.from({ length: 11 }, (_, id) => slots.run(String(id),
    () => new Promise<void>(resolve => finish.set(id, resolve))));
  expect(finish.size).toBe(10);

  sendRateLimits(batch.rateLimited, 9);
  expect(slots.warning).toBe("");
  expect(slots.allowsTask("9")).toBe(true);
  batch.rateLimited();
  expect(slots.warning).toContain("10 to 5");
  expect(slots.allowsTask("4")).toBe(true);
  expect(slots.allowsTask("5")).toBe(false);
  sendRateLimits(batch.rateLimited, 10);
  expect(slots.warning).toContain("10 to 5");
  await slots.run("9", async () => {}); // Cleanup can reuse its existing slot.

  for (let i = 0; i < 5; i++) finish.get(i)!();
  await Promise.all(sessions.slice(0, 5));
  expect(finish.has(10)).toBe(false);
  finish.get(5)!();
  await sessions[5];
  expect(finish.has(10)).toBe(true);
  for (let i = 6; i < 11; i++) finish.get(i)!();
  await Promise.all(sessions);
  batch.finish(false);
});

it("tries 8, then 7 and 6, and halves from 6 if a later batch reaches the threshold", async () => {
  let configured = 10;
  const slots = new ProfileConcurrency(() => configured);
  const runBatch = async (limit: number, responses: number, warning = "", cancelled = false) => {
    const batch = slots.beginBatch();
    expect(slots.warning).toBe("");
    let started = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const work = Array.from({ length: 11 }, (_, id) => slots.run(String(id), async () => {
      started++;
      await gate;
    }));
    expect(started).toBe(limit);
    sendRateLimits(batch.rateLimited, responses);
    if (warning) expect(slots.warning).toContain(warning);
    else expect(slots.warning).toBe("");
    const displayedWarning = slots.warning;
    release();
    await Promise.all(work);
    batch.finish(cancelled);
    sendRateLimits(batch.rateLimited, 10);
    expect(slots.warning).toBe(displayedWarning);
  };

  await runBatch(10, 10, "10 to 5");
  await runBatch(8, 10, "8 to 7");
  await runBatch(7, 10, "7 to 6");
  await runBatch(6, 0);
  await runBatch(6, 9);
  await runBatch(6, 10, "6 to 3");
  await runBatch(5, 0, "", true);
  await runBatch(5, 10, "5 to 4");
  await runBatch(4, 10, "4 to 3");

  configured = 9;
  await runBatch(9, 0);
});
