import { z } from 'zod';
export const entityNames=['profiles','accounts','email_accounts','calendar_accounts','emails','email_threads','attachments','calendars','calendar_events','meetings','recordings','transcripts','transcript_segments','speakers','jobs','companies','applications','notes','live_sessions','sync_state','settings','logs'] as const;
export type EntityName=typeof entityNames[number];
export const providers=['google','microsoft','yahoo','local'] as const;
const id=z.string().uuid();
const optionalId=id.nullable().optional();
const text=z.string().max(2000000);
const short=z.string().max(1000);
const base={id:id.optional(),profileId:optionalId};
const timestamp=z.string().datetime({offset:true});
const url=z.union([z.literal(''),z.string().url().max(8192)]).default('');
export const schemas={
profiles:z.object({id:id.optional(),name:short.min(1),candidateName:short.default(''),status:short.default('active'),tags:z.array(short).default([])}),
accounts:z.object({...base,provider:z.enum(providers),displayName:short.default(''),email:z.string().email(),syncEnabled:z.boolean().default(true),syncInterval:z.number().int().min(0).max(60).default(5),syncState:z.enum(['connected','paused','syncing','error','authorization-required']).default('connected'),lastSyncTime:timestamp.nullable().optional(),error:short.default(''),credentialRef:id.optional(),metadata:z.record(z.unknown()).default({})}),
meetings:z.object({...base,title:short.min(1),provider:short.default('Unknown'),meetingUrl:url,calendarEventId:optionalId,startTime:timestamp,endTime:timestamp,participants:z.array(short).default([]),status:z.enum(['scheduled','active','completed','cancelled']).default('scheduled'),notes:text.default(''),recordingId:optionalId,transcriptId:optionalId,jobId:optionalId,applicationId:optionalId,sourceType:short.default('manual'),sourceMetadata:z.record(z.unknown()).default({})}),
calendar_events:z.object({...base,providerEventId:short.optional(),calendarAccountId:optionalId,calendarId:optionalId,title:short.min(1),description:text.default(''),location:short.default(''),startTime:timestamp,endTime:timestamp,timezone:short.default('UTC'),allDay:z.boolean().default(false),attendees:z.array(short).default([]),organizer:short.default(''),meetingUrl:url,meetingProvider:short.default('Unknown'),status:short.default('confirmed'),recurrence:z.array(short).default([]),reminders:z.array(z.number()).default([]),providerMetadata:z.record(z.unknown()).default({})}),
jobs:z.object({...base,companyId:optionalId,title:short.min(1),url,location:short.default(''),remoteType:short.default('unspecified'),description:text.default(''),source:short.default('manual'),status:z.enum(['Saved','Applied','Recruiter Screen','Interviewing','Offer','Rejected','Withdrawn']).default('Saved')}),
companies:z.object({id:id.optional(),name:short.min(1),url}),
applications:z.object({...base,jobId:id,status:short.default('Saved'),appliedAt:timestamp.nullable().optional(),interviewStage:short.default(''),notes:text.default('')}),
notes:z.object({...base,meetingId:optionalId,transcriptId:optionalId,timestamp:z.number().min(0).default(0),text:text.min(1)}),
} as const;
export type Profile=z.infer<typeof schemas.profiles>;
export type Account=z.infer<typeof schemas.accounts>&{id:string};
export interface Row {id:string;profileId?:string|null;[key:string]:any}
export interface EmailAddress {name?:string;address:string}
export interface EmailMessage extends Row {providerMessageId:string;accountId:string;threadId:string;folder:string;from:EmailAddress[];to:EmailAddress[];cc:EmailAddress[];bcc:EmailAddress[];subject:string;preview:string;bodyText:string;bodyHtml:string;receivedAt:string;isRead:boolean;isStarred:boolean;hasAttachments:boolean;labels:string[];providerMetadata:Record<string,any>}
export interface CalendarEvent extends Row {calendarAccountId?:string;calendarId?:string;providerEventId?:string;title:string;startTime:string;endTime:string;timezone:string;attendees:string[];meetingUrl:string;meetingProvider:string;status:string;providerMetadata:Record<string,any>}
export interface DomainQuery {entity:EntityName;profileId?:string;accountId?:string;meetingId?:string;folder?:string;search?:string;limit?:number;offset?:number}
export interface LiveStart {title:string;mode:'microphone'|'system'|'application'|'chrome';microphone:boolean;processId?:number;meetingId?:string;profileId?:string;model:string;device:'auto'|'cpu'|'cuda';language:string|null;latency:'low'|'balanced'|'accuracy';transcribe:boolean;videoSourceId?:string;finalize:boolean}
export interface WorkspaceAPI {
 list(query:DomainQuery):Promise<Row[]>;
 get(entity:EntityName,id:string):Promise<Row|null>;
 save(entity:EntityName,value:Row|Record<string,unknown>):Promise<Row>;
 remove(entity:EntityName,id:string):Promise<void>;
 search(query:string,profileId?:string):Promise<Row[]>;
 openUrl(url:string):Promise<void>;
 connectAccount(input:{provider:'google'|'microsoft'|'yahoo';clientId?:string;clientSecret?:string;email?:string;password?:string;profileId?:string;id?:string}):Promise<Account>;
 accountAction(id:string,action:'sync'|'pause'|'resume'|'remove'|'reconnect'):Promise<void>;
 mailAction(id:string,action:'read'|'unread'|'archive'|'trash'|'star'|'unstar'):Promise<void>;
 sendMail(input:{accountId:string;to:string[];cc:string[];bcc:string[];subject:string;body:string;mode:'compose'|'reply'|'replyAll'|'forward'|'draft';messageId?:string;attachments:string[]}):Promise<void>;
 selectAttachments():Promise<Row[]>;
 downloadAttachment(id:string):Promise<void>;
 calendarAction(action:'save'|'delete'|'rsvp',event:Row,response?:'accepted'|'declined'|'tentative'):Promise<Row|void>;
 captureSources():Promise<{processes:Row[];screens:Row[];helperAvailable:boolean}>;
 liveStart(input:LiveStart):Promise<Row>;
 liveAction(id:string,action:'pause'|'resume'|'stop'|'mark'|'microphone'|'remote'|'transcribe'|'finalize',value?:boolean):Promise<void>;
 liveAudio(id:string,track:'mic'|'remote',pcm:ArrayBuffer):Promise<void>;
 liveVideo(id:string,bytes:ArrayBuffer):Promise<void>;
 armDisplay(sourceId:string,systemAudio:boolean):Promise<void>;
 recordingAction(id:string,action:'play'|'transcribe'|'diarize'|'folder'|'file'|'delete'):Promise<string|void>;
 preferences():Promise<Record<string,unknown>>;
 savePreferences(value:Record<string,unknown>):Promise<void>;
 chromePairing():Promise<{port:number;token:string}>;
 onUpdate(callback:(event:{entity?:EntityName;id?:string;live?:Row})=>void):()=>void;
}
export function meetingLink(value:string) {
 const pattern=/https?:\/\/[^\s<>"')]+/gi;
 for(const candidate of value.match(pattern)||[]) {
  try {const parsed=new URL(candidate.replace(/[.,;]+$/,''));const host=parsed.hostname.toLowerCase();
   const provider=host==='meet.google.com'?'Google Meet':host==='teams.microsoft.com'||host==='teams.live.com'?'Microsoft Teams':host==='zoom.us'||host.endsWith('.zoom.us')?'Zoom':host==='webex.com'||host.endsWith('.webex.com')?'Webex':null;
   if(provider)return {url:parsed.href,provider};
  }catch{}
 }
 return {url:'',provider:'Unknown'};
}
