import { z } from "zod";
import type { CareerProfile, PrivateProfile } from "./career";
import {
  normalizeProfileTimezone,
  profileTimezoneForSheet,
} from "./careerTimezones";
import {
  birthdayForSheet,
  ssnLastFour,
  importedBirthday,
  birthdayDateInput,
  birthdayMonthDay,
  normalizeWorkAuthorization,
} from "./careerIdentity";

export const profileFieldTabs = [
  "Contact",
  "Identity",
  "Experience",
  "References & history",
  "Options",
] as const;
export const profileFieldTypes = [
  "text",
  "textarea",
  "email",
  "url",
  "date",
  "number",
  "checkbox",
  "select",
  "country",
  "timezone",
  "password",
  "list",
  "records",
] as const;
export const profileFieldSchema = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]*$/)
    .max(80)
    .refine(
      (k) =>
        ![
          "constructor",
          "prototype",
          "__proto__",
          "today",
          "fieldDefinitions",
          "extraFields",
        ].includes(k),
    ),
  label: z.string().trim().min(1).max(120),
  tab: z.enum(profileFieldTabs),
  type: z.enum(profileFieldTypes),
  source: z.enum(["profile", "private", "custom"]),
  private: z.boolean().default(false),
  hidden: z.boolean().default(false),
  sync: z.boolean().default(false),
  sheetLabel: z.string().trim().max(120).default(""),
  options: z.array(z.string().max(500)).max(1000).default([]),
  aliases: z.array(z.string()).default([]),
});
export type ProfileField = z.infer<typeof profileFieldSchema>;
const field = (
  key: string,
  label: string,
  tab: ProfileField["tab"],
  type: ProfileField["type"] = "text",
  sheetLabel = "",
  aliases: string[] = [],
  source: ProfileField["source"] = "profile",
  options: string[] = [],
): ProfileField => ({
  key,
  label,
  tab,
  type,
  source,
  private: source === "private",
  hidden: false,
  sync: !!sheetLabel,
  sheetLabel,
  aliases,
  options,
});
export const defaultProfileFields: ProfileField[] = [
  field("name", "Full name", "Contact", "text", "Name"),
  field("firstName", "First name", "Contact"),
  field("middleName", "Middle name", "Contact"),
  field("lastName", "Last name", "Contact"),
  field("preferredName", "Preferred name", "Contact", "text", "Preferred Name"),
  field("email", "Email address", "Contact", "email", "Email"),
  field("phone", "Phone", "Contact", "text", "Phone"),
  field("linkedin", "LinkedIn URL", "Contact", "url", "Linkedin Profile"),
  field("github", "GitHub URL", "Contact", "url", "Github Link"),
  field("street", "Street address", "Contact", "text", "Street Address"),
  field("city", "City", "Contact", "text", "City", ["City, state"]),
  field("county", "County", "Contact", "text", "County"),
  field("state", "State", "Contact", "text", "State"),
  field("postalCode", "Postal code", "Contact", "text", "Postal Code"),
  field("country", "Country", "Contact", "country", "Country"),
  field("timezone", "Time zone", "Contact", "timezone", "Time zone"),
  field(
    "currentCompany",
    "Current company",
    "Contact",
    "text",
    "Current company",
  ),
  field("sex", "Sex", "Identity", "select", "Sex", [], "profile", [
    "Male",
    "Female",
    "Other",
    "Prefer not to say",
  ]),
  field("transgender", "Transgender", "Identity", "select", "Transgender", [], "profile", [
    "No", "Yes", "Prefer not to say",
  ]),
  field("sexualOrientation", "Sexual orientation", "Identity", "select", "Sexual orientation", [], "profile", [
    "Heterosexual / Straight", "Gay", "Lesbian", "Bisexual", "Asexual", "Other", "Prefer not to say",
  ]),
  field("veteranStatus", "Veteran status", "Identity", "select", "Veteran status", ["Veteran"], "profile", [
    "Not a veteran", "Veteran", "Protected veteran", "Prefer not to say",
  ]),
  field("disability", "Disability", "Identity", "select", "Disability", [], "profile", [
    "No", "Yes", "Prefer not to say",
  ]),
  field(
    "ethnicity",
    "Ethnicity",
    "Identity",
    "select",
    "Ethnicity",
    [],
    "profile",
    [
      "East Asian",
      "South Asian",
      "Southeast Asian",
      "Central Asian",
      "West Asian",
      "Asian (other)",
      "Middle Eastern or North African",
      "Black or African American",
      "Hispanic or Latino",
      "White",
      "Native American",
      "Pacific Islander",
      "Two or more races",
      "Other",
      "Prefer not to say",
    ],
  ),
  field("ssn", "SSN", "Identity", "password", "SSN", ["SSN last4"], "private"),
  field(
    "dob",
    "Date of birth",
    "Identity",
    "date",
    "Dob",
    ["Date of birth"],
    "private",
  ),
  field(
    "dlNumber",
    "Driver license number",
    "Identity",
    "password",
    "",
    [],
    "private",
  ),
  field(
    "dlCountry",
    "License country",
    "Identity",
    "country",
    "",
    [],
    "private",
  ),
  field("dlState", "License state", "Identity", "text", "", [], "private"),
  field(
    "emailPassword",
    "Email password",
    "Identity",
    "password",
    "",
    [],
    "private",
  ),
  field(
    "applicationPassword",
    "Application password",
    "Identity",
    "password",
    "Password",
    [],
    "private",
  ),
  field("citizenship", "Work Authorization", "Identity", "text", "Work Authorization", ["Citizenship", "Citizenship status"]),
  field("mvr", "MVR information", "Identity", "textarea", "", [], "private"),
  {
    ...field(
      "summary",
      "Professional summary",
      "Experience",
      "textarea",
      "Summary",
    ),
    sync: false,
  },
  {
    ...field(
      "experience",
      "Verified experience",
      "Experience",
      "textarea",
      "Experience",
      ["Work experience"],
    ),
    sync: false,
  },
  field("education", "School / education", "Experience", "text", "School"),
  field("degree", "Degree", "Experience", "text", "Degree"),
  field("discipline", "Discipline", "Experience", "text", "Discipline"),
  field(
    "educationDates",
    "Education dates",
    "Experience",
    "text",
    "Education Date",
  ),
  field("noticePeriod", "Notice period", "Experience", "text", "Notice Period"),
  {
    ...field("skills", "Skills", "Experience", "list", "Skills", [
      "Tech stack",
    ]),
    sync: false,
  },
  field("bidPrompt", "Bid prompt", "Experience", "textarea", "Bid Prompt"),
  field(
    "employment",
    "Employment & projects",
    "Experience",
    "records",
    "",
    [],
    "profile",
    ["company", "role", "dates", "projectName", "location", "details"],
  ),
  field(
    "references",
    "Reference check information",
    "References & history",
    "textarea",
  ),
  field(
    "addressHistory",
    "Address history",
    "References & history",
    "textarea",
  ),
];
/** Built-in identity behavior is fixed; visibility, sync and order are configurable. */
export function canonicalProfileFields(
  fields: ProfileField[] = defaultProfileFields,
) {
  const result = fields.map((f) => {
    if (f.source === "custom") return f;
    const builtin = defaultProfileFields.find(
      (d) => d.key === f.key && d.source === f.source,
    );
    if (!builtin) return f;
    // Old Country definitions had no sheet label. Saved opt-outs now carry the label.
    const sync = f.key === "country" && !f.sheetLabel ? builtin.sync : f.sync;
    return { ...builtin, sync, hidden: f.hidden ?? false };
  });
  for (const builtin of defaultProfileFields) {
    if (result.some((f) => f.key === builtin.key)) continue;
    const anchor = builtin.key === "county" ? "state" : builtin.key === "citizenship" ? "mvr" : ["transgender", "sexualOrientation", "veteranStatus", "disability"].includes(builtin.key) ? "ethnicity" : "";
    const at = anchor ? result.findIndex(f => f.key === anchor) : -1;
    if (at >= 0) result.splice(at, 0, { ...builtin });
    else result.push({ ...builtin });
  }
  return result;
}
export const profileFieldsSchema = z
  .array(profileFieldSchema)
  .max(200)
  .transform(canonicalProfileFields)
  .superRefine((fields, ctx) => {
    if (fields.length > 200)
      ctx.addIssue({
        code: "custom",
        message: "Keep at most 200 profile fields.",
      });
    if (new Set(fields.map((f) => f.key)).size !== fields.length)
      ctx.addIssue({
        code: "custom",
        message: "Profile field keys must be unique.",
      });
    const labels = fields
      .filter((f) => f.sync)
      .map((f) => normalizeInfoLabel(f.sheetLabel || f.label));
    if (new Set(labels).size !== labels.length)
      ctx.addIssue({
        code: "custom",
        message: "Synced sheet labels must be unique.",
      });
    for (const f of fields)
      if (
        f.source !== "custom" &&
        !defaultProfileFields.some(
          (d) => d.key === f.key && d.source === f.source,
        )
      )
        ctx.addIssue({
          code: "custom",
          message: "Unknown built-in profile field: " + f.key,
        });
    for (const f of fields)
      if (
        f.source === "custom" &&
        defaultProfileFields.some((d) => d.key === f.key)
      )
        ctx.addIssue({
          code: "custom",
          message: "This key belongs to a built-in field: " + f.key,
        });
  });
