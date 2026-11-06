import { expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {}, BrowserWindow: class {} }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { registerCareer } from "../../electron/features/career/register";
import { profileSchema, applicationSchema } from "../../shared/career";
import { callSchema, callCalendarSchema, type CareerCall, type CallSaveOptions } from "../../shared/careerCalls";
import { interviewJourneys } from "../../shared/careerInterviewFlow";

function fixture(run: (value: { profileId: string; otherProfileId: string; jobId: string; otherJobId: string; seed: (calls: CareerCall[]) => void; save: (call: CareerCall, options?: CallSaveOptions) => void; read: () => CareerCall[]; remove: (ids: string | string[]) => void }) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-call-rounds-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: value => value, open: value => value }), handlers = new Map<string, Function>();
  try {
    const [profile, other] = ["Candidate", "Other"].map(name => repo.saveProfile(profileSchema.parse({ id: randomUUID(), name, createdAt: 1, updatedAt: 1 })));
    const jobs = [1, 2].map(() => repo.saveApplication(applicationSchema.parse({ id: randomUUID(), profileId: profile.id, company: "Example", title: "Engineer", url: "https://example.com/jobs/" + randomUUID(), date: "2026-11-05", createdAt: 1, updatedAt: 1 })));
    registerCareer((channel, handler) => handlers.set(channel, handler), db, () => null as any);
    run({ profileId: profile.id, otherProfileId: other.id, jobId: jobs[0].id, otherJobId: jobs[1].id,
      seed: calls => db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(JSON.stringify(callCalendarSchema.parse({ calls, outcomeRules: { autoFail: false } }))),
      remove: ids => { handlers.get(Array.isArray(ids) ? "career:calls:delete-many" : "career:calls:delete")!(ids); },
      save: (call, options) => { handlers.get("career:calls:save")!(call, options); }, read: () => handlers.get("career:calls:read")!().calls,
    });
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
}
const makeCall = (profileId: string, values: Partial<CareerCall> = {}) => callSchema.parse({ id: randomUUID(), profileId, company: "Example", title: "Engineer", stage: "Intro", startsAt: "2027-01-01T18:00:00Z", duration: 30, outcome: "Awaiting feedback", ...values });

it("places new calls by time from either end of a job flow and rejects overlaps atomically", () => fixture(({ profileId, seed, save, read }) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-04T18:00:00Z"));
  try {
    const first = makeCall(profileId, { startsAt: "2027-01-01T16:00:00Z" }), last = makeCall(profileId, { previousCallId: first.id });
    seed([first, last]);
    const middle = makeCall(profileId, { startsAt: "2027-01-01T17:00:00Z", previousCallId: last.id });
    save(middle, { relativeToCallId: last.id });
    expect(read().find(item => item.id === middle.id)?.previousCallId).toBe(first.id);
    expect(read().find(item => item.id === last.id)?.previousCallId).toBe(middle.id);
    expect(read().find(item => item.id === first.id)?.outcome).toBe("Awaiting feedback");
    const snapshot = read();
    expect(() => save(makeCall(profileId, { startsAt: "2027-01-01T18:15:00Z" }), { relativeToCallId: first.id })).toThrow("overlaps");
    expect(read()).toEqual(snapshot);
    const next = makeCall(profileId, { startsAt: "2027-01-01T18:30:00Z" });
    save(next, { relativeToCallId: first.id });
    expect(read().find(item => item.id === next.id)?.previousCallId).toBe(last.id);
    expect(read().find(item => item.id === last.id)?.outcome).toBe("Passed");
    expect(() => save(makeCall(profileId, { startsAt: "2027-01-01T15:00:00Z", previousCallId: first.id }))).toThrow("next call must start");
  } finally { clock.mockRestore(); }
}));

