import type { CareerCall } from "./careerCalls";
import { interviewJourneys } from "./careerInterviewFlow";
import { interviewRecordTime, isUntimedInterviewStage } from "./careerInterviewTypes";

export function detailedInterviewAnalytics(calls: CareerCall[], now: number) {
  const journeys = interviewJourneys(calls).journeys;
  const spans = journeys.map(records => records.map(call => Date.parse(interviewRecordTime(call))).filter(Number.isFinite).sort((a, b) => a - b))
    .filter(times => times.length > 1).map(times => (times.at(-1)! - times[0]) / 86400000);
  return {
    applications: journeys.length,
    companies: new Set(calls.map(call => call.company.trim().toLowerCase())).size,
    averageSteps: journeys.length ? calls.length / journeys.length : 0,
    averageSpanDays: spans.length ? spans.reduce((sum, days) => sum + days, 0) / spans.length : null,
    overdueFeedback: calls.filter(call => call.outcome === "Awaiting feedback" && now - Date.parse(interviewRecordTime(call)) >= 7 * 86400000).length,
    unloggedPastCalls: calls.filter(call => !isUntimedInterviewStage(call.stage) && call.outcome === "Scheduled" && Date.parse(call.startsAt) < now).length,
    depth: [1, 2, 3, 4, 5].map(round => ({ round, count: journeys.filter(records => records.length >= round).length })),
  };
}

export function interviewActivity(calls: CareerCall[], zone: string, period: "month" | "week") {
  const groups = new Map<string, CareerCall[]>();
  const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  for (const call of calls) {
    const time = Date.parse(interviewRecordTime(call)); if (!Number.isFinite(time)) continue;
    const day = dateFormat.format(new Date(time));
    let key = day.slice(0, 7);
    if (period === "week") {
      const date = new Date(day + "T12:00:00Z"); date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7); key = date.toISOString().slice(0, 10);
    }
    const records = groups.get(key) || []; records.push(call); groups.set(key, records);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, records]) => {
    const start = period === "month" ? key + "-01" : key, end = new Date(start + "T12:00:00Z");
    if (period === "month") { end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0); } else end.setUTCDate(end.getUTCDate() + 6);
    return { key, label: period === "month" ? new Date(start + "T12:00:00Z").toLocaleDateString("en", { timeZone: "UTC", month: "short", year: "numeric" }) : start,
      calls: records, start, end: end.toISOString().slice(0, 10) };
  });
}
