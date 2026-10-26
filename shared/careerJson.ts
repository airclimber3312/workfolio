import type { CareerProfile } from "./career";
import { localTemplateKeys, templateDataKeys } from "./careerTemplateData";
export const aiStatusInstructions =
  'Return one JSON object {"status":"Done","data":{...}}. All content keys belong inside data and use the exact camelCase names in the template contract. Never rename or translate keys, never use snake_case. status must be Done or Not Valid. For an unsuitable job return {"status":"Not Valid","data":{},"reason":"explanation"}. Data fields are required only for Done.';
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
  const data: Record<string, string> = {};
  for (const key of fields) data[key] = "Text for " + key;
  return {
    kind:
      !resumeHtml.trim() && !coverHtml.trim()
        ? ("missing" as const)
        : ("template" as const),
    example: { status: "Done", data },
    fields,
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
