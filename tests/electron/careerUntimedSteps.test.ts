import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { callCalendarSchema, callSchema } from "../../shared/careerCalls";
import { canAddUntimedStep, interviewRecordTime } from "../../shared/careerInterviewTypes";
import { applyCallOutcomeRules, callHasStarted, callOutcomesAtTime } from "../../shared/careerCallOutcomes";
import { buildInterviewPrompt, callReminderDue, callReminderSettingsSchema } from "../../shared/careerCallReminders";
import { callWithinPeriod, interviewJourneys } from "../../shared/careerInterviewFlow";

const now = Date.parse("2026-11-05T18:00:00Z"), profileId = randomUUID();
const make = (value: Record<string, unknown> = {}) => callSchema.parse({ id: randomUUID(), profileId, company: "Example", title: "Engineer", stage: "Intro", startsAt: "2026-11-01T18:00:00Z", duration: 30, outcome: "Awaiting feedback", ...value });

it.each(["Reference", "Offer"])("treats %s as an untimed step and safely reads previously scheduled records", stage => {
  const step = make({ stage, outcome: "Scheduled", reminderMinutes: 10, meetingUrl: "https://example.com/meeting", autoFail: true });
  expect(step).toMatchObject({ stage, startsAt: "", duration: 0, recordedAt: "2026-11-01T18:00:00Z", outcome: "Awaiting feedback", reminderMinutes: null, meetingUrl: "", autoFail: false });
  expect(step.timezone).toBeUndefined();
  expect(callHasStarted(step, now)).toBe(true);
  expect(callOutcomesAtTime(step, now)).toEqual(["Awaiting feedback", "Passed", "Failed", "Cancelled"]);
  expect(callReminderDue(step, callReminderSettingsSchema.parse({ enabled: true }), now)).toBe(false);
  const data = callCalendarSchema.parse({ calls: [step], outcomeRules: { autoFail: true, feedbackDays: 1 } });
  expect(applyCallOutcomeRules(data, now + 365 * 86400000).calls[0].outcome).toBe("Awaiting feedback");
  expect(buildInterviewPrompt("{{interviewDate}} {{interviewTime}} {{duration}}", step)).toBe("{{interviewDate}} {{interviewTime}} {{duration}}");
});

it("requires real timing for call types and migrates removed type names", () => {
  expect(() => make({ startsAt: "", duration: 0 })).toThrow();
  for (const [stage, expected] of [["Recruiter", "Intro"], ["Behavioral", "Culture"], ["Hiring manager", "HR"], ["System design", "System Design"]]) expect(make({ stage }).stage).toBe(expected);
});

it("permits milestones only after a past call in the same profile, including Reference to Offer", () => {
  const first = make(), reference = make({ stage: "Reference", previousCallId: first.id });
  expect(canAddUntimedStep(undefined, profileId, [first], now)).toBe(false);
  expect(canAddUntimedStep(first.id, profileId, [first], now)).toBe(true);
  expect(canAddUntimedStep(first.id, randomUUID(), [first], now)).toBe(false);
  expect(canAddUntimedStep(first.id, profileId, [{ ...first, startsAt: "2026-11-06T18:00:00Z" }], now)).toBe(false);
  expect(canAddUntimedStep(first.id, profileId, [{ ...first, outcome: "Failed" }], now)).toBe(false);
  expect(canAddUntimedStep(reference.id, profileId, [first, reference], now)).toBe(true);
  expect(canAddUntimedStep(reference.id, profileId, [reference], now)).toBe(false);
  const offer = make({ stage: "Offer", previousCallId: reference.id });
  expect(canAddUntimedStep(offer.id, profileId, [first, reference, offer], now)).toBe(false);
});

it("keeps steps in flow order and filters by recorded date without a scheduled time", () => {
  const first = make(), reference = make({ stage: "Reference", startsAt: "", duration: 0, previousCallId: first.id, recordedAt: "2026-11-04T18:00:00Z" });
  const offer = make({ stage: "Offer", startsAt: "", duration: 0, previousCallId: reference.id, recordedAt: "2026-11-05T18:00:00Z" });
  expect(interviewRecordTime(reference)).toBe("2026-11-04T18:00:00Z");
  expect(interviewJourneys([offer, reference, first]).byCall.get(first.id)?.map(step => step.stage)).toEqual(["Intro", "Reference", "Offer"]);
  expect(callWithinPeriod(offer, "2026-11-05", "2026-11-05", "America/Los_Angeles")).toBe(true);
  expect(callWithinPeriod(offer, "2026-11-04", "2026-11-04", "America/Los_Angeles")).toBe(false);
});

it("orders a parent before its untimed follow-up even when both were recorded at the same instant", () => {
  const first = make(), reference = make({ id: "00000000-0000-4000-8000-000000000002", stage: "Reference", previousCallId: first.id, recordedAt: "2026-11-05T18:00:00Z" });
  const offer = make({ id: "00000000-0000-4000-8000-000000000001", stage: "Offer", previousCallId: reference.id, recordedAt: reference.recordedAt });
  expect(interviewJourneys([offer, reference, first]).byCall.get(first.id)?.map(step => step.stage)).toEqual(["Intro", "Reference", "Offer"]);
});
