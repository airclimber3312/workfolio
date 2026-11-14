import { z } from "zod";

export const careerWorkspacePreferencesSchema = z.object({
  selectedProfiles: z.array(z.string().uuid()).max(500).optional(),
  activityExpanded: z.boolean().default(false),
  profileOrder: z.array(z.string().uuid()).max(500).optional(),
  archiveMonths: z.number().int().min(1).max(120).optional(),
});
export type CareerWorkspacePreferences = z.infer<
  typeof careerWorkspacePreferencesSchema
>;
