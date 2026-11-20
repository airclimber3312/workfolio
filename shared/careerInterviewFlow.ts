import type { CareerCall } from "./careerCalls";
import { normalizedJobUrl } from "./careerRules";
import { zonedCallInput } from "./careerCallTime";
import { canAddUntimedStep, interviewRecordTime, isUntimedInterviewStage, normalizeInterviewStage } from "./careerInterviewTypes";

export const canScheduleNextRound = (call: Pick<CareerCall, "outcome"> & Partial<Pick<CareerCall, "stage">>) => normalizeInterviewStage(call.stage || "") !== "Offer" && !["Failed", "No show"].includes(call.outcome);

/** Resolve placement by time across the entire job flow, validating both neighbors. */
export function placeInterviewCall(calls: CareerCall[], call: CareerCall, relativeToId: string) {
  const anchor = calls.find(item => item.id === relativeToId);
  if (!anchor) throw new Error("The selected interview no longer exists. Refresh and try again.");
  if (calls.some(item => item.id === call.id)) throw new Error("Use a new call when adding an interview step.");
  if (anchor.profileId !== call.profileId || anchor.applicationId !== call.applicationId) throw new Error("Use the same profile and linked job as the interview flow.");
  const journey = interviewJourneys(calls).byCall.get(anchor.id)!;
  let previous: CareerCall | undefined, next: CareerCall | undefined;
  if (isUntimedInterviewStage(call.stage)) {
    previous = journey.at(-1);
    if (!canAddUntimedStep(previous?.id, call.profileId, calls)) throw new Error("Reference and Offer can only follow a past interview, and Offer is the final step.");
  } else {
    const timed = journey.filter(item => !isUntimedInterviewStage(item.stage)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    const start = Date.parse(call.startsAt), end = start + call.duration * 60000;
    const index = timed.findIndex(item => Date.parse(item.startsAt) >= start);
    previous = index < 0 ? timed.at(-1) : timed[index - 1];
    next = index < 0 ? journey.find(item => isUntimedInterviewStage(item.stage)) : timed[index];
    if (previous && start < Date.parse(previous.startsAt) + previous.duration * 60000) throw new Error("This call overlaps the preceding interview. Choose a time after it ends.");
    if (next && end > Date.parse(interviewRecordTime(next))) throw new Error("This call overlaps or follows the next interview step. Choose an earlier time or shorter duration.");
    if (timed.some(item => start < Date.parse(item.startsAt) + item.duration * 60000 && end > Date.parse(item.startsAt))) throw new Error("This call overlaps an existing interview in this flow.");
  }
  if (previous && !canScheduleNextRound(previous)) throw new Error("A call cannot follow a Failed, No show or Offer step.");
  if (next && !canScheduleNextRound(call)) throw new Error("A Failed or No show call cannot precede another interview.");
  const inserted = { ...call, previousCallId: previous?.id };
  return { calls: [...calls.map(item => item.id === next?.id ? { ...item, previousCallId: inserted.id } : item), inserted], previous, next, inserted };
}

export function previousInterviewCall(calls: CareerCall[], current: CareerCall) {
  if (current.previousCallId) return calls.find(call => call.id === current.previousCallId && call.profileId === current.profileId);
  const journey = interviewJourneys(calls).byCall.get(current.id) || [];
  return journey[journey.findIndex(call => call.id === current.id) - 1];
}

export function previousInterviewTime(calls: CareerCall[], current: CareerCall) {
  if (isUntimedInterviewStage(current.stage)) throw new Error("Choose a timed interview to add a previous call.");
  const previous = previousInterviewCall(calls, current), end = Date.parse(current.startsAt);
  const available = previous ? Math.floor((end - Date.parse(previous.startsAt) - previous.duration * 60000) / 60000) : 30;
  if (!Number.isFinite(available) || available < 5) throw new Error("There is no room for another call between these interviews. Adjust their times first.");
  const duration = Math.min(30, available);
  return { startsAt: new Date(end - duration * 60000).toISOString(), duration };
}

/** Insert a new predecessor and reconnect the selected interview in one operation. */
export function insertPreviousInterviewCall(calls: CareerCall[], call: CareerCall, beforeId: string) {
  const current = calls.find(item => item.id === beforeId);
  if (!current) throw new Error("The selected interview no longer exists. Refresh and try again.");
  if (calls.some(item => item.id === call.id)) throw new Error("Use a new call when adding a previous interview.");
  if (current.profileId !== call.profileId || current.applicationId !== call.applicationId) throw new Error("A previous call must use the same profile and linked job.");
  if (isUntimedInterviewStage(current.stage) || isUntimedInterviewStage(call.stage)) throw new Error("Previous calls need a scheduled date and time. Reference and Offer are follow-up steps.");
  if (!canScheduleNextRound(call)) throw new Error("A Failed or No show call cannot precede another interview.");
  const previous = previousInterviewCall(calls, current);
  if (current.previousCallId && !previous) throw new Error("The previous interview link is unavailable. Refresh the interview flow first.");
  const start = Date.parse(call.startsAt), end = start + call.duration * 60000;
  if (end > Date.parse(current.startsAt)) throw new Error("The previous call must end at or before the selected interview starts.");
  if (previous && (!canScheduleNextRound(previous) || isUntimedInterviewStage(previous.stage))) throw new Error("A call cannot be inserted after a Failed, No show, Reference or Offer step.");
  if (previous && start < Date.parse(previous.startsAt) + previous.duration * 60000) throw new Error("The previous call must start after the preceding interview ends.");
  const inserted = { ...call, previousCallId: previous?.id };
  return [...calls.map(item => item.id === beforeId ? { ...item, previousCallId: inserted.id } : item), inserted];
}

/** Remove records while reconnecting each surviving child through deleted ancestors. */
export function deleteInterviewCalls(calls: CareerCall[], deleted: ReadonlySet<string>) {
  const byId = new Map(calls.map(call => [call.id, call]));
  return calls.filter(call => !deleted.has(call.id)).map(call => {
    if (!call.previousCallId || !deleted.has(call.previousCallId)) return call;
    let previousId: string | undefined = call.previousCallId;
    const visited = new Set([call.id]);
    while (previousId) {
      const previous = byId.get(previousId);
      if (visited.has(previousId) || !previous || previous.profileId !== call.profileId) { previousId = undefined; break; }
      visited.add(previousId);
      if (!deleted.has(previousId)) break;
      previousId = previous.previousCallId;
    }
    const next = { ...call };
    if (previousId) next.previousCallId = previousId;
    else delete next.previousCallId;
    return next;
  });
}

export function careerProfileCalls(calls: CareerCall[], profiles: { id: string }[]) {
  const ids = new Set(profiles.map(profile => profile.id));
  return calls.filter(call => ids.has(call.profileId));
}

export function interviewChartScale(maximum: number) {
  const rough = Math.max(1, maximum / 4), magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find(value => value * magnitude >= rough)! * magnitude;
  const max = Math.max(step, Math.ceil(maximum / step) * step);
  return { max, ticks: Array.from({ length: max / step + 1 }, (_, index) => index * step) };
}

export function callWithinPeriod(call: Pick<CareerCall, "startsAt"> & Partial<Pick<CareerCall, "stage" | "recordedAt">>, from: string, to: string, zone: string) {
  if (!from && !to) return true;
  if (from && to && from > to) return false;
  const time = interviewRecordTime(call);
  if (!time) return false;
  const day = zonedCallInput(time, zone).slice(0, 10);
  return (!from || day >= from) && (!to || day <= to);
}

/** Explicit round links take precedence; job identities connect older, unlinked records. */
export function interviewJourneys(calls: CareerCall[]) {
  const parents = new Map(calls.map(call => [call.id, call.id]));
  const byId = new Map(calls.map(call => [call.id, call]));
  const root = (id: string): string => {
    let current = id;
    while (parents.get(current) !== current) current = parents.get(current)!;
    while (id !== current) { const next = parents.get(id)!; parents.set(id, current); id = next; }
    return current;
  };
  const join = (a: string, b: string) => { parents.set(root(a), root(b)); };
  const identities = new Map<string, string>();
  const text = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const applicationsByUrl = new Map<string, Set<string>>();
  for (const call of calls) if (call.applicationId && call.jobUrl) {
    const key = call.profileId + ":" + normalizedJobUrl(call.jobUrl), ids = applicationsByUrl.get(key) || new Set<string>();
    ids.add(call.applicationId); applicationsByUrl.set(key, ids);
  }
  const roleKey=(call:CareerCall)=>JSON.stringify([call.profileId,text(call.company),text(call.title)]);
  const linkedIdentity=(call:CareerCall)=>{
    const linkedApplications=call.jobUrl?applicationsByUrl.get(call.profileId+":"+normalizedJobUrl(call.jobUrl)):undefined;
    const applicationId=call.applicationId||(linkedApplications?.size===1?[...linkedApplications][0]:undefined);
    return applicationId?"app:"+applicationId:call.jobUrl?"url:"+normalizedJobUrl(call.jobUrl):undefined;
  };
  const jobsByRole=new Map<string,Set<string>>();
  for(const call of calls){
    const identity=linkedIdentity(call);
    if(!identity||!call.company.trim()||!call.title.trim())continue;
    const key=roleKey(call), jobs=jobsByRole.get(key)??new Set<string>();
    jobs.add(identity);
    jobsByRole.set(key,jobs);
  }
  for (const call of calls) {
    const previous = call.previousCallId && byId.get(call.previousCallId);
    if (previous && previous.profileId === call.profileId) join(call.id, previous.id);
    const keyForRole=roleKey(call), jobCandidates=jobsByRole.get(keyForRole);
    const identity=linkedIdentity(call)??(jobCandidates?.size===1?[...jobCandidates][0]:
      call.company.trim()&&call.title.trim()?"manual:"+keyForRole:undefined);
    if (!identity) continue;
    const key = call.profileId + ":" + identity, first = identities.get(key);
    if (first) join(call.id, first); else identities.set(key, call.id);
  }
  const groups = new Map<string, CareerCall[]>();
  for (const call of calls) { const key = root(call.id), group = groups.get(key) || []; group.push(call); groups.set(key, group); }
  const byCall = new Map<string, CareerCall[]>(), hasNext = new Set<string>();
  const journeys = [...groups.values()].map(records => {
    records.sort((a, b) => (Date.parse(interviewRecordTime(a)) || 0) - (Date.parse(interviewRecordTime(b)) || 0) || a.id.localeCompare(b.id));
    const group: CareerCall[] = [], included = new Set(records.map(call => call.id)), ordered = new Set<string>();
    for (const call of records) {
      const chain: CareerCall[] = [], visiting = new Set<string>();
      let current: CareerCall | undefined = call;
      while (current && included.has(current.id) && !ordered.has(current.id) && !visiting.has(current.id)) {
        visiting.add(current.id); chain.push(current);
        current = current.previousCallId ? byId.get(current.previousCallId) : undefined;
      }
      while (chain.length) { const item = chain.pop()!; ordered.add(item.id); group.push(item); }
    }
    group.forEach((call, index) => {
      byCall.set(call.id, group);
      if (index < group.length - 1) hasNext.add(call.id);
      if (call.previousCallId && byId.get(call.previousCallId)?.profileId === call.profileId) hasNext.add(call.previousCallId);
    });
    return group;
  });
  return { journeys, byCall, hasNext };
}

export function interviewStats(calls: CareerCall[], now = Date.now()) {
  const count = (outcome: CareerCall["outcome"]) => calls.filter(call => call.outcome === outcome).length;
  const passed = count("Passed"), failed = count("Failed");
  return { total: calls.length, passed, failed, feedback: count("Awaiting feedback"), cancelled: count("Cancelled"),
    noShow: count("No show"), upcoming: calls.filter(call => call.outcome === "Scheduled" && Date.parse(call.startsAt) > now).length,
    passRate: passed + failed ? Math.round(passed / (passed + failed) * 100) : null };
}

/** Normalize common type spellings for analytics without changing saved labels. */
export function interviewType(stage: string) {
  const name = stage.trim().toLowerCase();
  if (/^(tech|technical)( interview| round)?$/.test(name)) return "Technical";
  if (/^(culture|cultural)( fit| interview| round)?$/.test(name)) return "Culture";
  if (/^behavio[u]?ral( interview| round)?$/.test(name)) return "Culture";
  if (/^(intro|introduction)( call| interview| round)?$/.test(name)) return "Intro";
  if (/^hr( call| interview| round)?$/.test(name)) return "HR";
  return normalizeInterviewStage(stage) || "Other";
}
