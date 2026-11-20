import { z } from "zod";

export const careerJobPreferencesSchema = z.object({
  aggressive: z.boolean().default(false),
  removeNotValid: z.boolean().default(true),
  onlyMissingOrFailed: z.boolean().default(false),
  fillDocumentContents: z.boolean().default(false),
  evaluateAts: z.boolean().default(false),
  onlyFailed: z.boolean().default(false),
  searchAcrossDates: z.boolean().default(false),
});
export type CareerJobPreferences = z.infer<typeof careerJobPreferencesSchema>;
export const defaultCareerJobPreferences = careerJobPreferencesSchema.parse({});
