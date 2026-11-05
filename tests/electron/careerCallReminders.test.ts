import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { callCalendarSchema, callSchema } from "../../shared/careerCalls";
import { profileSchema, applicationSchema } from "../../shared/career";
import { buildInterviewPrompt, callReminderDue, callReminderKey, callReminderSettingsSchema, defaultInterviewPrompt, getInterviewPrompts } from "../../shared/careerCallReminders";
import { applyCallOutcomeRules, callHasStarted, callOutcomeAtTime, callOutcomesAtTime } from "../../shared/careerCallOutcomes";
import { interviewReminderPayload, interviewResumeText } from "../../electron/features/career/reminderData";
import type { CareerRepository } from "../../electron/features/career/repository";

const start = Date.parse("2026-11-03T17:00:00Z");
const call = () => callSchema.parse({ id: randomUUID(), profileId: randomUUID(), company: "Example", title: "Engineer", stage: "Technical", startsAt: new Date(start).toISOString(), duration: 30, outcome: "Scheduled", timezone: "America/Los_Angeles" });
const settings = callReminderSettingsSchema.parse({ enabled: true, minutesBefore: 10 });

it.each([15, 30, 60])("restricts status choices at start time for a %s-minute interview and normalizes outcomes when dates change", duration => {
  const item = { ...call(), duration }, end = start + item.duration * 60000;
  expect(callHasStarted(item, start - 1)).toBe(false);
  expect(callHasStarted(item, start)).toBe(true);
  expect(callOutcomesAtTime(item, start - 1)).toEqual(["Scheduled", "Cancelled"]);
  expect(callOutcomesAtTime(item, start)).toEqual(["Awaiting feedback", "Passed", "Failed", "Cancelled", "No show"]);
  expect(callOutcomesAtTime(item, end - 1)).toEqual(["Awaiting feedback", "Passed", "Failed", "Cancelled", "No show"]);
  expect(callOutcomesAtTime(item, end)).toEqual(["Awaiting feedback", "Passed", "Failed", "Cancelled", "No show"]);
  for (const outcome of ["Awaiting feedback", "Passed", "Failed", "No show"] as const) expect(callOutcomeAtTime({ ...item, outcome }, start - 1)).toBe("Scheduled");
  expect(callOutcomeAtTime(item, start)).toBe("Awaiting feedback");
  expect(callOutcomeAtTime({ ...item, outcome: "Passed" }, end)).toBe("Passed");
  expect(callOutcomeAtTime({ ...item, outcome: "Cancelled" }, start - 1)).toBe("Cancelled");
  expect(callOutcomeAtTime({ ...item, outcome: "Cancelled" }, end)).toBe("Cancelled");
});

it("alerts at the selected lead time, catches a short missed start, and skips expired or cancelled calls", () => {
  const item = call();
  expect(callReminderDue(item, settings, start - 11 * 60000)).toBe(false);
  expect(callReminderDue(item, settings, start - 10 * 60000)).toBe(true);
  expect(callReminderDue(item, settings, start + 4 * 60000)).toBe(true);
  expect(callReminderDue(item, settings, start + 6 * 60000)).toBe(false);
  expect(callReminderDue(item, settings, start + 30 * 60000)).toBe(false);
  expect(callReminderDue({ ...item, outcome: "Cancelled" }, settings, start)).toBe(false);
  expect(callReminderDue(item, { ...settings, enabled: false }, start)).toBe(false);
});

it("honors per-call timing and opt-out, remembers dismissal, and snoozes exactly once", () => {
  const item = call();
  expect(callReminderDue({ ...item, reminderMinutes: null }, settings, start)).toBe(false);
  expect(callReminderDue({ ...item, reminderMinutes: 30 }, settings, start - 30 * 60000)).toBe(true);
  expect(callReminderDue(item, settings, start, { shownAt: start - 60000 })).toBe(false);
  expect(callReminderDue(item, settings, start, { shownAt: start, dismissed: true, snoozeUntil: start - 1 })).toBe(false);
  expect(callReminderDue(item, settings, start, { shownAt: start, snoozeUntil: start + 60000 })).toBe(false);
  expect(callReminderDue(item, settings, start + 60000, { shownAt: start, snoozeUntil: start + 60000 })).toBe(true);
  expect(callReminderKey({ ...item, startsAt: new Date(start + 60000).toISOString() }, settings)).not.toBe(callReminderKey(item, settings));
});

