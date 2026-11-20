import {useEffect,useState} from 'react';
import type {CareerApplication,GeneratedDocumentPreview} from '../../../../shared/career';
import {profilePreviewHtml} from '../../../../shared/careerProfilePreview';
import {AtsMatch,resumePlainText} from './AtsMatch';
import {CallDialog} from './CallDialogs';

export function GeneratedDocumentDialog({job,documentId,initialKind,onClose}:{job:CareerApplication;documentId:string;initialKind:'resume'|'cover';onClose:()=>void}) {
  const [preview,setPreview]=useState<GeneratedDocumentPreview>(),[kind,setKind]=useState(initialKind);
  const [error,setError]=useState(''),[showHtml,setShowHtml]=useState(false);
  useEffect(()=>{
    let active=true;
    void window.desktop.careerGeneratedPreview(job.profileId,documentId).then(value=>{if(active)setPreview(value);}).catch((error:Error)=>{
      if(active)setError(error.message.replace(/^Error invoking remote method '[^']+': Error: /,''));
    });
    return ()=>{active=false;};
  },[job.profileId,documentId]);
  const title=kind==='resume'?'Resume':'Cover letter';
  const pdf=kind==='resume'?preview?.resumePdfUrl:preview?.coverPdfUrl;
  const html=kind==='resume'?preview?.resumeHtml:preview?.coverHtml;
  const url=kind==='resume'?job.resumeUrl:job.coverUrl;
  return <CallDialog title={title} subtitle={job.company+' / '+job.title} onClose={onClose} wide>
    <div className="call-dialog-body generated-document-dialog">
      {error&&<p role="alert">{error}</p>}
      {!error&&!preview&&<p role="status">Loading document...</p>}
      {preview&&<>
        <div className="generated-document-toolbar">
          <div className="button-row" role="group" aria-label="Document type">
            <button aria-pressed={kind==='resume'} onClick={()=>{setKind('resume');setShowHtml(false);}}>Resume</button>
            <button aria-pressed={kind==='cover'} onClick={()=>{setKind('cover');setShowHtml(false);}}>Cover letter</button>
          </div>
          <div className="button-row">
            {pdf&&html&&<button onClick={()=>setShowHtml(value=>!value)}>{showHtml?'Show PDF':'Show HTML'}</button>}
            {/^(https:|file:)/.test(url)&&<button onClick={()=>void window.desktop.careerOpenUrl(url).catch((e:Error)=>setError(e.message))}>Open link externally</button>}
          </div>
        </div>
        {pdf&&!showHtml?<iframe className="generated-document-preview" title={title+' PDF'} src={pdf}/>:
          html?<iframe className="generated-document-preview" title={title+' HTML'} sandbox="" srcDoc={profilePreviewHtml(html)}/>:
          <p>No saved preview for this document.</p>}
        {kind==='resume'&&preview.resumeHtml&&<AtsMatch resume={resumePlainText(preview.resumeHtml)} job={preview.description}/>}
      </>}
    </div>
  </CallDialog>;
}
