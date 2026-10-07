import {z} from 'zod';
import type {Account,Row} from './domain';
export const accountConfigurationSchema=z.object({
 googleClientId:z.string().trim().max(1000).default(''),
 microsoftClientId:z.string().trim().max(1000).default(''),
 googleClientSecret:z.string().max(4000).optional(),
 clearGoogleClientSecret:z.boolean().optional()
}).strict();
export const connectAccountSchema=z.object({
 provider:z.enum(['google','microsoft','yahoo']),
 email:z.string().email().optional(),password:z.string().min(1).max(4000).optional(),
 profileId:z.string().uuid().optional(),id:z.string().uuid().optional()
}).strict();
export const accountSettingsSchema=z.object({
 id:z.string().uuid(),syncInterval:z.union([z.literal(0),z.literal(1),z.literal(5),z.literal(15),z.literal(30)]),
 displayName:z.string().trim().min(1).max(1000),profileId:z.string().uuid().nullable().optional()
}).strict();
export interface AccountConfiguration {googleClientId:string;microsoftClientId:string;googleSecretConfigured:boolean}
export interface AccountsAPI{
 configuration():Promise<AccountConfiguration>;
 saveConfiguration(value:z.infer<typeof accountConfigurationSchema>):Promise<AccountConfiguration>;
 list():Promise<Account[]>;
 profiles():Promise<Row[]>;
 connect(value:z.infer<typeof connectAccountSchema>):Promise<Account>;
 action(id:string,action:'sync'|'pause'|'resume'|'remove'):Promise<void>;
 settings(value:z.infer<typeof accountSettingsSchema>):Promise<void>;
 onUpdate(callback:()=>void):()=>void;
}
