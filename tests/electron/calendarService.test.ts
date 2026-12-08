import { expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { createCalendarDispatcher, registerInterviewCalendar } from "../../electron/features/career/calendarService";
import { profileSchema } from "../../shared/career";
import { callCalendarSchema, callSchema } from "../../shared/careerCalls";
import { calendarBlockOccurrences, calendarBlockSchema } from "../../shared/careerCalendarBlocks";
import { calendarBackup, restoreCallCalendar } from "../../electron/features/career/backup";

it("expands blocks in their original timezone across daylight saving and honors the repeat end date", () => {
  const block = calendarBlockSchema.parse({
    id: randomUUID(), profileId: randomUUID(), title: "Company call", startsAt: "2027-03-08T17:00:00Z",
    duration: 60, timezone: "America/Los_Angeles", repeat: "weekly", until: "2027-03-15",
  });
  const occurrences = calendarBlockOccurrences([block], Date.parse("2027-03-08"), Date.parse("2027-03-23"));
  expect(occurrences.map(item => new Date(item.start).toISOString())).toEqual([
    "2027-03-08T17:00:00.000Z", "2027-03-15T16:00:00.000Z",
  ]);
  expect(calendarBlockOccurrences([{ ...block, repeat: "none" }], Date.parse("2027-03-08T18:00:00Z"), Date.parse("2027-03-08T19:00:00Z"))).toEqual([]);
  const overnight = { ...block, startsAt: "2027-03-09T07:45:00Z" };
  expect(calendarBlockOccurrences([overnight], Date.parse("2027-03-09T08:00:00Z"), Date.parse("2027-03-09T09:00:00Z"))).toHaveLength(1);
});

it("expands selected weekdays in alternating weeks from the series start", () => {
  const block = calendarBlockSchema.parse({
    id: randomUUID(), profileId: randomUUID(), title: "Company call", startsAt: "2027-03-08T17:00:00Z",
    duration: 60, timezone: "America/Los_Angeles", repeat: "biweekly", repeatDays: [2, 4], until: "2027-03-24",
  });
  const occurrences = calendarBlockOccurrences([block], Date.parse("2027-03-08"), Date.parse("2027-03-31"));
  expect(occurrences.map(item => new Date(item.start).toISOString())).toEqual([
    "2027-03-09T17:00:00.000Z", "2027-03-11T17:00:00.000Z", "2027-03-23T16:00:00.000Z",
  ]);
  expect(calendarBlockSchema.safeParse({ ...block, repeatDays: [] }).success).toBe(false);
});

it("saves new and rescheduled interviews during calendar blocks and backs up the block series", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-blocks-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db), handlers = new Map<string, (...args: any[]) => any>();
  try {
    const profiles = ["Candidate", "Other"].map(name => repo.saveProfile(profileSchema.parse({ id: randomUUID(), name, createdAt: 1, updatedAt: 1 })));
    registerInterviewCalendar((key, handler) => handlers.set(key, handler), db, repo);
    const saveCall = handlers.get("career:calls:save")!;
    const saveBlock = handlers.get("career:calls:block:save")!;
    const time = Date.now() + 86400000;
    const at = (minutes: number) => new Date(time + minutes * 60000).toISOString();
    const block = { id: randomUUID(), profileId: profiles[0].id, title: "Company call", startsAt: at(0), duration: 60, repeat: "weekly", timezone: "UTC" };
    saveBlock(block);
    const call = { id: randomUUID(), profileId: profiles[0].id, company: "Example", stage: "HR", duration: 30, outcome: "Scheduled" };
    saveCall({ ...call, startsAt: at(-15) });
    const recurringCall = { ...call, id: randomUUID(), startsAt: at(7 * 1440 + 5) };
    saveCall(recurringCall);
    saveCall({ ...call, startsAt: at(60) });
    saveCall({ ...call, startsAt: at(20) });
    saveCall({ ...call, id: randomUUID(), profileId: profiles[1].id, startsAt: at(20) });
    saveCall({ ...call, id: randomUUID(), startsAt: at(20), outcome: "Cancelled" });
    const backup = calendarBackup(db);
    expect(backup.blocks).toEqual([block]);
    expect(backup.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: call.id, startsAt: at(20), outcome: "Scheduled" }),
      expect.objectContaining(recurringCall),
    ]));
    handlers.get("career:calls:block:delete")!(block.id);
    expect(calendarBackup(db).blocks).toEqual([]);
    restoreCallCalendar(db, backup);
    expect(calendarBackup(db).blocks).toEqual([block]);
    expect(handlers.get("career:calls:reminder-snapshot")!().calls.every((item: { id: string }) => item.id !== block.id)).toBe(true);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

