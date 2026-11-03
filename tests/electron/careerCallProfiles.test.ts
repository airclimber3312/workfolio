import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { registerCareer } from "../../electron/features/career/register";
import { applicationSchema, profileSchema } from "../../shared/career";
import { callSchema, type CareerCall } from "../../shared/careerCalls";

it.each([false, true])("allows manual interview profile changes while keeping linked job profiles fixed (linked=%s)", linked => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-call-profiles-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value }), handlers = new Map<string, Function>();
  try {
    const profiles = ["Original", "New"].map(name => repo.saveProfile(profileSchema.parse({ id: randomUUID(), name, createdAt: 1, updatedAt: 1 })));
    const job = repo.saveApplication(applicationSchema.parse({ id: randomUUID(), profileId: profiles[0].id, title: "Engineer", company: "Example", stack: "React", description: "Build systems", url: "https://example.com/job", date: "2026-11-03", createdAt: 1, updatedAt: 1 }));
    registerCareer((key, handler) => handlers.set(key, handler), db, () => null as any);
    const original = callSchema.parse({ id: randomUUID(), profileId: profiles[0].id, applicationId: linked ? job.id : undefined, company: "Example", title: "Engineer", stage: "Technical", startsAt: "2027-01-01T18:00:00Z", duration: 30, outcome: "Scheduled", resumeText: "My resume", resumeStack: "React", notes: "Prepare examples", salaryExpectation: "$150k", meetingUrl: "https://zoom.us/j/123", reminderMinutes: 5 });
    const save = handlers.get("career:calls:save")!, read = handlers.get("career:calls:read")!;
    save(original);
    const before = read().calls[0] as CareerCall;
    if (linked) {
      expect(() => save({ ...before, profileId: profiles[1].id })).toThrow("profile is set by the linked job");
      expect(() => save({ ...before, applicationId: undefined, profileId: profiles[1].id })).toThrow("profile is set by the linked job");
      expect(read().calls).toEqual([before]);
      save({ ...before, notes: "Updated feedback" });
      expect(read().calls[0]).toMatchObject({ profileId: profiles[0].id, applicationId: job.id, notes: "Updated feedback" });
      return;
    }
    save({ ...before, profileId: profiles[1].id });
    const after = read().calls as CareerCall[];
    expect(after).toHaveLength(1);
    expect(after[0]).toEqual({ ...before, profileId: profiles[1].id, applicationId: undefined });
    expect(after.filter(call => call.profileId === profiles[0].id)).toHaveLength(0);
    expect(repo.application(profiles[0].id, job.id).profileId).toBe(profiles[0].id);
    expect(() => save({ ...after[0], profileId: randomUUID() })).toThrow();
    expect(read().calls[0].profileId).toBe(profiles[1].id);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
