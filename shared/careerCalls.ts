import { z } from "zod";
import { validCallTimezone } from "./careerCallTime";
import { callReminderSettingsSchema } from "./careerCallReminders";
import { callOutcomeRulesSchema } from "./careerCallOutcomes";
import { isUntimedInterviewStage, normalizeInterviewStage } from "./careerInterviewTypes";
import { calendarBlockSchema } from "./careerCalendarBlocks";
export { interviewStages } from "./careerInterviewTypes";
export const callTimezoneSchema = z.string().max(100).refine(validCallTimezone, "Choose a valid IANA timezone.");
export const callCalendarPreferencesSchema = z.object({
  timezones: z.array(callTimezoneSchema).max(5).default([]).refine(zones => new Set(zones).size === zones.length, "Use each timezone once."),
  timezoneLabels: z.record(callTimezoneSchema, z.string().trim().max(24)).default({}),
});
export type CallCalendarPreferences = z.infer<typeof callCalendarPreferencesSchema>;
export const callOutcomes = ["Scheduled", "Awaiting feedback", "Passed", "Failed", "Cancelled", "No show"] as const;
const meetingTypeSchema = z.enum(["online", "phone"]);
export function isPhoneInterview(call: { stage: string; meetingType?: z.infer<typeof meetingTypeSchema>; meetingUrl?: string }) {
  return !isUntimedInterviewStage(call.stage) && (call.meetingType ? call.meetingType === "phone" : !call.meetingUrl && /\bphone\b/i.test(call.stage));
}
export const callSchema = z.object({
  id: z.string().uuid(), profileId: z.string().uuid(), applicationId: z.string().uuid().optional(),
  profileName: z.string().trim().min(1).max(500).optional(),
  previousCallId: z.string().uuid().optional(),
  company: z.string().trim().min(1).max(500), title: z.string().trim().max(500).default(""),
  stage: z.string().trim().min(1).max(100).transform(normalizeInterviewStage),
  startsAt: z.union([z.literal(""), z.string().datetime({ offset: true })]).default(""), duration: z.number().int().min(0).max(1440).default(0),
  recordedAt: z.string().datetime({ offset: true }).optional(),
  outcome: z.enum(callOutcomes), contact: z.string().max(500).default(""),
  meetingType: meetingTypeSchema.optional(),
  meetingUrl: z.string().trim().max(4000).refine(value => !/^(javascript|data|vbscript|file|shell):/i.test(value), "Use a meeting link.").default(""),
  notes: z.string().max(10000).default(""),
  timezone: callTimezoneSchema.optional(),
  reminderMinutes: z.number().int().min(0).max(10080).nullable().optional(),
  promptId: z.string().uuid().optional(),
  interviewerTitle: z.string().max(500).optional(),
  jobDescription: z.string().max(100000).optional(),
  jobUrl: z.union([z.literal(""), z.string().url().max(4000).refine(value => /^https?:\/\//i.test(value))]).optional(),
  resumeText: z.string().max(100000).optional(),
  resumeUrl: z.string().trim().max(4000).optional(),
  resumeStack: z.string().trim().max(500).optional(),
  salaryExpectation: z.string().max(1000).optional(),
  autoFail: z.boolean().optional(),
  autoFailed: z.boolean().optional(),
}).superRefine((call, context) => {
  if (!isUntimedInterviewStage(call.stage) && (!call.startsAt || call.duration < 5)) context.addIssue({ code: "custom", path: ["startsAt"], message: "Choose a date, time and duration for this interview." });
}).transform(call => isUntimedInterviewStage(call.stage) ? {
  ...call, recordedAt: call.recordedAt || call.startsAt || undefined, startsAt: "", duration: 0,
  outcome: call.outcome === "Scheduled" ? "Awaiting feedback" as const : call.outcome,
  reminderMinutes: null, autoFail: false, meetingType: undefined, meetingUrl: "", timezone: undefined,
} : isPhoneInterview(call) ? { ...call, meetingUrl: "" } : call);
export type CareerCall = z.infer<typeof callSchema>;
export const callSaveOptionsSchema = z.object({ beforeCallId: z.string().uuid().optional(), relativeToCallId: z.string().uuid().optional() }).strict().refine(value => !(value.beforeCallId && value.relativeToCallId), "Choose one interview placement mode.");
export type CallSaveOptions = z.infer<typeof callSaveOptionsSchema>;
export interface InterviewJobContext {
  jobDescription: string;
  jobUrl: string;
  resumeText: string;
  resumeTruncated: boolean;
  resumeUrl: string;
  resumeStack: string;
  salaryExpectation: string;
}
export const callCalendarSchema = z.object({
  calls: z.array(callSchema).max(50000).default([]),
  blocks: z.array(calendarBlockSchema).max(5000).default([]),
  guestProfiles: z.array(z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(500) })).max(5000).default([]),
  colors: z.record(z.string().uuid(), z.string().regex(/^#[0-9a-f]{6}$/i)).default({}),
  preferences: callCalendarPreferencesSchema.default({}),
  reminders: callReminderSettingsSchema.default({}),
  outcomeRules: callOutcomeRulesSchema.default({}),
});
export type CallCalendarData = z.infer<typeof callCalendarSchema>;
const palette = ["#7c3aed", "#0284c7", "#db2777", "#d97706", "#0d9488", "#4f46e5"];
export const profileCallColor = (id: string, colors: Record<string, string>) => colors[id] || palette[Array.from(id).reduce((n, c) => n + c.charCodeAt(0), 0) % palette.length];
export const callDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
export function calendarDays(anchor: Date, mode: "Month" | "Week") {
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), mode === "Month" ? 1 : anchor.getDate());
  start.setDate(start.getDate() - start.getDay());
  return Array.from({length: mode === "Month" ? 42 : 7}, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate()+i));
}
