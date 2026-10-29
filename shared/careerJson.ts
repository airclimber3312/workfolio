import type { CareerProfile } from "./career";
import {
  localTemplateKeys,
  templateDataKeys,
  templateArrayKeys,
} from "./careerTemplateData";
export const aiStatusInstructions =
  'Return one JSON object {"status":"Done","data":{...}}. All content keys belong inside data and use the exact camelCase names in the template contract. Never rename or translate keys, never use snake_case. status must be Done or Not Valid. Return Not Valid only for explicit exclusion criteria in the editable profile prompts; missing structured profile fields alone are not exclusion criteria. Career facts may be supplied in those prompts. For an explicitly excluded job return {"status":"Not Valid","data":{},"reason":"explanation"}. Data fields are required only for Done.';
export const documentMarkdownInstructions =
  "Document fields must be strings, except fields used by {{#each data.key}} loops, which must be arrays of strings. Use {{this}} for each item. Body content uses Markdown: **bold**, *italic*, - list items, numbered lists and blank lines between paragraphs. For underline use only <u>text</u>, since standard Markdown has no underline syntax. Do not return full HTML, other HTML tags, CSS or nested objects. Attribute values (for example URLs) must remain plain text, without Markdown. Keep all template-specific camelCase keys exactly as requested. Return one raw JSON object with status and data; do not wrap the JSON response in Markdown fences. Use JSON \\n escapes for line breaks inside strings. The imported HTML template still owns page layout, typography, colors and spacing.";
export const salaryJson = {
  status: "Done",
  data: {
    found: true,
    isEstimated: false,
    isRange: true,
    currency: "$",
    minAnnualK: 130,
    maxAnnualK: 170,
    explanation: "Basis for the final salary expectation range",
  },
};
export function resumeJsonContract(
  resumeHtml = "",
  coverHtml = "",
  profileOrLegacyPrompt?: Partial<CareerProfile> | string,
) {
  const profile =
    typeof profileOrLegacyPrompt === "object"
      ? profileOrLegacyPrompt
      : undefined;
  const keys = templateDataKeys(resumeHtml + "\n" + coverHtml);
  const local = localTemplateKeys(profile);
  const fields = keys.filter((key) => !local.has(key));
  const arrayFields = templateArrayKeys(resumeHtml + "\n" + coverHtml).filter(
    (key) => !local.has(key),
  );
  const data: Record<string, string | string[]> = {};
  const attributes = new Set(
    [
      ...String(resumeHtml + "\n" + coverHtml).matchAll(
        /<(?:[^>"']|"[^"]*"|'[^']*')*>/g,
      ),
    ].flatMap((match) => templateDataKeys(match[0])),
  );
  for (const key of fields)
    data[key] = arrayFields.includes(key)
      ? ["Markdown item for " + key]
      : (attributes.has(key)
          ? "Plain text attribute value for "
          : "Markdown content for ") + key;
  return {
    kind:
      !resumeHtml.trim() && !coverHtml.trim()
        ? ("missing" as const)
        : ("template" as const),
    example: { status: "Done", data },
    fields,
    arrayFields,
    localKeys: keys.filter((key) => local.has(key)),
  };
}
export function selectedProfileTemplates(
  profile: {
    id: string;
    defaultResumeTemplate: string;
    defaultCoverTemplate: string;
  },
  templates: {
    id: string;
    profileId: string;
    kind: "resume" | "cover";
    html: string;
  }[],
) {
  const resume = templates.find(
    (t) =>
      t.profileId === profile.id &&
      t.id === profile.defaultResumeTemplate &&
      t.kind === "resume",
  )?.html;
  const cover = templates.find(
    (t) =>
      t.profileId === profile.id &&
      t.id === profile.defaultCoverTemplate &&
      t.kind === "cover",
  )?.html;
  return { resume, cover, complete: !!resume?.trim() && !!cover?.trim() };
}
