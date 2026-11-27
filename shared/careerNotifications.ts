import { z } from "zod";
import type { CareerApplication, CareerProfile } from "./career";
import { aiInputCatalog, aiRequestSettings, selectedAiInputs, templateInputKey } from "./careerAIRequest";
import { getProfileFields, profileFieldValue } from "./careerProfileFields";
import { localTemplateKeys, profileTemplateValues, validTemplateKey } from "./careerTemplateData";

export const notificationProviders = ["slack", "pumble"] as const;
export type NotificationProvider = typeof notificationProviders[number];
export const notificationEvents = ["links", "sheet", "profile"] as const;
export type NotificationEvent = typeof notificationEvents[number];
export const notificationProviderLabels = { slack: "Slack", pumble: "Pumble" };
export const notificationEventLabels = {
  links: "Job link import started",
  sheet: "Google Sheet updated",
  profile: "Profile Info synced",
};
const previousDefaults = {
  links: "Resume and cover letter sets generated for {{profile}} ({{count}}).\n{{jobs}}",
  sheet: "{{profile}} updated Google Sheets ({{update}}).\n{{jobs}}\n{{sheet_url}}",
  profile: "{{profile}} synced profile Info to Google Sheets.\n{{sheet_url}}",
};
const defaults = {
  links: "Workfolio is adding job links for {{profile.name}}.",
  sheet: "Google Sheets updated for {{profile.name}}.",
  profile: "Profile Info synced to Google Sheets for {{profile.name}}.",
};
const rule = (event: NotificationEvent) => z.object({
  enabled: z.boolean().default(false),
  message: z.string().max(10000).default(defaults[event])
    .transform(message => message === previousDefaults[event] ? defaults[event] : message),
}).default({});
const destination = z.preprocess(value => {
  if (!value || typeof value !== "object" || "links" in value || !("documents" in value)) return value;
  const legacy = value.documents;
  if (!legacy || typeof legacy !== "object") return value;
  const message = "message" in legacy && typeof legacy.message === "string" ? legacy.message : undefined;
  const defaultMessage = !message || message === previousDefaults.links ||
    message === "Resume and cover letter generation finished for {{profile.name}}.";
  return { ...value, links: defaultMessage ? { ...legacy, message: defaults.links } : { enabled: false, message } };
}, z.object({
  enabled: z.boolean().default(false),
  links: rule("links"),
  sheet: rule("sheet"),
  profile: rule("profile"),
})).default({});
export const careerNotificationsSchema = z.object({ slack: destination, pumble: destination });
export type CareerNotifications = z.infer<typeof careerNotificationsSchema>;
export type CareerNotificationSettings = {
  rules: CareerNotifications;
  connected: Record<NotificationProvider, boolean>;
};
export type NotificationVariables = Record<string, string | undefined>;
type RequestKind = "documents" | "salary";

function promptFields(profile: CareerProfile, kinds: RequestKind[]) {
  const settings = aiRequestSettings(profile);
  const inputs = new Set(kinds.flatMap(kind => settings[kind].inputs));
  const privateKeys = new Set(aiInputCatalog(profile).filter(field => field.private).map(field => field.key));
  return aiInputCatalog(profile, "legacy").filter(field => !field.private && !privateKeys.has(field.key) &&
    !field.key.startsWith("job.salary") && inputs.has(templateInputKey(field.key)));
}

function staticTemplateFields(profile: CareerProfile, event: NotificationEvent) {
  return [...localTemplateKeys(profile)].filter(key => validTemplateKey(key) &&
    (event !== "profile" || !["date", "company", "jobTitle"].includes(key) ||
      profile.templateFields.some(field => field.key === key)));
}

function notificationInfoFields(profile: CareerProfile) {
  const selected = new Set(promptFields(profile, ["documents"]).map(field => field.key));
  return getProfileFields(profile).filter(field => field.key !== "name" && field.sync && selected.has("profile." + field.key));
}

export function notificationFieldGroups(profile: CareerProfile, event: NotificationEvent) {
  const templateFields = {
    label: "Template fields",
    fields: staticTemplateFields(profile, event).map(key => ({ key: "data." + key, label: key })),
  };
  if (event === "profile") {
    return [{ label: "Profile Info", fields: [
      { key: "profile.name", label: "Full name" },
      ...notificationInfoFields(profile)
        .map(field => ({ key: "profile." + field.key, label: field.label })),
    ] }, templateFields];
  }
  const prompt = promptFields(profile, event === "sheet" ? ["documents", "salary"] : ["documents"]);
  return [
    { label: "AI prompt inputs", fields: [
      { key: "profile.name", label: "Full name" },
      ...prompt.filter(field => field.key !== "profile.name"),
    ] },
    templateFields,
  ];
}

function variableText(value: unknown) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return JSON.stringify(value);
}

export function notificationFieldValues(
  profile: CareerProfile, event: NotificationEvent,
  job?: CareerApplication, kind: RequestKind = "documents",
): NotificationVariables {
  const values: NotificationVariables = { "profile.name": profile.name };
  if (event === "profile") {
    for (const field of notificationInfoFields(profile))
      values["profile." + field.key] = variableText(profileFieldValue(profile, undefined, field));
  } else {
    const inputs = selectedAiInputs(profile, job, kind);
    const fields = new Map(getProfileFields(profile).map(field => [field.key, field]));
    for (const field of promptFields(profile, [kind])) {
      const [group, key] = field.key.split(".");
      if (field.key === "profile.name") continue;
      const legacy = group === "profile" ? fields.get(key) : undefined;
      values[field.key] = variableText(legacy ? profileFieldValue(profile, undefined, legacy) :
        group === "profile" ? inputs.template?.[key] : inputs[group]?.[key]);
    }
  }
  const local = profileTemplateValues(profile, job && { date: job.date, company: job.company, jobTitle: job.title });
  for (const key of staticTemplateFields(profile, event)) values["data." + key] = local[key] ?? "";
  return values;
}

export function renderCareerNotification(message: string, values: NotificationVariables) {
  const rendered = message.replace(/\{\{\s*((?:(?:profile|job|template|data)\.)?[a-z][a-zA-Z0-9_]*)\s*\}\}/g, (token, key: string) =>
    Object.hasOwn(values, key) ? values[key] || "" : key.includes(".") ? "" : token
  );
  return rendered.trim();
}