it("preserves start-time reminders and catch-up after automatic feedback transition", () => {
  const data = callCalendarSchema.parse({ calls: [{ ...call(), reminderMinutes: 0 }] });
  const item = applyCallOutcomeRules(data, start).calls[0];
  expect(item.outcome).toBe("Awaiting feedback");
  expect(callReminderDue(item, settings, start - 1)).toBe(false);
  expect(callReminderDue(item, settings, start)).toBe(true);
  expect(callReminderDue(item, settings, start + 4 * 60000)).toBe(true);
  expect(callReminderDue(item, settings, start + 6 * 60000)).toBe(false);
  expect(callReminderDue(item, settings, start, { shownAt: start })).toBe(false);
  for (const outcome of ["Passed", "Failed", "Cancelled", "No show"] as const)
    expect(callReminderDue({ ...item, outcome }, settings, start)).toBe(false);
});

it("expands public profile, job and interview variables literally without evaluating prompt content", () => {
  const item = call();
  const profile = profileSchema.parse({ id: item.profileId, name: "Candidate Name", preferredName: "Cam", email: "cam@example.com", skills: ["React", "TypeScript"], createdAt: 1, updatedAt: 1 });
  const job = applicationSchema.parse({ id: randomUUID(), profileId: item.profileId, company: "Example", title: "Engineer", description: "Build React apps. Literal $& and {{userName}} stay in source text.", date: "2026-11-03", createdAt: 1, updatedAt: 1 });
  const result = buildInterviewPrompt("{{userName}} | {{profile.email}} | {{jobDescription}} | {{interviewTime}} | {{timezone}} | {{unknown}}", item, profile, job);
  expect(result).toContain("Cam | cam@example.com | Build React apps. Literal $& and {{userName}} stay in source text.");
  expect(result).toContain("9:00 AM | America/Los_Angeles");
  expect(result).toContain("{{unknown}}");
  expect(buildInterviewPrompt("{{userName}}/{{jobDescription}}", item)).toBe("{{userName}}/{{jobDescription}}");
  expect(buildInterviewPrompt("{{jobDescription}}", { ...item, jobDescription: "Manually pasted job description" })).toBe("Manually pasted job description");
});

it("migrates saved calendars with reminders off and preserves labels and per-call overrides", () => {
  expect(callCalendarSchema.parse({}).reminders.enabled).toBe(false);
  expect(callReminderSettingsSchema.parse({}).minutesBefore).toBe(10);
  expect(callReminderSettingsSchema.parse({ minutesBefore: 15 }).minutesBefore).toBe(15);
  const parsed = callCalendarSchema.parse({ calls: [{ ...call(), reminderMinutes: 5 }], preferences: { timezones: ["America/Los_Angeles"], timezoneLabels: { "America/Los_Angeles": "Home" } }, reminders: { enabled: true, minutesBefore: 15, promptTemplate: "Hello {{userName}}" } });
  expect(parsed.calls[0].reminderMinutes).toBe(5);
  expect(parsed.preferences.timezoneLabels["America/Los_Angeles"]).toBe("Home");
  expect(parsed.reminders.promptTemplate).toBe("Hello {{userName}}");
});

