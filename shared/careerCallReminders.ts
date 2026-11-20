import { z } from "zod";
import type { CareerApplication, CareerProfile } from "./career";
import type { CareerCall } from "./careerCalls";
import { callTimeLabel } from "./careerCallTime";
import { salaryRangeLabel } from "./careerSalary";
import { isUntimedInterviewStage } from "./careerInterviewTypes";

export const defaultInterviewPrompt = `### Persona
You are my interview assistant.

### Task
Please give me humanized oral answers to my questions in 5 or 6 sentences.
Please use super easy words and medium sentences.
Please make the answer based on the resume's company experience with examples so that the interviewer can get an overview about my experience quickly, while referring the job description.

### Interviewer
[Interviewer Name: {{interviewer}}][{{interviewerTitle}}]
If an interviewer is a technical guy and interview is a kind of project experience deep dive interview or technical interview, explain in deep details with technical keywords.
If it's behavioral question or HR question, explain in details with STAR method with technical keywords

### Constraints
Please don't give me high level answer.
Your answer should makes sense and sounds reasonsable to an interviewer's question for the experience and mix of technologies and methods you used to solve the problem.

### Job description
{{jobDescription}}

### My Resume
{{resume}}`;

export const interviewPromptSchema = z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(80), template: z.string().max(100000) });
export type InterviewPrompt = z.infer<typeof interviewPromptSchema>;

export const callReminderSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  minutesBefore: z.number().int().min(0).max(10080).default(10),
  promptTemplate: z.string().max(100000).default(defaultInterviewPrompt),
  prompts: z.array(interviewPromptSchema).max(30).default([]).refine(prompts => new Set(prompts.map(prompt => prompt.id)).size === prompts.length, "Prompt IDs must be unique."),
  defaultPromptId: z.string().uuid().optional(),
}).refine(value => !value.defaultPromptId || value.prompts.some(prompt => prompt.id === value.defaultPromptId), "Choose a default prompt from the library.");
export type CallReminderSettings = z.infer<typeof callReminderSettingsSchema>;
export type CallReminderPayload = { call: CareerCall; userName: string; profilePhone?: string; color: string; prompt: string; promptId: string; prompts: { id: string; name: string; text: string }[]; missingJobDescription: boolean };
export type CallReminderSnapshot = { settings: CallReminderSettings; calls: CareerCall[] };
export const interviewPromptVariables = ["userName", "profileName", "firstName", "lastName", "email", "phone", "location", "skills", "experience", "resume", "resumeUrl", "resumeStack", "salaryExpectation", "company", "jobTitle", "jobDescription", "jobUrl", "interviewStage", "interviewDate", "interviewTime", "duration", "timezone", "interviewer", "interviewerTitle", "meetingUrl", "notes"];
export type CallReminderReceipt = { shownAt: number; snoozeUntil?: number; dismissed?: boolean };
export const getInterviewPrompts = (settings: CallReminderSettings): InterviewPrompt[] => settings.prompts.length ? settings.prompts : [{ id: "00000000-0000-4000-8000-000000000001", name: "Interview assistant", template: settings.promptTemplate }];

export function profileInterviewResume(profile?: CareerProfile) {
  if (!profile) return "";
  return [profile.name, profile.summary, profile.skills.length ? "Skills: " + profile.skills.join(", ") : "", profile.experience,
    ...profile.employment.map(role => [role.company, role.role, role.dates, role.projectName, role.details].filter(Boolean).join("\n")),
    ...profile.educationRecords.map(record => [record.school, record.degree, record.discipline, record.dates].filter(Boolean).join(" · ")),
  ].filter(Boolean).join("\n\n");
}

export function callReminderKey(call: CareerCall, settings: CallReminderSettings) {
  return `${call.id}:${call.startsAt}:${call.reminderMinutes ?? settings.minutesBefore}`;
}

export function callReminderDue(call: CareerCall, settings: CallReminderSettings, now: number, receipt?: CallReminderReceipt) {
  if (isUntimedInterviewStage(call.stage)) return false;
  const start = Date.parse(call.startsAt), end = start + call.duration * 60000;
  // Start-time outcome maintenance must not swallow a zero-minute reminder or
  // the existing five-minute catch-up window after an app restart.
  if (!settings.enabled || !(call.outcome === "Scheduled" || call.outcome === "Awaiting feedback" && now >= start) || call.reminderMinutes === null) return false;
  if (now >= end || receipt?.dismissed) return false;
  if (receipt) return receipt.snoozeUntil !== undefined && now >= receipt.snoozeUntil;
  const lead = call.reminderMinutes ?? settings.minutesBefore;
  return now >= start - lead * 60000 && now <= start + 5 * 60000;
}

export function buildInterviewPrompt(template: string, call: CareerCall, profile?: CareerProfile, job?: CareerApplication, displayZone = "UTC", resumeText?: string) {
  const zone = call.timezone || profile?.timezone || displayZone;
  const values: Record<string, string> = {
    userName: profile?.preferredName || profile?.name || call.profileName || "", profileName: profile?.label || profile?.name || call.profileName || "",
    firstName: profile?.firstName || "", lastName: profile?.lastName || "", email: profile?.email || "", phone: profile?.phone || "",
    location: [profile?.city, profile?.state, profile?.country].filter(Boolean).join(", "),
    skills: profile?.skills.join(", ") || "", experience: profile?.experience || "",
    resume: call.resumeText || resumeText || profileInterviewResume(profile),
    resumeStack: call.resumeStack ?? job?.stack ?? "", resumeUrl: call.resumeUrl || job?.resumeUrl || "", salaryExpectation: call.salaryExpectation || (job ? job.salaryText || salaryRangeLabel(job) : ""),
    company: call.company, jobTitle: call.title || job?.title || "", jobDescription: call.jobDescription || job?.description || "", jobUrl: call.jobUrl || job?.url || "",
    interviewStage: call.stage, interviewDate: isUntimedInterviewStage(call.stage) ? "" : new Date(call.startsAt).toLocaleDateString("en-US", { timeZone: zone, dateStyle: "full" }),
    interviewTime: isUntimedInterviewStage(call.stage) ? "" : callTimeLabel(call.startsAt, zone), duration: isUntimedInterviewStage(call.stage) ? "" : String(call.duration), timezone: zone,
    interviewer: call.contact, interviewerTitle: call.interviewerTitle || "", meetingUrl: call.meetingUrl, notes: call.notes,
  };
  const aliases: Record<string, string> = { "profile.name": "userName", "profile.email": "email", "job.description": "jobDescription", "job.title": "jobTitle", "job.company": "company" };
  return template.replace(/{{\s*([A-Za-z][A-Za-z0-9.]*)\s*}}/g, (full, name: string) => {
    const key = aliases[name] || name;
    return Object.hasOwn(values, key) && values[key] !== "" ? values[key] : full;
  });
}
