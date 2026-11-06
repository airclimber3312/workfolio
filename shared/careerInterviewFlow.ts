import type { CareerCall } from "./careerCalls";
import { normalizedJobUrl } from "./careerRules";
import { zonedCallInput } from "./careerCallTime";
import { interviewRecordTime, normalizeInterviewStage } from "./careerInterviewTypes";

export const canScheduleNextRound = (call: Pick<CareerCall, "outcome"> & Partial<Pick<CareerCall, "stage">>) => normalizeInterviewStage(call.stage || "") !== "Offer" && !["Failed", "No show"].includes(call.outcome);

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
  for (const call of calls) {
    const previous = call.previousCallId && byId.get(call.previousCallId);
    if (previous && previous.profileId === call.profileId) join(call.id, previous.id);
    const linkedApplications = call.jobUrl ? applicationsByUrl.get(call.profileId + ":" + normalizedJobUrl(call.jobUrl)) : undefined;
    const applicationId = call.applicationId || (linkedApplications?.size === 1 ? [...linkedApplications][0] : undefined);
    const identity = applicationId ? "app:" + applicationId
      : call.jobUrl ? "url:" + normalizedJobUrl(call.jobUrl)
      : call.title.trim() ? "manual:" + JSON.stringify([text(call.company), text(call.title)]) : undefined;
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
