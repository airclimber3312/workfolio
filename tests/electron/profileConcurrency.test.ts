import { expect, it } from "vitest";
import { ProfileConcurrency } from "../../electron/features/career/profileConcurrency";

it("halves once per cooldown, honors Retry-After and restores the configured limit after idle recovery", async () => {
  let clock = 0;
  const slots = new ProfileConcurrency(() => 10, () => clock);
  const finish = new Map<number, () => void>();
  const sessions = Array.from({ length: 11 }, (_, id) => slots.run(String(id),
    () => new Promise<void>(resolve => finish.set(id, resolve))));
  expect(finish.size).toBe(10);
  slots.rateLimited(90000);
  expect(slots.warning).toContain("10 to 5");
  clock = 60000;
  slots.rateLimited();
  expect(slots.allowsTask("4")).toBe(true);
  expect(slots.allowsTask("5")).toBe(false);
  await slots.run("9", async () => {}); // nested cleanup still runs
  clock = 90000;
  slots.rateLimited();
  expect(slots.warning).toContain("5 to 2");
  clock += 60000;
  slots.rateLimited();
  expect(slots.warning).toContain("2 to 1");
  for (let i = 0; i < 9; i++) finish.get(i)!();
  await Promise.all(sessions.slice(0, 9));
  expect(finish.has(10)).toBe(false);
  finish.get(9)!();
  await sessions[9];
  finish.get(10)!();
  await sessions[10];
  clock += 60000;
  await slots.run("new", async () => {
    expect(slots.warning).toBe("");
    slots.rateLimited();
    expect(slots.warning).toContain("10 to 5");
  });
});
