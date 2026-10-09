import {useCallback,useSyncExternalStore} from 'react';
export interface AssistantDraft {text:string;provider:string;label?:string;saved?:boolean}
interface SessionState {draft?:AssistantDraft;busy:boolean}
const empty:SessionState={busy:false};
/** Renderer memory only: drafts live until discarded or this app window closes. */
export class SessionDrafts {
 private values=new Map<string,SessionState>();
 private listeners=new Set<()=>void>();
 get=(key:string)=>this.values.get(key)||empty;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 update(key:string,patch:Partial<SessionState>){if(!key)return;this.values.set(key,{...this.get(key),...patch});for(const listener of this.listeners)listener();}
}
const session=new SessionDrafts();
export function useSessionAssistant(key:string){
 const get=useCallback(()=>session.get(key),[key]);
 const state=useSyncExternalStore(session.subscribe,get);
 const update=useCallback((patch:Partial<SessionState>)=>session.update(key,patch),[key]);
 return {...state,update};
}
