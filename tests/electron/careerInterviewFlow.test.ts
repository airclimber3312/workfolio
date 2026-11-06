import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { callSchema, interviewStages } from "../../shared/careerCalls";
import { callWithinPeriod, canScheduleNextRound, careerProfileCalls, deleteInterviewCalls, interviewChartScale, interviewJourneys, interviewStats, interviewType } from "../../shared/careerInterviewFlow";

const profileId = randomUUID(), applicationId = randomUUID();
const call = (values: Record<string, unknown> = {}) => callSchema.parse({ id: randomUUID(), profileId, company: "Example", title: "Engineer", stage: "Intro", startsAt: "2026-11-01T18:00:00Z", duration: 30, outcome: "Passed", ...values });

it("reconnects branches through deleted middle steps without changing surviving results or metadata", () => {
  const first = call(), middle = call({ previousCallId: first.id }), secondMiddle = call({ previousCallId: middle.id });
  const last = call({ previousCallId: secondMiddle.id, notes: "Keep feedback", outcome: "Awaiting feedback" }), branch = call({ previousCallId: middle.id });
  const source = [first, middle, secondMiddle, last, branch];
  const result = deleteInterviewCalls(source, new Set([middle.id, secondMiddle.id]));
  expect(result).toEqual([first, { ...last, previousCallId: first.id }, { ...branch, previousCallId: first.id }]);
  expect(source[3].previousCallId).toBe(secondMiddle.id);
});

it("clears links when deleting the first step and leaves the rest unchanged when deleting the last", () => {
  const first = call(), middle = call({ previousCallId: first.id }), last = call({ previousCallId: middle.id });
  const { previousCallId: _previous, ...unlinked } = middle;
  expect(deleteInterviewCalls([first, middle, last], new Set([first.id]))).toEqual([unlinked, last]);
  expect(deleteInterviewCalls([first, middle, last], new Set([last.id]))).toEqual([first, middle]);
  expect(deleteInterviewCalls([first, middle, last], new Set([first.id, middle.id, last.id]))).toEqual([]);
});

it("does not bridge profiles or retain dangling, cyclic or self links through deleted steps", () => {
  const middle = call(), last = call({ previousCallId: middle.id });
  for (const previousCallId of [randomUUID(), middle.id, last.id]) {
    const broken = { ...middle, previousCallId };
    expect(deleteInterviewCalls([broken, last], new Set([middle.id]))[0].previousCallId).toBeUndefined();
  }
  const other = call({ profileId: randomUUID() });
  expect(deleteInterviewCalls([other, { ...middle, previousCallId: other.id }, last], new Set([middle.id]))[1].previousCallId).toBeUndefined();
});

it("excludes calendar-only and deleted profile calls from every analytics aggregation", () => {
  const career = call(), guest = call({ profileId: randomUUID(), outcome: "Failed" });
  const removed = call({ profileId: randomUUID(), outcome: "No show" });
  expect(careerProfileCalls([career, guest, removed], [{ id: profileId }])).toEqual([career]);
  expect(interviewStats(careerProfileCalls([career, guest, removed], [{ id: profileId }])).passRate).toBe(100);
  expect(careerProfileCalls([guest], [])).toEqual([]);
});

it.each([0, 1, 2, 5, 53, 50000])("provides integer Y-axis ticks that cover %s interviews", maximum => {
  const scale = interviewChartScale(maximum);
  expect(scale.max).toBeGreaterThanOrEqual(Math.max(1, maximum));
  expect(scale.ticks[0]).toBe(0);
  expect(scale.ticks.at(-1)).toBe(scale.max);
  expect(scale.ticks.length).toBeLessThanOrEqual(6);
  expect(scale.ticks.every(Number.isInteger)).toBe(true);
});

it("blocks next rounds after Failed and No show outcomes", () => {
  for (const outcome of ["Failed", "No show"] as const) expect(canScheduleNextRound({ outcome })).toBe(false);
  for (const outcome of ["Scheduled", "Awaiting feedback", "Passed", "Cancelled"] as const) expect(canScheduleNextRound({ outcome })).toBe(true);
});

it("treats Offer as the final step regardless of its outcome", () => {
  for (const outcome of ["Scheduled", "Awaiting feedback", "Passed", "Failed", "Cancelled", "No show"] as const)
    expect(canScheduleNextRound({ stage: "Offer", outcome })).toBe(false);
  expect(canScheduleNextRound({ stage: "Reference", outcome: "Passed" })).toBe(true);
});

it("uses inclusive local calendar dates for period filtering and supports one-sided ranges", () => {
  const from = "2026-11-05", to = "2026-11-05", zone = "America/Los_Angeles";
  expect(callWithinPeriod(call({ startsAt: "2026-11-05T07:59:59Z" }), from, to, zone)).toBe(false);
  expect(callWithinPeriod(call({ startsAt: "2026-11-05T08:00:00Z" }), from, to, zone)).toBe(true);
  expect(callWithinPeriod(call({ startsAt: "2026-11-06T07:59:59Z" }), from, to, zone)).toBe(true);
  expect(callWithinPeriod(call({ startsAt: "2026-11-06T08:00:00Z" }), from, to, zone)).toBe(false);
  expect(callWithinPeriod(call(), "", "", zone)).toBe(true);
  expect(callWithinPeriod(call(), "2026-11-01", "", zone)).toBe(true);
  expect(callWithinPeriod(call(), "", "2026-11-01", zone)).toBe(true);
  expect(callWithinPeriod(call(), "2026-11-06", "2026-11-05", zone)).toBe(false);
});

