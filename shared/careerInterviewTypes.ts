export const interviewStages = ["Intro", "HR", "Assessment", "Culture", "Technical", "Live Coding", "System Design", "Final", "Reference", "Offer"];

export function normalizeInterviewStage(stage: string) {
  const value = stage.trim(), key = value.toLowerCase();
  const legacy: Record<string, string> = { recruiter: "Intro", behavioral: "Culture", behavioural: "Culture", "hiring manager": "HR", tech: "Technical", "culture fit": "Culture" };
  return legacy[key] || interviewStages.find(type => type.toLowerCase() === key) || value;
}

export const isUntimedInterviewStage = (stage?: string) => ["Reference", "Offer"].includes(normalizeInterviewStage(stage || ""));
export const interviewRecordTime = (call: { stage?: string; startsAt: string; recordedAt?: string }) => isUntimedInterviewStage(call.stage) ? call.recordedAt || "" : call.startsAt;

/** A milestone needs a linked, past call in its ancestry, including Reference → Offer. */
export function canAddUntimedStep(previousId: string | undefined, profileId: string, calls: { id: string; profileId: string; previousCallId?: string; stage: string; startsAt: string; outcome?: string }[], now = Date.now()) {
  const byId = new Map(calls.map(call => [call.id, call])), seen = new Set<string>();
  while (previousId && !seen.has(previousId)) {
    seen.add(previousId);
    const previous = byId.get(previousId);
    if (!previous || previous.profileId !== profileId || normalizeInterviewStage(previous.stage) === "Offer" || ["Failed", "No show"].includes(previous.outcome || "")) return false;
    if (!isUntimedInterviewStage(previous.stage)) return Date.parse(previous.startsAt) <= now;
    previousId = previous.previousCallId;
  }
  return false;
}
