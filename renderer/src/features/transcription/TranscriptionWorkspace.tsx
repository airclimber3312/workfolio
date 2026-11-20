import type {DesktopState} from '../../hooks/useDesktop';
import {Transcribe} from './Transcribe';
import {Jobs} from './Jobs';

export function TranscriptionWorkspace({state,tab,onTab,openTranscript,visible}:{state:DesktopState;tab:'new'|'history';onTab:(tab:'new'|'history')=>void;openTranscript:(id:string,assistant?:boolean)=>void;visible:boolean}) {
  const active=state.jobs.filter(job=>!['Completed','Failed','Cancelled'].includes(job.state)).length;
  return <div className="transcription-workspace">
    <div className="transcription-tabs" role="tablist" aria-label="Transcription workspace" onKeyDown={event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?'new':event.key==='End'?'history':tab==='new'?'history':'new';onTab(next);document.getElementById(`transcription-${next}-tab`)?.focus();}}>
      <button id="transcription-new-tab" role="tab" tabIndex={tab==='new'?0:-1} aria-selected={tab==='new'} aria-controls="transcription-new" onClick={()=>onTab('new')}>New transcription</button>
      <button id="transcription-history-tab" role="tab" tabIndex={tab==='history'?0:-1} aria-selected={tab==='history'} aria-controls="transcription-history" onClick={()=>onTab('history')}>Queue & history{active>0&&<span className="badge">{active} active</span>}</button>
    </div>
    <div id="transcription-new" role="tabpanel" aria-labelledby="transcription-new-tab" hidden={tab!=='new'} className="page-body"><Transcribe state={state} openJobs={()=>onTab('history')}/></div>
    <div id="transcription-history" role="tabpanel" aria-labelledby="transcription-history-tab" hidden={tab!=='history'}><Jobs state={state} openTranscript={openTranscript} visible={visible&&tab==='history'}/></div>
  </div>;
}