it("reads profiles and displays maintained calendar outcomes while a sheet transaction holds the SQLite writer lock", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-reader-")), db = new WorkspaceDatabase(root), sheet = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: () => { throw new Error("No credentials needed"); }, open: () => { throw new Error("No credentials needed"); } });
  const handlers = new Map<string, Function>();
  let locked = false;
  try {
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", createdAt: 1, updatedAt: 1 }));
    const call = callSchema.parse({ id: randomUUID(), profileId: profile.id, company: "Example", stage: "HR", startsAt: new Date(Date.now() - 60000).toISOString(), duration: 30, outcome: "Scheduled" });
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?)").run(JSON.stringify(callCalendarSchema.parse({ calls: [call] })));
    const secret = vi.spyOn(repo, "secret").mockImplementation(() => { throw new Error("Calendar must not load credentials"); });
    registerInterviewCalendar((key, handler) => handlers.set(key, handler), db, repo);
    db.connection.exec("PRAGMA busy_timeout=0;");
    sheet.connection.exec("BEGIN IMMEDIATE"); locked = true;
    sheet.connection.prepare("UPDATE career_profiles SET data=json_set(data,'$.name','Updated by sheet') WHERE id=?").run(profile.id);
    expect(handlers.get("career:calls:profiles")!()[0].name).toBe("Candidate");
    expect(handlers.get("career:calls:read")!().calls[0].outcome).toBe("Awaiting feedback");
    expect(JSON.parse(String(db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get()!.data)).calls[0].outcome).toBe("Scheduled");
    expect(handlers.get("career:calls:reminder-snapshot")!().calls[0].outcome).toBe("Awaiting feedback");
    expect(secret).not.toHaveBeenCalled();
    sheet.connection.exec("COMMIT"); locked = false;
    expect(handlers.get("career:calls:profiles")!()[0].name).toBe("Updated by sheet");
    handlers.get("career:calls:read")!();
    expect(JSON.parse(String(db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get()!.data)).calls[0].outcome).toBe("Awaiting feedback");
  } finally { if (locked) sheet.connection.exec("ROLLBACK"); sheet.close(); db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

it("keeps reads responsive while calendar writes wait for a sheet transaction, then commits queued writes in order", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-write-")), db = new WorkspaceDatabase(root), sheet = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value }), handlers = new Map<string, (...args: any[]) => any>();
  let locked = false;
  try {
    const profile = repo.saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", createdAt: 1, updatedAt: 1 }));
    registerInterviewCalendar((key, handler) => handlers.set(key, handler), db, repo);
    db.connection.exec("PRAGMA busy_timeout=0;");
    const invoke = createCalendarDispatcher(handlers);
    sheet.connection.exec("BEGIN IMMEDIATE"); locked = true;
    const call = callSchema.parse({ id: randomUUID(), profileId: profile.id, company: "First edit", stage: "HR", startsAt: new Date(Date.now() + 3600000).toISOString(), duration: 30, outcome: "Scheduled" });
    let finished = false;
    const first = invoke("career:calls:save", [call]).then(() => { finished = true; });
    const second = invoke("career:calls:save", [{ ...call, company: "Last edit" }]);
    expect((await invoke("career:calls:profiles", []))[0].name).toBe("Candidate");
    expect((await invoke("career:calls:read", [])).calls).toEqual([]);
    expect(finished).toBe(false);
    sheet.connection.exec("COMMIT"); locked = false;
    await Promise.all([first, second]);
    expect((await invoke("career:calls:read", [])).calls).toMatchObject([{ id: call.id, company: "Last edit" }]);
    await expect(invoke("career:calls:save", [{ ...call, company: "" }])).rejects.toThrow();
    await invoke("career:calls:save", [{ ...call, company: "Valid after error" }]);
    expect((await invoke("career:calls:read", [])).calls[0].company).toBe("Valid after error");
  } finally { if (locked) sheet.connection.exec("ROLLBACK"); sheet.close(); db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
