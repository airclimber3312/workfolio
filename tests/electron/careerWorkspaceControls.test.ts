import { expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { profileSchema } from "../../shared/career";
import { careerWorkspacePreferencesSchema } from "../../shared/careerWorkspacePreferences";
import { threeMonthCutoff } from "../../electron/features/career/nativeSheets";

it("keeps profile order stable on edits and persists an explicit manual order", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "profile-order-")), db = new WorkspaceDatabase(root);
  try {
    const repo = new CareerRepository(db, { seal: s => s, open: s => s });
    const first = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "First", createdAt: 1, updatedAt: 1 }));
    const second = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Second", createdAt: 2, updatedAt: 2 }));
    repo.saveProfile({ ...first, name: "First edited" });
    expect(repo.profiles().map(profile => profile.id)).toEqual([first.id, second.id]);
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('workspace:preferences',?)").run(JSON.stringify({ profileOrder: [second.id, first.id] }));
    repo.saveProfile(first);
    expect(new CareerRepository(db).profiles().map(profile => profile.id)).toEqual([second.id, first.id]);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
it("accepts custom archive months and clamps cutoff dates at month ends", () => {
  expect(careerWorkspacePreferencesSchema.parse({ archiveMonths: 1 }).archiveMonths).toBe(1);
  for (const archiveMonths of [0, -1, 1.5, 121]) expect(() => careerWorkspacePreferencesSchema.parse({ archiveMonths })).toThrow();
  expect(threeMonthCutoff("2026-11-13", 1)).toBe("2026-10-13");
  expect(threeMonthCutoff("2026-11-13", 3)).toBe("2026-08-13");
  expect(threeMonthCutoff("2024-03-31", 1)).toBe("2024-02-29");
  expect(threeMonthCutoff("2025-03-31", 1)).toBe("2025-02-28");
});
