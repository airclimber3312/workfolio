import { z } from "zod";
import type { CareerApplication, CareerProfile, GeneratedCareer } from "./career";
import { aiInputCatalog, aiRequestSettings, selectedAiInputs } from "./careerAIRequest";
import { getProfileFields, profileFieldValue } from "./careerProfileFields";
import { profileTemplateValues, templateDataKeys, validTemplateKey } from "./careerTemplateData";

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
const previousDefaults = {
  documents: "Resume and cover letter sets generated for {{profile}} ({{count}}).\n{{jobs}}",
  sheet: "{{profile}} updated Google Sheets ({{update}}).\n{{jobs}}\n{{sheet_url}}",
  profile: "{{profile}} synced profile Info to Google Sheets.\n{{sheet_url}}",
};
const defaults = {
  documents: "Resume and cover letter generation finished for {{profile.name}}.",
  sheet: "Google Sheets updated for {{profile.name}}.",
  profile: "Profile Info synced to Google Sheets for {{profile.name}}.",
};
const rule = (event: NotificationEvent) => z.object({
  enabled: z.boolean().default(false),
  message: z.string().max(10000).default(defaults[event])
    .transform(message => message === previousDefaults[event] ? defaults[event] : message),
}).default({});
const destination = z.object({
  enabled: z.boolean().default(false),
  documents: rule("documents"),
  sheet: rule("sheet"),
  profile: rule("profile"),
}).default({});
export const careerNotificationsSchema = z.object({ slack: destination, pumble: destination });
export type CareerNotifications = z.infer<typeof careerNotificationsSchema>;
export type CareerNotificationSettings = {
  rules: CareerNotifications;
  connected: Record<NotificationProvider, boolean>;
};
export type NotificationVariables = Record<string, string | undefined>;
type DocumentTemplates = { resume?: string; cover?: string };
type RequestKind = "documents" | "salary";

function promptFields(profile: CareerProfile, kinds: RequestKind[]) {
  const settings = aiRequestSettings(profile);
  const inputs = new Set(kinds.flatMap(kind => settings[kind].inputs));
  return aiInputCatalog(profile).filter(field => !field.private && inputs.has(field.key));
}

export function notificationFieldGroups(profile: CareerProfile, templates: DocumentTemplates, event: NotificationEvent) {
  const prompt = promptFields(profile, event === "sheet" ? ["documents", "salary"] : ["documents"]);
  if (event === "profile") {
    const selected = new Set(prompt.map(field => field.key));
    return [{ label: "Profile Info", fields: [
      { key: "profile.name", label: "Full name" },
      ...getProfileFields(profile).filter(field => field.key !== "name" && field.sync && !field.private &&
        field.source !== "private" && selected.has("profile." + field.key))
        .map(field => ({ key: "profile." + field.key, label: field.label })),
    ] }];
  }
  const resume = templateDataKeys(templates.resume || "").filter(validTemplateKey);
  const cover = templateDataKeys(templates.cover || "").filter(validTemplateKey);
  const shared = resume.filter(key => cover.includes(key));
  const fields = (keys: string[]) => keys.map(key => ({ key: "data." + key, label: key }));
  return [
    { label: "AI prompt inputs", fields: [
      { key: "profile.name", label: "Full name" },
      ...prompt.filter(field => field.key !== "profile.name"),
    ] },
    { label: "Resume & cover letter", fields: fields(shared) },
    { label: "Resume template", fields: fields(resume.filter(key => !shared.includes(key))) },
    { label: "Cover letter template", fields: fields(cover.filter(key => !shared.includes(key))) },
  ].filter(group => group.fields.length);
}

function variableText(value: unknown, list = false) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return list && Array.isArray(value) ? value.join("\n") : JSON.stringify(value);
}

export function notificationFieldValues(
  profile: CareerProfile, templates: DocumentTemplates, event: NotificationEvent,
  job?: CareerApplication, generated?: GeneratedCareer["data"], kind: RequestKind = "documents",
): NotificationVariables {
  const values: NotificationVariables = { "profile.name": profile.name };
  if (event === "profile") {
    const allowed = new Set(notificationFieldGroups(profile, {}, event).flatMap(group => group.fields.map(field => field.key)));
    for (const field of getProfileFields(profile)) {
      const key = "profile." + field.key;
      if (key !== "profile.name" && allowed.has(key)) values[key] = variableText(profileFieldValue(profile, undefined, field));
    }
  }
  if (job) {
    const inputs = selectedAiInputs(profile, job, kind);
    for (const field of promptFields(profile, [kind])) {
      const [group, key] = field.key.split(".");
      if (field.key !== "profile.name") values[field.key] = variableText(inputs[group]?.[key]);
    }
    if (kind === "documents") {
      const local = profileTemplateValues(profile, { date: job.date, company: job.company, jobTitle: job.title });
      for (const key of templateDataKeys((templates.resume || "") + "\n" + (templates.cover || "")).filter(validTemplateKey)) {
        const value = Object.hasOwn(local, key) ? local[key] : generated && Object.hasOwn(generated, key) ? generated[key] : undefined;
        values["data." + key] = variableText(value, true);
      }
    }
  }
  return values;
}

export function renderCareerNotification(message: string, values: NotificationVariables) {
  const rendered = message.replace(/\{\{\s*((?:(?:profile|job|template|data)\.)?[a-z][a-zA-Z0-9_]*)\s*\}\}/g, (token, key: string) =>
    Object.hasOwn(values, key) ? values[key] || "" : key.includes(".") ? "" : token
  );
  return rendered.trim();
}
