import type { CareerProfile } from "./career";
export const contactTemplateKeys = [
  "name",
  "preferredName",
  "email",
  "phone",
  "linkedin",
  "github",
  "street",
  "city",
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
      /\{\{\s*(?:#if\s+)?(?:data\.)?([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}|<\?[!=]+\s*data\.([a-zA-Z][a-zA-Z0-9_]*)\s*\?>/g,
    ),
  ].map((m) => m[1] || m[2]);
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
  for (const field of profile?.templateFields || [])
    values[field.key] = field.value;
  values.today = new Intl.DateTimeFormat("en-US", {
    timeZone: profile?.timezone || "America/Los_Angeles",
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
  ]);
}