it("appends untimed steps to the latest round and keeps Offer terminal", () => fixture(({ profileId, seed, save, read }) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-04T18:00:00Z"));
  try {
    const first = makeCall(profileId, { startsAt: "2027-01-01T16:00:00Z" }), last = makeCall(profileId, { previousCallId: first.id });
    seed([first, last]);
    const reference = makeCall(profileId, { stage: "Reference" });
    save(reference, { relativeToCallId: first.id });
    expect(read().find(item => item.id === reference.id)?.previousCallId).toBe(last.id);
    const offer = makeCall(profileId, { stage: "Offer" });
    save(offer, { relativeToCallId: first.id });
    expect(read().find(item => item.id === offer.id)?.previousCallId).toBe(reference.id);
    expect(() => save(makeCall(profileId, { stage: "Reference" }), { relativeToCallId: first.id })).toThrow("Offer is the final step");
    expect(() => save(makeCall(profileId, { startsAt: "2027-01-05T18:00:00Z" }), { relativeToCallId: first.id })).toThrow("next interview step");
  } finally { clock.mockRestore(); }
}));

it("atomically inserts an earlier call without passing existing awaiting-feedback rounds", () => fixture(({ profileId, seed, save, read }) => {
  const first = makeCall(profileId, { startsAt: "2027-01-01T16:00:00Z" });
  const current = makeCall(profileId, { previousCallId: first.id });
  seed([first, current]);
  const earlier = makeCall(profileId, { startsAt: "2027-01-01T17:00:00Z" });
  save(earlier, { beforeCallId: current.id });
  const result = read();
  expect(result.find(call => call.id === current.id)?.previousCallId).toBe(earlier.id);
  expect(result.find(call => call.id === earlier.id)?.previousCallId).toBe(first.id);
  expect(result.find(call => call.id === first.id)?.outcome).toBe("Awaiting feedback");
  const snapshot = read();
  expect(() => save(makeCall(profileId, { startsAt: "2027-01-01T19:00:00Z" }), { beforeCallId: current.id })).toThrow("must end");
  expect(read()).toEqual(snapshot);
}));

it.each([false, true])("reconnects deleted middle steps through the calendar API and preserves later milestone eligibility (bulk=%s)", bulk => fixture(({ profileId, otherProfileId, seed, remove, save, read }) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-04T18:00:00Z"));
  try {
    const first = makeCall(profileId, { title: "Original role", outcome: "Passed" });
    const middle = makeCall(profileId, { title: "Second role", previousCallId: first.id, outcome: "Passed" });
    const secondMiddle = makeCall(profileId, { title: "Third role", previousCallId: middle.id, outcome: "Passed" });
    const reference = makeCall(profileId, { stage: "Reference", title: "Reference follow-up", previousCallId: bulk ? secondMiddle.id : middle.id, recordedAt: "2027-01-03T18:00:00Z" });
    const other = makeCall(otherProfileId);
    seed([first, middle, ...(bulk ? [secondMiddle] : []), reference, other]);
    remove(bulk ? [middle.id, secondMiddle.id] : middle.id);
    const remaining = read();
    expect(remaining).toHaveLength(3);
    expect(remaining.find(call => call.id === reference.id)).toEqual({ ...reference, previousCallId: first.id });
    expect(remaining.find(call => call.id === first.id)).toEqual(first);
    expect(remaining.find(call => call.id === other.id)).toEqual(other);
    expect(interviewJourneys(remaining).byCall.get(first.id)?.map(call => call.id)).toEqual([first.id, reference.id]);
    expect(() => save(makeCall(profileId, { stage: "Offer", previousCallId: reference.id }))).not.toThrow();
    expect(read().find(call => call.stage === "Offer")?.previousCallId).toBe(reference.id);
  } finally { clock.mockRestore(); }
}));

it("rejects timed and untimed follow-ups after Offer while keeping the offer editable", () => fixture(({ profileId, seed, save, read }) => {
  const first = makeCall(profileId), offer = makeCall(profileId, { stage: "Offer", previousCallId: first.id, outcome: "Passed" });
  seed([first, offer]);
  for (const stage of ["Technical", "Reference", "Offer"]) expect(() => save(makeCall(profileId, { stage, previousCallId: offer.id }))).toThrow("Offer is the final step");
  expect(read()).toHaveLength(2);
  expect(() => save({ ...offer, notes: "Offer accepted" })).not.toThrow();
  expect(read().find(step => step.id === offer.id)?.notes).toBe("Offer accepted");
}));