it("supports named prompts, per-interview selection, and the supplied resume-based template", () => {
  const a = randomUUID(), b = randomUUID(), item = { ...call(), applicationId: randomUUID(), promptId: b, interviewerTitle: "Engineering manager" };
  const profile = profileSchema.parse({ id: item.profileId, name: "Cam", employment: [{ id: randomUUID(), company: "Past Company", role: "Engineer", dates: "2022–2025", details: "Built React services." }], createdAt: 1, updatedAt: 1 });
  const data = callCalendarSchema.parse({ calls: [item], reminders: { enabled: true, prompts: [{ id: a, name: "Technical", template: "Technical {{userName}}" }, { id: b, name: "Behavioral", template: "{{resume}}\n{{interviewerTitle}}" }], defaultPromptId: a } });
  const repo = { profiles: () => [profile], application: () => undefined, db: { connection: { prepare: () => ({ get: () => ({ html: "<html><head><style>body{color:red}</style></head><body><h1>Cam</h1><p>Tailored React &amp; TypeScript resume.</p><script>privateScript()</script></body></html>" }) }) } } } as unknown as CareerRepository;
  const payload = interviewReminderPayload(data, repo, item.id);
  expect(payload.prompts).toHaveLength(2);
  expect(payload.promptId).toBe(b);
  expect(payload.prompt).toContain("Tailored React & TypeScript resume.");
  expect(payload.prompt).toContain("Engineering manager");
  expect(payload.prompt).not.toContain("color:red");
  expect(payload.prompt).not.toContain("privateScript");
  expect(defaultInterviewPrompt).toContain("humanized oral answers");
  expect(defaultInterviewPrompt).toContain("{{resume}}");
  expect(getInterviewPrompts(callReminderSettingsSchema.parse({ promptTemplate: "Old custom prompt" }))[0].template).toBe("Old custom prompt");
  expect(buildInterviewPrompt("{{resume}}", item, profile)).toContain("Past Company");
  expect(interviewResumeText("<p>Hello &amp; welcome</p>")).toBe("Hello & welcome");
});

it("moves calls to feedback at start time, automatically fails overdue feedback, and preserves explicit results", () => {
  const item = call();
  const data = callCalendarSchema.parse({ calls: [item, { ...item, id: randomUUID(), outcome: "Passed" }, { ...item, id: randomUUID(), outcome: "Cancelled" }] });
  expect(applyCallOutcomeRules(data, start - 1)).toBe(data);
  const ended = applyCallOutcomeRules(data, start);
  expect(ended.calls[0].outcome).toBe("Awaiting feedback");
  const beforeDeadline = applyCallOutcomeRules(ended, start + 30 * 60000 + 7 * 86400000 - 1);
  expect(beforeDeadline.calls[0].outcome).toBe("Awaiting feedback");
  const failed = applyCallOutcomeRules(ended, start + 30 * 60000 + 7 * 86400000);
  expect(failed.calls[0]).toMatchObject({ outcome: "Failed", autoFailed: true });
  expect(failed.calls[1].outcome).toBe("Passed");
  expect(failed.calls[2].outcome).toBe("Cancelled");
});

it("allows configurable waiting periods and global or per-call automation opt-outs", () => {
  const item = { ...call(), outcome: "Awaiting feedback" as const };
  const data = callCalendarSchema.parse({ calls: [item, { ...item, id: randomUUID(), autoFail: false }], outcomeRules: { feedbackDays: 2 } });
  const result = applyCallOutcomeRules(data, start + 30 * 60000 + 2 * 86400000);
  expect(result.calls[0].outcome).toBe("Failed");
  expect(result.calls[1].outcome).toBe("Awaiting feedback");
  expect(applyCallOutcomeRules({ ...data, outcomeRules: { ...data.outcomeRules, autoFail: false } }, start + 30 * 60000 + 9 * 86400000).calls[0].outcome).toBe("Awaiting feedback");
  const manual = callCalendarSchema.parse({ calls: [call()], outcomeRules: { awaitFeedbackAfterEnd: false, autoFail: false } });
  expect(applyCallOutcomeRules(manual, start)).toBe(manual);
  expect(applyCallOutcomeRules(manual, start + 10 * 86400000)).toBe(manual);
});
