import { z } from "zod";

export const notificationProviders = ["slack", "pumble"] as const;
export type NotificationProvider = typeof notificationProviders[number];
export const notificationEvents = ["documents", "sheet", "profile"] as const;
export type NotificationEvent = typeof notificationEvents[number];
export const notificationProviderLabels = { slack: "Slack", pumble: "Pumble" };
export const notificationEventLabels = {
  documents: "Resume and cover letter generated",
  sheet: "Google Sheet updated",
  profile: "Profile Info synced",
};
const defaults = {
  documents: "Resume and cover letter sets generated for {{profile}} ({{count}}).\n{{jobs}}",
  sheet: "{{profile}} updated Google Sheets ({{update}}).\n{{jobs}}\n{{sheet_url}}",
  profile: "{{profile}} synced profile Info to Google Sheets.\n{{sheet_url}}",
};
const rule = (message: string) => z.object({
  enabled: z.boolean().default(false),
  message: z.string().max(10000).default(message),
}).default({});
const destination = z.object({
  enabled: z.boolean().default(false),
  documents: rule(defaults.documents),
  sheet: rule(defaults.sheet),
  profile: rule(defaults.profile),
}).default({});
export const careerNotificationsSchema = z.object({ slack: destination, pumble: destination });
export type CareerNotifications = z.infer<typeof careerNotificationsSchema>;
export type CareerNotificationSettings = {
  rules: CareerNotifications;
  connected: Record<NotificationProvider, boolean>;
};
export const notificationVariables = {
  profile: "Profile label",
  profile_name: "Profile name",
  event: "Event name",
  update: "What changed",
  count: "Number of jobs or profile fields",
  job: "Job title or first job in a batch",
  company: "Company or first company in a batch",
  job_url: "First job’s URL",
  jobs: "List of jobs and companies",
  date: "Job date or profile’s current date",
  sheet_url: "Google Sheet URL",
  resume_url: "First job’s synced resume URL",
  cover_letter_url: "First job’s synced cover letter URL",
  model: "AI model",
  prompt: "Prompt name",
  prompt_text: "Configured prompt text",
  resume_template: "Selected resume template name",
  cover_letter_template: "Selected cover letter template name",
} as const;
export type NotificationVariables = Partial<Record<keyof typeof notificationVariables, string>>;

export function renderCareerNotification(message: string, values: NotificationVariables) {
  const rendered = message.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (token, key: keyof typeof notificationVariables) =>
    Object.hasOwn(notificationVariables, key) ? values[key] || "" : token
  );
  return rendered.trim();
}
