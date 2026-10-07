import {useEffect,useState} from 'react';
import {Card,Field,Toggle} from '../components/Controls';
import {workspacePreferencesSchema,type WorkspacePreferences} from '../../../shared/preferences';
export function WorkspacePreferences({navigate}:{navigate:(page:string)=>void}){
 const [value,setValue]=useState(workspacePreferencesSchema.parse({})),[loaded,setLoaded]=useState(false),[status,setStatus]=useState('Loading workspace preferences…');
 useEffect(()=>{void window.desktop.workspace.preferences().then(v=>{setValue(v);setLoaded(true);setStatus('Workspace preferences saved.');}).catch(e=>setStatus(e.message));},[]);
 const save=async(patch:any)=>{setStatus('Saving workspace preferences…');try{await window.desktop.workspace.savePreferences(patch);setStatus('Workspace preferences saved.');}catch(e){setStatus((e as Error).message);}};
 const change=(key:keyof WorkspacePreferences['notifications'],next:boolean|number)=>{setValue(v=>({...v,notifications:{...v.notifications,[key]:next}}));void save({notifications:{[key]:next}});};
 return <><Card title="Workspace organization" description="Manage profiles and provider configuration in their dedicated sections."><div className="button-row"><button onClick={()=>navigate('profiles')}>Manage profiles</button><button onClick={()=>navigate('accounts')}>Accounts / email / calendar sync</button><button onClick={()=>navigate('live')}>Recording / live transcription</button><button onClick={()=>navigate('meetings')}>Meetings and notes</button></div></Card>
 <Card title="Notifications" description="Notifications are optional and use the Windows desktop notification system."><fieldset disabled={!loaded} className="notification-options">
 <Toggle label="Enable desktop notifications" value={value.notifications.enabled} onChange={v=>change('enabled',v)}/>
 {([['upcomingMeetings','Upcoming meetings'],['importantEmail','Important unread emails'],['syncFailure','Account sync failures'],['recordingCompleted','Recording completed'],['transcriptionCompleted','Transcript completed'],['diarizationFailure','Diarization failures'],['calendarChanges','Calendar event changes']] as const).map(([key,label])=><Toggle key={key} label={label} value={value.notifications[key]} onChange={v=>change(key,v)}/>)}
 <Field label="Meeting reminder"><select value={value.notifications.leadMinutes} onChange={e=>change('leadMinutes',Number(e.target.value))}>{[5,10,15,30].map(n=><option key={n} value={n}>{n} minutes before</option>)}</select></Field></fieldset><p className="muted" role="status">{status}</p></Card></>;
}
