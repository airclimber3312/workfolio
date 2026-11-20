import { randomUUID } from "node:crypto";
import { Parser } from "htmlparser2";
import { salaryRangeLabel } from "../../../shared/careerSalary";
import type { CareerApplication } from "../../../shared/career";
import type { CareerRepository } from "./repository";
import { callSchema, isPhoneInterview, profileCallColor, type CallCalendarData, type InterviewJobContext } from "../../../shared/careerCalls";
import { buildInterviewPrompt, getInterviewPrompts, type CallReminderPayload } from "../../../shared/careerCallReminders";

export function interviewResumeText(html: string) {
  const chunks: string[] = [];
  const hidden = new Set(["head", "style", "script", "noscript"]), blocks = new Set(["p", "div", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "header", "footer", "tr", "ul", "ol", "table"]);
  let depth = 0;
  const parser = new Parser({
    onopentag: name => { if (hidden.has(name)) depth++; else if (!depth && blocks.has(name)) chunks.push("\n"); },
    onclosetag: name => { if (hidden.has(name)) depth = Math.max(0, depth - 1); else if (!depth && blocks.has(name)) chunks.push("\n"); else if (!depth && (name === "td" || name === "th")) chunks.push(" "); },
    ontext: text => { if (!depth) chunks.push(text); },
  }, { decodeEntities: true });
  parser.end(html);
  return chunks.join("").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function latestInterviewResume(repo: CareerRepository, profileId: string, applicationId: string) {
  const row = repo.db.connection.prepare("SELECT json_extract(data,'$.resumeHtml') AS html FROM career_documents WHERE profile_id=? AND application_id=? AND length(trim(coalesce(json_extract(data,'$.resumeHtml'),'')))>0 ORDER BY json_extract(data,'$.createdAt') DESC LIMIT 1").get(profileId, applicationId);
  return row?.html ? interviewResumeText(String(row.html)) : "";
}

export function interviewJobContext(repo: CareerRepository, profileId: string, applicationId: string): InterviewJobContext {
  repo.profile(profileId);
  let job: CareerApplication | undefined;
  try { job = repo.application(profileId, applicationId); } catch { /* Historical calls can outlive their job row. */ }
  const text = latestInterviewResume(repo, profileId, applicationId);
  let jobUrl = "";
  if (job?.url && job.url.length <= 4000 && /^https?:\/\//i.test(job.url)) {
    try { jobUrl = new URL(job.url).href; } catch { /* Ignore incomplete job links. */ }
  }
  return { jobDescription: job?.description || "", jobUrl, resumeText: text.slice(0, 100000), resumeTruncated: text.length > 100000, resumeUrl: job?.resumeUrl.slice(0, 4000) || "", resumeStack: job?.stack || "", salaryExpectation: job ? job.salaryText || salaryRangeLabel(job) : "" };
}

/** Resolve only local, public profile and cached application fields. Never sync Sheets. */
export function interviewReminderPayload(data: CallCalendarData, repo: CareerRepository, id?: string): CallReminderPayload {
  const profiles = repo.profiles();
  const call = id ? data.calls.find(call => call.id === id) : data.calls.filter(call => call.outcome === "Scheduled" && Date.parse(call.startsAt) >= Date.now()).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0] || callSchema.parse({
    id: randomUUID(), profileId: profiles[0]?.id || "00000000-0000-4000-8000-000000000000", company: "Your next opportunity", title: "Sample interview", stage: "Technical", startsAt: new Date(Date.now() + 10 * 60000).toISOString(), duration: 30, outcome: "Scheduled", notes: "You have this. Take a breath and get ready.",
  });
  if (!call) throw new Error("This interview is no longer available.");
  const profile = profiles.find(profile => profile.id === call.profileId);
  if (!profile) call.profileName = data.guestProfiles.find(profile => profile.id === call.profileId)?.name || call.profileName;
  let job: CareerApplication | undefined;
  if (call.applicationId) {
    try { job = repo.application(call.profileId, call.applicationId); } catch { /* Keep call history usable when an application is removed. */ }
  }
  const resumeText = call.applicationId ? latestInterviewResume(repo, call.profileId, call.applicationId) : undefined;
  const templates = getInterviewPrompts(data.reminders);
  const prompts = templates.map(item => {
    const text = buildInterviewPrompt(item.template, call, profile, job, data.preferences.timezones[0] || "UTC", resumeText);
    if (text.length > 1000000) throw new Error("The expanded reminder prompt is too long. Shorten the template or repeated variables.");
    return { id: item.id, name: item.name, text };
  });
  const selected = prompts.find(prompt => prompt.id === call.promptId) || prompts.find(prompt => prompt.id === data.reminders.defaultPromptId) || prompts[0];
  const profilePhone = isPhoneInterview(call) ? profile?.phone.trim() || "" : undefined;
  return { call, userName: profile?.preferredName || profile?.name || call.profileName || "Your profile", profilePhone, color: profileCallColor(call.profileId, data.colors), prompt: selected.text, promptId: selected.id, prompts, missingJobDescription: !(call.jobDescription || job?.description) && templates.some(item => /{{\s*(jobDescription|job\.description)\s*}}/.test(item.template)) };
}
