import { z } from "zod";

export const careerWorkspacePreferencesSchema = z.object({
  selectedProfiles: z.array(z.string().uuid()).max(500).optional(),
  activityExpanded: z.boolean().default(false),
});
export type CareerWorkspacePreferences = z.infer<
  typeof careerWorkspacePreferencesSchema
>;