it("includes both repeated hours during daylight-saving fallback in the selected date", () => {
  for (const startsAt of ["2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z"])
    expect(callWithinPeriod({ startsAt }, "2026-11-01", "2026-11-01", "America/Los_Angeles")).toBe(true);
});

it("keeps explicit links and hides next-round actions for all but the latest round", () => {
  const first = call(), second = call({ previousCallId: first.id, stage: "Technical", startsAt: "2026-11-02T18:00:00Z" });
  const last = call({ previousCallId: second.id, stage: "Culture", startsAt: "2026-11-06T18:00:00Z", outcome: "Scheduled" });
  const flow = interviewJourneys([last, first, second]);
  expect(flow.journeys).toHaveLength(1);
  expect(flow.byCall.get(first.id)?.map(call => call.id)).toEqual([first.id, second.id, last.id]);
  expect(flow.hasNext).toEqual(new Set([first.id, second.id]));
  const deleted = interviewJourneys([first, second]);
  expect(deleted.hasNext.has(second.id)).toBe(false);
});

it("finds independently added rounds by job ID and keeps different jobs and profiles separate", () => {
  const first = call({ applicationId }), next = call({ applicationId, startsAt: "2026-11-02T18:00:00Z" });
  const otherJob = call({ applicationId: randomUUID() }), otherProfile = call({ profileId: randomUUID(), applicationId });
  const flow = interviewJourneys([first, next, otherJob, otherProfile]);
  expect(flow.journeys).toHaveLength(3);
  expect(flow.byCall.get(first.id)).toHaveLength(2);
  expect(flow.hasNext.has(first.id)).toBe(true);
  expect(flow.hasNext.has(otherJob.id)).toBe(false);
});

it("connects manual and linked rounds with an unambiguous job URL and normalizes manual titles", () => {
  const first = call({ applicationId, jobUrl: "https://example.com/jobs/1" });
  const next = call({ jobUrl: "https://example.com/jobs/1?utm_source=mail", startsAt: "2026-11-02T18:00:00Z" });
  const manual = call({ company: " Manual Inc ", title: "Senior  engineer" });
  const manualNext = call({ company: "manual inc", title: "senior engineer", startsAt: "2026-11-02T18:00:00Z" });
  expect(interviewJourneys([next, first, manualNext, manual]).journeys.map(group => group.length).sort()).toEqual([2, 2]);
});

it("does not merge distinct applications sharing a URL or unnamed manual interviews", () => {
  const records = [call({ applicationId, jobUrl: "https://example.com/job" }), call({ applicationId: randomUUID(), jobUrl: "https://example.com/job" }), call({ jobUrl: "https://example.com/job" }), call({ title: "" }), call({ title: "" })];
  expect(interviewJourneys(records).journeys).toHaveLength(5);
});

it("handles dangling links, cross-profile links and cycles without hanging", () => {
  const first = call({ title: "" }), second = call({ title: "", previousCallId: first.id });
  first.previousCallId = second.id;
  const other = call({ profileId: randomUUID(), previousCallId: first.id });
  const dangling = call({ title: "", previousCallId: randomUUID() });
  const flow = interviewJourneys([first, second, other, dangling]);
  expect(flow.journeys).toHaveLength(3);
  expect(flow.byCall.get(first.id)).toHaveLength(2);
  expect(flow.byCall.get(other.id)).toHaveLength(1);
});

it("calculates pass rate only from passed and failed calls and counts future schedules", () => {
  const records = ["Passed", "Passed", "Failed", "Awaiting feedback", "Cancelled", "No show", "Scheduled"].map(outcome => call({ outcome, startsAt: "2026-11-06T18:00:00Z" }));
  expect(interviewStats(records, Date.parse("2026-11-05T18:00:00Z"))).toEqual({ total: 7, passed: 2, failed: 1, feedback: 1, cancelled: 1, noShow: 1, upcoming: 1, passRate: 67 });
  expect(interviewStats([]).passRate).toBeNull();
  expect(interviewStats([call({ outcome: "Scheduled" })], Date.parse("2026-11-05T18:00:00Z")).upcoming).toBe(0);
});

it("provides the simplified type list and groups common legacy type spellings", () => {
  expect(interviewStages).toEqual(["Intro", "HR", "Assessment", "Culture", "Technical", "Live Coding", "System Design", "Final", "Reference", "Offer"]);
  for (const [input, expected] of [["tech", "Technical"], ["HR interview", "HR"], ["Culture fit", "Culture"], ["Behavioural", "Culture"], ["Recruiter", "Intro"], ["Hiring manager", "HR"], ["System design", "System Design"], ["Custom round", "Custom round"]])
    expect(interviewType(input)).toBe(expected);
});
