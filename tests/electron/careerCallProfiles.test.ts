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
import { callSchema, isPhoneInterview, type CareerCall } from "../../shared/careerCalls";
import { careerBackup, restoreCareer } from "../../electron/features/career/backup";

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

it("saves calendar-only names with their own history, colors and reminder prompts without creating career profiles", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-call-guests-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value }), handlers = new Map<string, Function>();
  try {
    registerCareer((key, handler) => handlers.set(key, handler), db, () => null as any);
    const save = handlers.get("career:calls:save")!, read = handlers.get("career:calls:read")!;
    const guestId = randomUUID();
    const call = callSchema.parse({ id: randomUUID(), profileId: guestId, profileName: "  Taylor Morgan  ", company: "Example", stage: "Intro", startsAt: "2027-01-01T18:00:00Z", duration: 30, outcome: "Scheduled" });
    save(call);
    expect(repo.profiles()).toHaveLength(0);
    expect(read().guestProfiles).toEqual([{ id: guestId, name: "Taylor Morgan" }]);
    save({ ...call, id: randomUUID(), profileId: randomUUID(), profileName: "taylor morgan" });
    expect(read().guestProfiles).toHaveLength(1);
    expect(read().calls.map((value: CareerCall) => value.profileId)).toEqual([guestId, guestId]);
    handlers.get("career:calls:color")!(guestId, "#0284c7");
    expect(read().colors[guestId]).toBe("#0284c7");
    const payload = handlers.get("career:calls:reminder-payload")!(call.id);
    expect(payload.userName).toBe("Taylor Morgan");
    handlers.get("career:calls:reminder-settings")!({ promptTemplate: "Hello {{userName}} / {{profileName}}" });
    expect(handlers.get("career:calls:reminder-payload")!(call.id).prompt).toBe("Hello Taylor Morgan / Taylor Morgan");
    const backup = careerBackup(db);
    db.connection.prepare("DELETE FROM career_settings WHERE key='call-calendar'").run();
    restoreCareer(db, backup);
    expect(read().guestProfiles).toEqual([{ id: guestId, name: "Taylor Morgan" }]);
    expect(read().calls).toHaveLength(2);
    expect(() => save({ ...call, profileId: randomUUID(), profileName: undefined })).toThrow("Choose a profile");
    expect(() => save({ ...call, profileId: randomUUID(), applicationId: randomUUID() })).toThrow("career profile");
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

it("stores phone meetings without a link and loads the currently selected profile number for reminders", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-phone-meeting-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value }), handlers = new Map<string, Function>();
  try {
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", phone: "+1 202 555 0110", createdAt: 1, updatedAt: 1 }));
    registerCareer((key, handler) => handlers.set(key, handler), db, () => null as any);
    const save = handlers.get("career:calls:save")!, read = handlers.get("career:calls:read")!;
    const reminder = handlers.get("career:calls:reminder-payload")!;
    const call = { id: randomUUID(), profileId: profile.id, company: "Example", stage: "Technical",
      startsAt: "2027-01-01T18:00:00Z", duration: 30, outcome: "Scheduled", meetingUrl: "https://example.com/meeting" };
    save({ ...call, meetingType: "phone" });
    expect(read().calls[0]).toMatchObject({ meetingType: "phone", meetingUrl: "" });
    expect(reminder(call.id).profilePhone).toBe(profile.phone);
    repo.saveProfile({ ...profile, phone: "+1 202 555 0111" });
    expect(reminder(call.id).profilePhone).toBe("+1 202 555 0111");
    save(call);
    expect(read().calls[0].meetingUrl).toBe(call.meetingUrl);
    expect(reminder(call.id).profilePhone).toBeUndefined();
    expect(isPhoneInterview(callSchema.parse({ ...call, stage: "Phone Screen", meetingUrl: "" }))).toBe(true);
    const onlineScreen = callSchema.parse({ ...call, stage: "Phone Screen" });
    expect(isPhoneInterview(onlineScreen)).toBe(false);
    expect(onlineScreen.meetingUrl).toBe(call.meetingUrl);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

it("deletes a calendar-only profile and all its calls and color while preserving other calendars and career profiles", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-call-delete-profile-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value }), handlers = new Map<string, Function>();
  try {
    const career = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Career", createdAt: 1, updatedAt: 1 }));
    registerCareer((key, handler) => handlers.set(key, handler), db, () => null as any);
    const save = handlers.get("career:calls:save")!, read = handlers.get("career:calls:read")!, remove = handlers.get("career:calls:delete-profile")!;
    const targetId = randomUUID(), otherId = randomUUID();
    const base = callSchema.parse({ id: randomUUID(), profileId: targetId, profileName: "Delete me", company: "Example", stage: "Intro", startsAt: "2027-01-01T18:00:00Z", duration: 30, outcome: "Scheduled" });
    save(base);
    save({ ...base, id: randomUUID(), startsAt: "2026-01-01T18:00:00Z", outcome: "Passed" });
    save({ ...base, id: randomUUID(), profileId: otherId, profileName: "Keep me" });
    save({ ...base, id: randomUUID(), profileId: career.id, profileName: undefined });
    handlers.get("career:calls:color")!(targetId, "#0284c7");
    handlers.get("career:calls:color")!(otherId, "#db2777");
    const before = read();
    expect(() => remove(career.id)).toThrow("Only calendar-only profiles");
    expect(read()).toEqual(before);
    expect(remove(targetId)).toBe(2);
    const after = read();
    expect(after.guestProfiles).toEqual([{ id: otherId, name: "Keep me" }]);
    expect(after.calls).toEqual(before.calls.filter((call: CareerCall) => call.profileId !== targetId));
    expect(after.colors).toEqual({ [otherId]: "#db2777" });
    expect(repo.profile(career.id).name).toBe("Career");
    expect(() => remove(targetId)).toThrow("Only calendar-only profiles");
    handlers.get("career:calls:delete")!(after.calls.find((call: CareerCall) => call.profileId === otherId).id);
    expect(remove(otherId)).toBe(0);
    expect(read().guestProfiles).toEqual([]);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
