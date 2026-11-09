import type { CareerProfile } from "./career";
import { getProfileFields } from "./careerProfileFields";
import { normalizeProfileTimezone } from "./careerTimezones";
import { normalizeWorkAuthorization } from "./careerIdentity";
export const contactTemplateKeys = [
  "name",
  "firstName",
  "middleName",
  "lastName",
  "preferredName",
  "email",
  "phone",
  "linkedin",
  "github",
  "street",
  "city",
  "county",
  "state",
  "postalCode",
  "country",
  "timezone",
  "currentCompany",
] as const;
export const automaticTemplateKeys = [
  "fullName",
  "location",
  "contact",
  "today",
  "date",
  "company",
  "jobTitle",
  "addressHistory",
  "citizenship",
] as const;
export const protectedTemplateKeys = [
  ...contactTemplateKeys,
  "today",
] as readonly string[];
export const validTemplateKey = (key: string) =>
  /^[a-z][a-zA-Z0-9]*$/.test(key) &&
  ![
    "constructor",
    "prototype",
    "__proto__",
    "status",
    "data",
    "reason",
  ].includes(key);
export const fixedTemplateKeys = [
  ...contactTemplateKeys,
  ...automaticTemplateKeys,
] as readonly string[];
export function templateDataKeys(html: string) {
  const keys = [
    ...html.matchAll(
      /\{\{\s*(?:#(?:if|each)\s+)?(?:data\.)?([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}|<\?[!=]+\s*data\.([a-zA-Z][a-zA-Z0-9_]*)\s*\?>/g,
    ),
  ]
    .map((m) => m[1] || m[2])
    .filter((key) => key !== "this");
  return [...new Set(keys)];
}
export function profileTemplateValues(
  profile?: Partial<CareerProfile>,
  runtime?: { date?: string; company?: string; jobTitle?: string },
) {
  const values: Record<string, string> = {};
  for (const key of contactTemplateKeys)
    values[key] = String(profile?.[key] || "");
  values.fullName = profile?.name || "";
  values.location = [profile?.city, profile?.state, profile?.country]
    .filter(Boolean)
    .join(", ");
  values.contact = [
    profile?.email,
    profile?.phone,
    [profile?.city, profile?.state].filter(Boolean).join(", "),
    profile?.linkedin,
    profile?.github,
  ]
    .filter(Boolean)
    .join(" | ");
  values.date = runtime?.date || "";
  values.company = runtime?.company || "";
  values.jobTitle = runtime?.jobTitle || "";
  values.addressHistory = profile?.addressHistory || "";
  values.citizenship = normalizeWorkAuthorization(profile?.citizenship || "");
  for (const field of profile?.templateFields || [])
    values[field.key] = field.value;
  for (const field of getProfileFields(profile || {})) {
    if (field.source !== "custom" || field.private) continue;
    const value = profile?.extraFields?.[field.key];
    if (value !== undefined && !Object.hasOwn(values, field.key))
      values[field.key] =
        typeof value === "object" ? JSON.stringify(value) : String(value);
  }
  values.today = new Intl.DateTimeFormat("en-US", {
    timeZone: normalizeProfileTimezone(profile?.timezone || "America/Los_Angeles"),
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date());
  return values;
}
export function localTemplateKeys(profile?: Partial<CareerProfile>) {
  return new Set([
    ...fixedTemplateKeys,
    ...(profile?.templateFields || []).map((field) => field.key),
    ...getProfileFields(profile || {})
      .filter((f) => f.source === "custom" && !f.private)
      .map((f) => f.key),
  ]);
}

export function templateArrayKeys(html: string) {
  return [
    ...new Set(
      [
        ...html.matchAll(/\{\{\s*#each\s+data\.([a-z][a-zA-Z0-9]*)\s*\}\}/g),
      ].map((m) => m[1]),
    ),
  ];
}
