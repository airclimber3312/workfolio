import {cloudNoteModel} from '../../../../shared/noteProviders';
import {useSessionAssistant} from '../notes/sessionDrafts';
import {useModelAvailability} from '../models/ModelAvailability';
import {useState} from 'react';
import {noteActions} from '../../../../shared/noteModels';
import type {NoteAction} from '../../../../shared/workspace';
import type {DesktopState} from '../../hooks/useDesktop';
import {Markdown} from '../../components/Markdown';
import {NoteModelPicker} from '../notes/NoteModelPicker';

export function TranscriptAssistant({state,jobId,title,sourceText}:{state:DesktopState;jobId:string;title:string;sourceText:()=>string}){
 const {available}=useModelAvailability();
 const [modelReady,setModelReady]=useState(true);
 const [action,setAction]=useState<NoteAction>('summary'),[instruction,setInstruction]=useState(''),[model,setModel]=useState<string>(state.settings.notesModel),[device,setDevice]=useState<string>(state.settings.notesDevice),[advanced,setAdvanced]=useState(false);
 const {draft,busy,update}=useSessionAssistant('transcript:'+jobId);
 const saved=draft?.saved||false;
 const setBusy=(value:boolean)=>update({busy:value});
 const setDraft=(value:typeof draft)=>update({draft:value});
 const setSaved=(value:boolean)=>{if(draft)update({draft:{...draft,saved:value}});};
 const progress=state.logs.filter(e=>e.message.startsWith('Meeting AI ')).at(-1)?.message;
 const generate=async()=>{setBusy(true);try{const result=await window.desktop.assistNote({text:sourceText(),action,instruction,model,device});setDraft({...result,label:noteActions.find(a=>a.id===action)!.label});}finally{setBusy(false);}};
 return <details className="transcript-ai" open={!!draft||busy}><summary><b>Meeting assistant</b><span>{busy?'Generating draft...':draft?'Draft ready':'Minutes, tasks, decisions & more'}</span></summary><div className="transcript-ai-body"><p>Use the full transcript for minutes, tasks, decisions, follow-up drafts, questions, or your own instruction. Current edits are included without saving the transcript.</p><div className="assistant-controls"><label>Action<select aria-label="Transcript AI action" disabled={busy} value={action} onChange={e=>{const next=e.target.value as NoteAction;setAction(next);if(next==='questions'||next==='custom')setAdvanced(true);}}>{noteActions.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label></div><details className="assistant-advanced" open={advanced} onToggle={e=>setAdvanced(e.currentTarget.open)}><summary>Additional options</summary><div className="assistant-controls"><NoteModelPicker onReady={setModelReady} value={model} onChange={setModel} disabled={busy}/><label>Compute<select aria-label="Transcript AI device" value={device} disabled={busy} onChange={e=>setDevice(e.target.value)}><option value="auto">Auto</option><option value="cpu">CPU</option><option value="cuda">GPU</option></select></label></div><textarea aria-label="Transcript AI instruction" disabled={busy} value={instruction} onChange={e=>setInstruction(e.target.value)} placeholder={action==='questions'?'Ask a question about this transcript':action==='custom'?'Describe what you want to create':'Optional instructions or focus area'}/></details><div className="assistant-footer"><small>{busy?progress||'Preparing local model / generating…':(cloudNoteModel(model)?'Transcript text is sent to the selected cloud provider. Review the draft before saving.':'Generated drafts stay local. Review before saving.')}</small><button className="primary" disabled={busy||!modelReady||(!cloudNoteModel(model)&&!available('notes',model))||(['questions','custom'].includes(action)&&!instruction.trim())} onClick={()=>void state.run(generate)}>{busy?'Generating…':'Generate draft'}</button></div>{draft&&<div className="assistant-result"><b>{draft.label} · {draft.provider.toUpperCase()}</b><Markdown text={draft.text}/><div className="button-row"><button className="primary" disabled={saved||busy} onClick={()=>void state.run(async()=>{setBusy(true);try{await window.desktop.saveNote({id:crypto.randomUUID(),title:(title+' — '+draft.label).slice(0,200),body:draft.text,transcriptJobId:jobId,updatedAt:Date.now()});setSaved(true);state.setNotice('AI draft saved in Notes.');}finally{setBusy(false);}})}>{saved?'Saved in Notes':'Save to Notes'}</button><button onClick={()=>void state.run(()=>window.desktop.copyText(draft.text))}>Copy</button><button disabled={busy} onClick={()=>setDraft(undefined)}>Discard draft</button></div></div>}</div></details>;
}