it("saves Reference and Offer only as linked untimed follow-ups and advances awaiting-feedback steps", () => fixture(({ profileId, seed, save, read }) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-02T18:00:00Z"));
  try {
    const first = makeCall(profileId), future = makeCall(profileId, { startsAt: "2027-01-03T18:00:00Z", outcome: "Scheduled" });
    seed([first, future]);
    expect(() => save(makeCall(profileId, { stage: "Reference" }))).toThrow("only be added after a past interview");
    expect(() => save(makeCall(profileId, { stage: "Offer", previousCallId: future.id }))).toThrow("only be added after a past interview");
    const reference = makeCall(profileId, { stage: "Reference", previousCallId: first.id, startsAt: "", duration: 0 });
    save(reference);
    const saved = read().find(call => call.id === reference.id)!;
    expect(saved.startsAt).toBe(""); expect(saved.duration).toBe(0); expect(saved.reminderMinutes).toBeNull();
    expect(saved.recordedAt).toBeTruthy();
    expect(read().find(call => call.id === first.id)?.outcome).toBe("Passed");
    save(makeCall(profileId, { stage: "Offer", previousCallId: reference.id, startsAt: "", duration: 0 }));
    expect(read().find(call => call.id === reference.id)?.outcome).toBe("Passed");
    save({ ...saved, notes: "References provided" });
    expect(read().find(call => call.id === reference.id)?.recordedAt).toBe(saved.recordedAt);
    expect(() => save(makeCall(profileId, { stage: "Unknown custom type" }))).toThrow("Choose an interview type");
  } finally { clock.mockRestore(); }
}));

it.each(["Failed", "No show"] as const)("rejects a new linked round after %s while keeping existing history editable", outcome => fixture(({ profileId, seed, save, read }) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-02T18:00:00Z"));
  try {
    const previous = makeCall(profileId, { outcome });
    const next = makeCall(profileId, { previousCallId: previous.id, startsAt: "2027-01-03T18:00:00Z", outcome: "Scheduled" });
    seed([previous]);
    expect(() => save(next)).toThrow("A next round cannot be scheduled");
    expect(read()).toHaveLength(1);
    seed([previous, next]);
    expect(() => save({ ...next, notes: "Correct existing history" })).not.toThrow();
    expect(read().find(call => call.id === next.id)?.notes).toBe("Correct existing history");
    save({ ...previous, outcome: "Passed" });
    expect(() => save({ ...next, id: randomUUID() })).not.toThrow();
  } finally { clock.mockRestore(); }
}));

it("passes only earlier awaiting-feedback rounds and preserves every other status, job, profile and future call", () => fixture(({ profileId, otherProfileId, jobId, otherJobId, seed, save, read }) => {
  const previous = ["Scheduled", "Awaiting feedback", "Failed", "Cancelled", "No show", "Passed"].map(outcome => makeCall(profileId, { applicationId: jobId, outcome: outcome as CareerCall["outcome"], autoFailed: outcome === "Failed" ? true : undefined }));
  const unrelated = [makeCall(profileId, { applicationId: otherJobId }), makeCall(otherProfileId), makeCall(profileId, { applicationId: jobId, startsAt: "2027-02-01T18:00:00Z", outcome: "Scheduled" })];
  seed([...previous, ...unrelated]);
  const next = makeCall(profileId, { applicationId: jobId, stage: "Technical", startsAt: "2027-01-05T18:00:00Z", outcome: "Scheduled" });
  save(next);
  const calls = read();
  expect(previous.map(call => calls.find(saved => saved.id === call.id)!.outcome)).toEqual(["Scheduled", "Passed", "Failed", "Cancelled", "No show", "Passed"]);
  for (const call of previous.filter(call => call.outcome !== "Awaiting feedback")) expect(calls.find(saved => saved.id === call.id)).toEqual(call);
  for (const call of unrelated) expect(calls.find(saved => saved.id === call.id)).toEqual(call);
  expect(calls.find(call => call.id === next.id)!.outcome).toBe("Scheduled");
}));