export const extraFieldValuesSchema = z.record(
  z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  z.union([
    z.string().max(100000),
    z.number().finite(),
    z.boolean(),
    z.array(z.string().max(100000)).max(500),
  ]),
);
export const getProfileFields = (p: Partial<CareerProfile>) =>
  canonicalProfileFields(p.fieldDefinitions).sort(
    (a, b) => profileFieldTabs.indexOf(a.tab) - profileFieldTabs.indexOf(b.tab),
  );
export const normalizeInfoLabel = (value: unknown) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
export function profileFieldValue(
  p: CareerProfile,
  secret: PrivateProfile | undefined,
  f: ProfileField,
): unknown {
  if (f.source === "custom")
    return (f.private ? secret?.extraFields : p.extraFields)?.[f.key] ?? "";
  return (f.source === "private" ? secret : p)?.[f.key as never] ?? "";
}
export function setProfileField(
  p: CareerProfile,
  secret: PrivateProfile,
  f: ProfileField,
  value: unknown,
) {
  const next = { ...p, extraFields: { ...p.extraFields } },
    hidden = { ...secret, extraFields: { ...secret.extraFields } };
  if (f.source === "custom") {
    (f.private ? hidden.extraFields : next.extraFields)[f.key] =
      value as string;
  } else if (f.source === "private")
    (hidden as any)[f.key] = String(value ?? "");
  else {
    const original = (p as any)[f.key];
    (next as any)[f.key] =
      typeof original === "number"
        ? Number(value) || 0
        : typeof original === "boolean"
          ? !!value
          : Array.isArray(original)
            ? value
            : String(value ?? "");
  }
  return { profile: next, secret: hidden };
}
export function fieldSheetValue(
  p: CareerProfile,
  secret: PrivateProfile,
  f: ProfileField,
) {
  const value = profileFieldValue(p, secret, f);
  if (f.source === "profile" && f.key === "citizenship")
    return normalizeWorkAuthorization(String(value));
  if (f.type === "timezone") return profileTimezoneForSheet(String(value));
  if (f.source === "private" && f.key === "ssn")
    return ssnLastFour(String(value));
  if (f.source === "private" && f.key === "dob")
    return birthdayForSheet(String(value), p.birthdaySyncFormat);
  return Array.isArray(value) || typeof value === "object"
    ? JSON.stringify(value)
    : String(value ?? "");
}
/** Replace only managed A:B rows; preserve unrelated Info rows and other columns. */
export function configuredInfoRows(
  p: CareerProfile,
  secret: PrivateProfile,
  previous: CareerProfile,
  current: string[][],
) {
  const managed = new Set(
    [
      ...defaultProfileFields,
      ...getProfileFields(previous),
      ...getProfileFields(p),
    ]
      .flatMap((f) => [f.label, f.sheetLabel, ...f.aliases])
      .filter(Boolean)
      .map(normalizeInfoLabel),
  );
  const extras = current
    .filter((row) => row[0]?.trim() && !managed.has(normalizeInfoLabel(row[0])))
    .map((row) => [row[0], row[1] || ""]);
  return [
    ["", ""],
    ...getProfileFields(p)
      .filter((f) => f.sync)
      .map((f) => {
        const label = f.sheetLabel || f.label;
        const existing =
          f.source !== "custom" && f.key !== "street"
            ? current.find(
                (row) =>
                  normalizeInfoLabel(row[0]) === normalizeInfoLabel(label),
              )?.[0]
            : undefined;
        return [existing || label, fieldSheetValue(p, secret, f)];
      }),
    ...extras,
  ];
}
export function readConfiguredInfo(
  p: CareerProfile,
  secret: PrivateProfile,
  rows: unknown[][],
) {
  let next = p,
    hidden = secret;
  for (const f of getProfileFields(p).filter((f) => f.sync)) {
    const labels = [f.sheetLabel || f.label, ...f.aliases].map(
      normalizeInfoLabel,
    );
    const row = rows
      .filter((r) => labels.includes(normalizeInfoLabel(r[0])))
      .at(-1);
    if (!row) continue;
    let value: unknown = String(row[1] ?? "");
    if (f.source === "profile" && f.key === "citizenship")
      value = normalizeWorkAuthorization(String(value));
    if (
      f.type === "timezone" &&
      f.source === "profile" &&
      f.key === "timezone" &&
      !String(value).trim()
    )
      continue;
    if (f.type === "timezone" && String(value).trim())
      value = normalizeProfileTimezone(String(value));
    if (f.type === "number") value = Number(value) || 0;
    if (f.type === "checkbox") value = /^(true|yes|1)$/i.test(String(value));
    if (f.type === "list")
      try {
        value = JSON.parse(String(value));
      } catch {
        value = String(value)
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    if (f.type === "records")
      try {
        value = JSON.parse(String(value));
      } catch {
        continue;
      }
    if (f.source === "private" && f.key === "dob") {
      const incoming = String(value),
        current = birthdayDateInput(hidden.dob),
        monthDay = birthdayMonthDay(incoming);
      value =
        !birthdayDateInput(incoming) && current && monthDay
          ? current.slice(0, 5) + monthDay.replace("/", "-")
          : importedBirthday(hidden.dob, incoming);
    }
    if (f.source === "private" && f.key === "ssn" && hidden.ssn.length > 4)
      continue;
    ({ profile: next, secret: hidden } = setProfileField(
      next,
      hidden,
      f,
      value,
    ));
  }
  return { profile: next, secret: hidden };
}
