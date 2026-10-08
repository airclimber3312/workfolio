import { z } from 'zod';
export const captureOptions = z.object({name:z.string().trim().min(1).max(160),screen:z.boolean(),microphone:z.boolean(),systemAudio:z.boolean(),sourceId:z.string().max(200).optional(),transcribe:z.boolean(),notes:z.boolean()}).refine(v=>v.screen||v.microphone||v.systemAudio,'Select at least one recording source.').refine(v=>!v.transcribe||v.microphone||v.systemAudio,'Live transcription needs an audio source.').refine(v=>!v.notes||v.transcribe,'AI notes require transcription.');
export type CaptureOptions=z.infer<typeof captureOptions>;
export interface CaptureSource {id:string;name:string;thumbnail:string;kind:'screen'|'window'|'tab';audioScope?:'tab'|'window'|'none'}
export interface LiveSegment {start:number;end:number;text:string}
export interface LiveResult {segments:LiveSegment[];partial:string;provider:string}
export interface Recording {id:string;name:string;path:string;createdAt:number;endedAt?:number;status:'recording'|'completed'|'interrupted';options:CaptureOptions;segments:LiveSegment[];notes:string;error?:string;liveProvider?:string;warning?:string}
export interface NoteAsset {id:string;name:string;kind:'image'|'audio';url:string}
export interface ModelDownload {id:string;name:string;received:number;total?:number;status:'downloading'|'completed'|'interrupted'}
export type NoteAction='summary'|'tasks'|'decisions'|'followup'|'questions'|'custom';
export interface Note {id:string;title:string;body:string;html?:string;assets?:NoteAsset[];updatedAt:number;recordingId?:string;transcriptJobId?:string}
export const accountSchema=z.object({provider:z.enum(['gmail','outlook','yahoo']),email:z.string().email().max(320).optional(),profileId:z.union([z.literal('default'),z.string().uuid()]).optional()}).strict();
export type AccountInput=z.infer<typeof accountSchema>;
export type SyncStatus='idle'|'syncing'|'synced'|'offline'|'error'|'reconnect'|'approval-required';
export interface Account {id:string;provider:AccountInput['provider'];email:string;connected:boolean;syncStatus:SyncStatus;lastSynced?:number;lastError?:string;retryAt?:number;profileIds:string[]}
export interface ProviderSetup {provider:AccountInput['provider'];configured:boolean;available:boolean;reason:string}
export const oauthApplicationSchema=z.object({provider:z.enum(['gmail','outlook']),clientId:z.string().trim().max(500),clientSecret:z.string().trim().max(1000).optional(),clearClientSecret:z.boolean().default(false),tenant:z.string().trim().regex(/^[a-zA-Z0-9.-]+$/).default('common')}).strict().superRefine((v,ctx)=>{
 if(v.clientId && (v.provider==='gmail'?!/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(v.clientId):!z.string().uuid().safeParse(v.clientId).success))ctx.addIssue({code:z.ZodIssueCode.custom,path:['clientId'],message:v.provider==='gmail'?'Use the Google Desktop app client ID ending in .apps.googleusercontent.com.':'Use the Microsoft application client ID (a UUID).'});
 if(v.provider==='outlook'&&v.clientSecret)ctx.addIssue({code:z.ZodIssueCode.custom,path:['clientSecret'],message:'Microsoft desktop applications use PKCE without a client secret.'});
 if(v.clearClientSecret&&v.clientSecret)ctx.addIssue({code:z.ZodIssueCode.custom,path:['clearClientSecret'],message:'Enter a secret or remove it, not both.'});
});
export type OAuthApplicationInput=z.input<typeof oauthApplicationSchema>;
export interface OAuthApplication {provider:'gmail'|'outlook';clientId:string;tenant:string;secretConfigured:boolean;source:'settings'|'environment'|'file'|'none'}
export interface OAuthCheck {checkedAt:number;message:string}
export interface Profile {id:string;name:string}
export interface MailPage {messages:MailMessage[];nextOffset?:number}
export interface MailQuery {accountId?:string;profileId?:string;offset?:number;limit?:number;search?:string}
export interface MailMessage {id:string;accountId:string;from:string;to:string;subject:string;date:string;snippet:string;body?:string;unread:boolean}
export interface CalendarEvent {id:string;accountId:string;title:string;start:string;end:string;location?:string}
export interface CalendarInput {title:string;start:string;end:string;location:string}
export interface WorkspaceAPI {
 captureSources():Promise<CaptureSource[]>;
 openBrowserCapture(kind:'tab'|'window',audio:boolean):Promise<string>;
 requestBrowserCapture(sourceId:string,sessionId:string):Promise<void>;
 answerBrowserCapture(sessionId:string,sdp:string):Promise<void>;
 releaseBrowserCapture(sessionId:string):Promise<void>;
 prepareCapture(sourceId:string,systemAudio:boolean):Promise<void>;
 beginRecording(options:CaptureOptions):Promise<Recording>;
 appendRecording(id:string,bytes:Uint8Array):Promise<void>;
 liveTranscribe(id:string,samples:Float32Array):Promise<LiveResult>;
 haltLive(id:string,reason:string):Promise<void>;
 finishRecording(id:string):Promise<Recording>;
 recordings():Promise<Recording[]>;
 openRecording(id:string):Promise<void>;
 transcribeRecording(id:string):Promise<void>;
 renameRecording(id:string,name:string):Promise<Recording>;
 deleteRecording(id:string):Promise<void>;
 createTranscriptNote(jobId:string):Promise<Note>;
 notes():Promise<Note[]>;
 saveNote(note:Note):Promise<Note>;
 deleteNote(id:string):Promise<void>;
 attachNoteAssets(id:string):Promise<NoteAsset[]>;
 openNoteAsset(id:string):Promise<void>;
 assistNote(input:{text:string;recordingId?:string;transcriptJobId?:string;action:NoteAction;instruction:string;model:string;device:string}):Promise<{text:string;provider:string}>;
 accounts():Promise<Account[]>;
 connectAccount(input:AccountInput):Promise<Account>;
 reconnectAccount(id:string):Promise<Account>;
 cancelAccountConnection():Promise<void>;
 disconnectAccount(id:string):Promise<{revoked:boolean;notice:string}>;
 syncAccounts(id?:string):Promise<void>;
 accountSetup():Promise<ProviderSetup[]>;
 oauthApplications():Promise<OAuthApplication[]>;
 saveOAuthApplication(input:OAuthApplicationInput):Promise<OAuthApplication[]>;
 checkOAuthApplication(provider:'gmail'|'outlook'):Promise<OAuthCheck>;
 profiles():Promise<Profile[]>;
 createProfile(name:string):Promise<Profile>;
 associateAccount(accountId:string,profileId:string,linked:boolean):Promise<void>;
 mailPage(query:MailQuery):Promise<MailPage>;
 mail(accountId?:string):Promise<MailMessage[]>;
 readMail(accountId:string,id:string):Promise<MailMessage>;
 sendMail(accountId:string,to:string,subject:string,body:string):Promise<void>;
 calendar(start:string,end:string,accountId?:string,profileId?:string):Promise<CalendarEvent[]>;
 createEvent(accountId:string,event:CalendarInput):Promise<void>;
}
