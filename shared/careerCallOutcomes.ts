import { z } from "zod";
import type { CallCalendarData, CareerCall } from "./careerCalls";
import { normalizedJobUrl } from "./careerRules";
import { interviewRecordTime, isUntimedInterviewStage } from "./careerInterviewTypes";

export const callOutcomeRulesSchema = z.object({
  // Keep the saved preference key for compatibility; the cutoff is now start time.
  awaitFeedbackAfterEnd: z.boolean().default(true),
  autoFail: z.boolean().default(true),
  feedbackDays: z.number().int().min(1).max(365).default(7),
});
export type CallOutcomeRules = z.infer<typeof callOutcomeRulesSchema>;

export const callHasStarted = (call: Pick<CareerCall, "startsAt"> & Partial<Pick<CareerCall, "stage">>, now = Date.now()) => isUntimedInterviewStage(call.stage) || Date.parse(call.startsAt) <= now;

export function callOutcomesAtTime(call: Pick<CareerCall, "startsAt" | "duration"> & Partial<Pick<CareerCall, "stage">>, now = Date.now()): CareerCall["outcome"][] {
  if (isUntimedInterviewStage(call.stage)) return ["Awaiting feedback", "Passed", "Failed", "Cancelled"];
  return callHasStarted(call, now) ? ["Awaiting feedback", "Passed", "Failed", "Cancelled", "No show"] : ["Scheduled", "Cancelled"];
}

export function callOutcomeAtTime(call: Pick<CareerCall, "startsAt" | "duration" | "outcome"> & Partial<Pick<CareerCall, "stage">>, now = Date.now()): CareerCall["outcome"] {
  const allowed = callOutcomesAtTime(call, now);
  return allowed.includes(call.outcome) ? call.outcome : allowed[0];
}

/** Advance earlier rounds only when a new round is saved, never when merely opening its dialog. */
export function passPreviousCallRounds(calls: CareerCall[], next: CareerCall): CareerCall[] {
  if (!["Scheduled", "Awaiting feedback", "Passed"].includes(next.outcome)) return calls;
  const ancestors = new Set<string>(), byId = new Map(calls.map(call => [call.id, call]));
  let previous = next.previousCallId;
  while (previous && !ancestors.has(previous)) {
    const call = byId.get(previous);
    if (!call || call.profileId !== next.profileId) break;
    ancestors.add(previous); previous = call.previousCallId;
  }
  const text = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const sameJob = (call: CareerCall) => {
    if (call.profileId !== next.profileId) return false;
    if (call.applicationId && next.applicationId) return call.applicationId === next.applicationId;
    if (call.jobUrl && next.jobUrl) return normalizedJobUrl(call.jobUrl) === normalizedJobUrl(next.jobUrl);
    if (call.applicationId || next.applicationId || text(call.company) !== text(next.company)) return false;
    return ancestors.has(call.id) || !!text(next.title) && text(call.title) === text(next.title);
  };
  return calls.map(call => {
    const later = isUntimedInterviewStage(next.stage) && ancestors.has(call.id) ? false : Date.parse(interviewRecordTime(call)) >= Date.parse(interviewRecordTime(next));
    if (call.outcome !== "Awaiting feedback" || call.id === next.id || later || !sameJob(call)) return call;
    const passed: CareerCall = { ...call, outcome: "Passed" };
    delete passed.autoFailed;
    return passed;
  });
}

export function applyCallOutcomeRules(data: CallCalendarData, now: number): CallCalendarData {
  let changed = false;
  const calls = data.calls.map(original => {
    if (isUntimedInterviewStage(original.stage)) return original;
    let call = original;
    const end = Date.parse(call.startsAt) + call.duration * 60000;
    if (call.outcome === "Scheduled" && callHasStarted(call, now) && data.outcomeRules.awaitFeedbackAfterEnd) call = { ...call, outcome: "Awaiting feedback" };
    if (call.outcome === "Awaiting feedback" && (call.autoFail ?? data.outcomeRules.autoFail) && end + data.outcomeRules.feedbackDays * 86400000 <= now) call = { ...call, outcome: "Failed", autoFailed: true };
    if (call !== original) changed = true;
    return call;
  });
  return changed ? { ...data, calls } : data;
}
