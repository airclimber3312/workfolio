import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { callSchema } from "../../shared/careerCalls";
import { detailedInterviewAnalytics, interviewActivity } from "../../shared/careerInterviewAnalytics";

const profileId = randomUUID();
const call = (values: Record<string, unknown> = {}) => callSchema.parse({ id: randomUUID(), profileId, company: "Example", title: "Engineer", stage: "Technical", startsAt: "2026-11-01T18:00:00Z", duration: 30, outcome: "Passed", ...values });
it("distinguishes applications, company counts, recorded depth and unresolved outcomes", () => {
  const applicationId = randomUUID(), first = call({ applicationId });
  const second = call({ applicationId, previousCallId: first.id, startsAt: "2026-11-03T18:00:00Z", outcome: "Awaiting feedback" });
  const third = call({ applicationId: randomUUID(), company: "Other", outcome: "Scheduled" });
  const stats = detailedInterviewAnalytics([first, second, third], Date.parse("2026-11-13T18:00:00Z"));
  expect(stats).toMatchObject({ applications: 2, companies: 2, averageSteps: 1.5, averageSpanDays: 2, overdueFeedback: 1, unloggedPastCalls: 1 });
  expect(stats.depth.map(item => item.count)).toEqual([2, 1, 0, 0, 0]);
});
it("groups activity in the selected timezone and uses correct month and week boundaries", () => {
  const calls = [call({ startsAt: "2026-11-01T00:30:00Z" }), call({ startsAt: "2026-11-02T18:00:00Z" })];
  const months = interviewActivity(calls, "America/Los_Angeles", "month");
  expect(months.map(item => [item.start, item.end, item.calls.length])).toEqual([["2026-10-01", "2026-10-31", 1], ["2026-11-01", "2026-11-30", 1]]);
  expect(interviewActivity(calls, "America/Los_Angeles", "week").map(item => [item.start, item.end])).toEqual([["2026-10-26", "2026-11-01"], ["2026-11-02", "2026-11-08"]]);
  expect(detailedInterviewAnalytics([], Date.now()).averageSpanDays).toBeNull();
});
