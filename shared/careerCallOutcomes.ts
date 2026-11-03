import { z } from "zod";
import type { CallCalendarData } from "./careerCalls";

export const callOutcomeRulesSchema = z.object({
  awaitFeedbackAfterEnd: z.boolean().default(true),
  autoFail: z.boolean().default(true),
  feedbackDays: z.number().int().min(1).max(365).default(7),
});
export type CallOutcomeRules = z.infer<typeof callOutcomeRulesSchema>;

export function applyCallOutcomeRules(data: CallCalendarData, now: number): CallCalendarData {
  let changed = false;
  const calls = data.calls.map(original => {
    let call = original;
    const end = Date.parse(call.startsAt) + call.duration * 60000;
    if (call.outcome === "Scheduled" && end <= now && data.outcomeRules.awaitFeedbackAfterEnd) call = { ...call, outcome: "Awaiting feedback" };
    if (call.outcome === "Awaiting feedback" && (call.autoFail ?? data.outcomeRules.autoFail) && end + data.outcomeRules.feedbackDays * 86400000 <= now) call = { ...call, outcome: "Failed", autoFailed: true };
    if (call !== original) changed = true;
    return call;
  });
  return changed ? { ...data, calls } : data;
}
