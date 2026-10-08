import type {Account,AccountInput,MailMessage,CalendarEvent,CalendarInput} from '../../shared/workspace';
export type Provider=AccountInput['provider'];
export interface Credential {clientId:string;clientSecret?:string;accessToken:string;refreshToken?:string;expiresAt:number;scopes:string[]}
export interface StoredAccount extends Account {subject:string;createdAt:number;retryDeferred?:boolean}
export interface OAuthConfig {provider:Provider;clientId:string;clientSecret?:string;authorize:string;token:string;scopes:string[];redirectHost:'127.0.0.1'|'localhost';revoke?:string}
export interface MailChanges {messages:MailMessage[];removed:string[];cursor:string;full:boolean}
export interface ProviderAdapter {
 readonly provider:Provider;
 identity(accessToken:string,signal?:AbortSignal):Promise<{subject:string;email:string}>;
 syncMail(cursor?:string):Promise<MailChanges>;
 readMail(id:string):Promise<MailMessage>;
 markRead(id:string):Promise<void>;
 sendMail(to:string,subject:string,body:string):Promise<void>;
 calendar(start:string,end:string):Promise<CalendarEvent[]>;
 createEvent(event:CalendarInput):Promise<void>;
}
export interface CredentialStore {get(id:string):Credential|undefined;set(id:string,value:Credential):void;delete(id:string):void;has(id:string):boolean}
