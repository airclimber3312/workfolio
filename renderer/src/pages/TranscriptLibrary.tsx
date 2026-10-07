import {useState} from 'react';
import {Card,Field} from '../components/Controls';
import {useRows} from '../hooks/useWorkspace';
export function TranscriptLibrary({profileId,openTranscript}:{profileId?:string;openTranscript:(id:string)=>void}){
 const {rows,error,setError}=useRows('transcripts',{profileId}),meetings=useRows('meetings',{profileId}).rows;
 const [query,setQuery]=useState(''),[date,setDate]=useState(''),[meeting,setMeeting]=useState('');
 const filtered=rows.filter(t=>(!query||(t.title+' '+(t.segments||[]).map((s:any)=>s.text).join(' ')).toLowerCase().includes(query.toLowerCase()))&&(!meeting||t.meetingId===meeting)&&(!date||new Date(t.createdAt).toLocaleDateString('en-CA')===new Date(date+'T12:00:00').toLocaleDateString('en-CA')));
 return <Card title="Saved transcripts" description="Search your local transcript library. The workspace profile filter also applies here.">
 {error&&<p role="alert">{error}</p>}<div className="form-grid account-config"><Field label="Search saved transcripts"><input value={query} onChange={e=>setQuery(e.target.value)}/></Field><Field label="Transcript date"><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="Transcript meeting"><select value={meeting} onChange={e=>setMeeting(e.target.value)}><option value="">All meetings</option>{meetings.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></Field></div>
 {!filtered.length?<p>No matching saved transcripts.</p>:filtered.map(t=><article className="account-item" key={t.id}><div className="job-top"><h3>{t.title}</h3><span>{new Date(t.createdAt).toLocaleString()}</span></div><div className="button-row"><button onClick={()=>void window.desktop.workspace.reviewTranscript(t.id).then(openTranscript).catch(e=>setError(e.message))}>Review saved transcript</button>{t.recordingId&&<button onClick={()=>void window.desktop.live.recordingAction(t.recordingId,'file').catch(e=>setError(e.message))}>Show recording</button>}{meetings.find(m=>m.id===t.meetingId)?.meetingUrl&&<button onClick={()=>void window.desktop.workspace.openUrl(meetings.find(m=>m.id===t.meetingId)!.meetingUrl).catch(e=>setError(e.message))}>Open linked meeting</button>}</div></article>)}
 </Card>;
}
