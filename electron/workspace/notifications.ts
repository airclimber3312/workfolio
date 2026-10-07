import {Notification} from 'electron';
import type {Repository} from './repository';
import {workspacePreferencesSchema,type WorkspacePreferences} from '../../shared/preferences';
import type {Row} from '../../shared/domain';
export class WorkspaceNotifications{
 private timer:NodeJS.Timeout;private preferences=workspacePreferencesSchema.parse({});private notified=new Set<string>();private previousAccounts=new Map<string,string>();private previousEvents=new Map<string,string>();private previousImportant=new Set<string>();private primed=false;
 constructor(private repo:Repository,private log:(message:string)=>void){this.timer=setInterval(()=>void this.upcoming().catch(e=>this.log('Notification: '+e.message)),60000);this.timer.unref();void this.reload().catch(e=>this.log('Notification preferences: '+e.message));}
 async reload(){this.preferences=workspacePreferencesSchema.parse((await this.repo.get('settings','workspace-preferences'))?.value||{});}
 private show(kind:keyof WorkspacePreferences['notifications'],key:string,title:string,body:string){if(!this.preferences.notifications.enabled||!this.preferences.notifications[kind]||this.notified.has(key)||!Notification.isSupported())return;this.notified.add(key);if(this.notified.size>5000)this.notified.clear();try{const notification=new Notification({title,body});notification.on('failed',()=>{});notification.show();}catch(error){this.log('Desktop notification: '+(error as Error).message);}}
 async providerUpdate(){await this.reload();const accounts=await this.repo.list('accounts',{limit:500});for(const account of accounts){if(account.syncState==='error'||account.syncState==='authorization-required'){if(this.previousAccounts.get(account.id)!==account.error)this.show('syncFailure',account.id+':'+account.error,'Account sync needs attention',account.displayName+': '+account.error);}this.previousAccounts.set(account.id,account.error||'');}
  const events=await this.repo.list('calendar_events',{limit:500});for(const event of events){const signature=[event.title,event.startTime,event.endTime,event.status].join('|');if(this.primed&&this.previousEvents.has(event.id)&&this.previousEvents.get(event.id)!==signature)this.show('calendarChanges',event.id+':'+signature,'Calendar event changed',event.title);this.previousEvents.set(event.id,signature);}
  const messages=await this.repo.list('emails',{limit:500});for(const email of messages.filter(m=>!m.isRead&&(m.isStarred||m.labels?.includes('IMPORTANT')))){if(this.primed&&!this.previousImportant.has(email.id))this.show('importantEmail',email.id,'Important unread email',email.subject);this.previousImportant.add(email.id);}this.primed=true;
 }
 private async upcoming(){await this.reload();const now=Date.now();for(const meeting of await this.repo.list('meetings',{limit:500})){const delta=Date.parse(meeting.startTime)-now;if(meeting.status==='scheduled'&&delta>=0&&delta<=this.preferences.notifications.leadMinutes*60000)this.show('upcomingMeetings',meeting.id+':'+meeting.startTime,'Meeting starting soon',meeting.title+' · '+new Date(meeting.startTime).toLocaleTimeString());}}
 recording(row:Row){if(row.status==='stopped')this.show('recordingCompleted',row.id+':recorded','Recording saved',row.title);}
 transcript(id:string,title:string){this.show('transcriptionCompleted',id+':transcript','Transcript ready',title);}
 diarizationFailed(id:string,title:string){this.show('diarizationFailure',id+':diarization-failed','Diarization needs attention',title);}
 close(){clearInterval(this.timer);}
}
