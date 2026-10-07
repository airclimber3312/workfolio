import {z} from 'zod';
export const notificationSchema=z.object({enabled:z.boolean().default(false),upcomingMeetings:z.boolean().default(true),importantEmail:z.boolean().default(false),syncFailure:z.boolean().default(true),recordingCompleted:z.boolean().default(true),transcriptionCompleted:z.boolean().default(true),diarizationFailure:z.boolean().default(true),calendarChanges:z.boolean().default(false),leadMinutes:z.union([z.literal(5),z.literal(10),z.literal(15),z.literal(30)]).default(5)}).strict();
export const liveDefaultsSchema=z.object({model:z.enum(['tiny','base','small','medium','large-v3','large-v3-turbo']).default('base'),device:z.enum(['auto','cpu','cuda']).default('auto'),language:z.string().max(10).nullable().default(null),latency:z.enum(['low','balanced','accuracy']).default('balanced')}).strict();
export const workspacePreferencesSchema=z.object({notifications:notificationSchema.default({}),live:liveDefaultsSchema.default({})}).strict();
export const workspacePreferencePatch=z.object({notifications:notificationSchema.partial().optional(),live:liveDefaultsSchema.partial().optional()}).strict();
export type WorkspacePreferences=z.infer<typeof workspacePreferencesSchema>;
export type WorkspacePreferencePatch=z.infer<typeof workspacePreferencePatch>;