it("only advances rounds for a newly saved interview, preserving prior results during edits and cancelled invitations", () => fixture(({ profileId, jobId, seed, save, read }) => {
  const previous = makeCall(profileId, { applicationId: jobId });
  const next = makeCall(profileId, { applicationId: jobId, stage: "Technical", startsAt: "2027-01-05T18:00:00Z", outcome: "Scheduled" });
  seed([previous, next]);
  save({ ...next, notes: "Rescheduled existing interview", startsAt: "2027-01-06T18:00:00Z" });
  expect(read().find(call => call.id === previous.id)!.outcome).toBe("Awaiting feedback");
  save({ ...next, id: randomUUID(), outcome: "Cancelled" });
  expect(read().find(call => call.id === previous.id)!.outcome).toBe("Awaiting feedback");
}));

it("enforces time-appropriate outcomes on save, including ongoing calls and exact start boundaries", () => fixture(({ profileId, save, read }) => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T18:10:00Z"));
  try {
    const cases: [string, CareerCall["outcome"], CareerCall["outcome"]][] = [
      ["2027-01-01T19:00:00Z", "Passed", "Scheduled"],
      ["2027-01-01T18:10:00.001Z", "Passed", "Scheduled"],
      ["2027-01-01T18:10:00Z", "Scheduled", "Awaiting feedback"],
      ["2027-01-01T18:00:00Z", "Scheduled", "Awaiting feedback"],
      ["2027-01-01T18:00:00Z", "Failed", "Failed"],
      ["2027-01-01T17:40:00Z", "Scheduled", "Awaiting feedback"],
      ["2027-01-01T17:00:00Z", "No show", "No show"],
      ["2027-01-01T19:00:00Z", "Cancelled", "Cancelled"],
    ];
    cases.forEach(([startsAt, outcome, expected], index) => {
      const call = makeCall(profileId, { company: `Example ${index}`, startsAt, outcome, autoFailed: outcome === "Failed" ? true : undefined });
      save(call);
      const stored = read().find(saved => saved.id === call.id)!;
      expect(stored.outcome).toBe(expected);
      if (expected !== "Failed") expect(stored.autoFailed).toBeUndefined();
    });
  } finally { clock.mockRestore(); }
}));

it("matches manual rounds by job URL or company and title, and follows explicit next-round ancestry when the title is blank", () => fixture(({ profileId, otherProfileId, seed, save, read }) => {
  const urlRound = makeCall(profileId, { title: "Original title", jobUrl: "https://example.com/jobs/1?utm_source=mail" });
  const differentUrl = makeCall(profileId, { jobUrl: "https://example.com/jobs/2" });
  const namedRound = makeCall(profileId, { company: " Example ", title: "Senior   Engineer" });
  const blankTitle = makeCall(profileId, { title: "" });
  const unrelatedBlank = makeCall(profileId, { title: "" });
  const otherProfile = makeCall(otherProfileId);
  seed([urlRound, differentUrl, namedRound, blankTitle, unrelatedBlank, otherProfile]);
  save(makeCall(profileId, { jobUrl: "https://example.com/jobs/1", startsAt: "2027-01-05T18:00:00Z", outcome: "Scheduled" }));
  expect(read().find(call => call.id === urlRound.id)!.outcome).toBe("Passed");
  expect(read().find(call => call.id === differentUrl.id)!.outcome).toBe("Awaiting feedback");
  save(makeCall(profileId, { company: "example", title: "senior engineer", startsAt: "2027-01-06T18:00:00Z", outcome: "Scheduled" }));
  expect(read().find(call => call.id === namedRound.id)!.outcome).toBe("Passed");
  const next = makeCall(profileId, { title: "", previousCallId: blankTitle.id, startsAt: "2027-01-07T18:00:00Z", outcome: "Scheduled" });
  save(next);
  expect(read().find(call => call.id === blankTitle.id)!.outcome).toBe("Passed");
  expect(read().find(call => call.id === unrelatedBlank.id)!.outcome).toBe("Awaiting feedback");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-07T19:00:00Z"));
  try { save({ ...next, outcome: "Awaiting feedback" }); } finally { clock.mockRestore(); }
  save(makeCall(profileId, { title: "", previousCallId: next.id, startsAt: "2027-01-08T18:00:00Z", outcome: "Scheduled" }));
  expect(read().find(call => call.id === next.id)!.outcome).toBe("Passed");
  expect(read().find(call => call.id === otherProfile.id)).toEqual(otherProfile);
}));
