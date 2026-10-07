import type {WorkspacePreferences,WorkspacePreferencePatch} from './preferences';
import type {DomainQuery,EntityName,Row} from './domain';
export interface WorkspaceDataAPI{
 overview(profileId:string|undefined,start:string,end:string):Promise<{todayMeetings:number;unreadEmails:number;interviewJobs:number;activeRecordings:number;upcoming:Row[];recentTranscripts:Row[];recentJobs:Row[];syncAccounts:Row[]}>;
 preferences():Promise<WorkspacePreferences>;
 savePreferences(value:WorkspacePreferencePatch):Promise<void>;
 reviewTranscript(id:string):Promise<string>;
 list(query:DomainQuery):Promise<Row[]>;
 get(entity:EntityName,id:string):Promise<Row|null>;
 save(entity:EntityName,value:Record<string,unknown>):Promise<Row>;
 remove(entity:EntityName,id:string):Promise<void>;
 search(query:string,profileId?:string):Promise<Row[]>;
 openUrl(url:string):Promise<void>;
 mailAction(id:string,action:'read'|'unread'|'archive'|'trash'|'star'|'unstar'):Promise<void>;
 sendMail(input:{accountId:string;to:string[];cc:string[];bcc:string[];subject:string;body:string;mode:'compose'|'reply'|'replyAll'|'forward'|'draft';messageId?:string;attachments:string[]}):Promise<void>;
 selectAttachments():Promise<Row[]>;
 downloadAttachment(id:string):Promise<void>;
 calendarAction(action:'save'|'delete'|'rsvp',event:Record<string,unknown>,response?:'accepted'|'declined'|'tentative'):Promise<Row|void>;
 onUpdate(callback:(entity?:EntityName)=>void):()=>void;
}
