import {useEffect,useState} from 'react';
import type {GeneratedDocumentSummary,GeneratedDocumentPreview} from '../../../../shared/career';
import {profilePreviewHtml} from '../../../../shared/careerProfilePreview';
import {AtsMatch,resumePlainText} from './AtsMatch';

export function GeneratedDocumentsView({profileId}:{profileId:string}) {
  const [documents,setDocuments]=useState<GeneratedDocumentSummary[]>([]),[selected,setSelected]=useState('');
  const [preview,setPreview]=useState<GeneratedDocumentPreview>(),[kind,setKind]=useState<'resume'|'cover'>('resume'),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void window.desktop.careerGeneratedDocuments(profileId).then(rows=>{if(active)setDocuments(rows);}).catch(error=>{if(active)setError(error.message);});
    return ()=>{active=false;};
  },[profileId]);
  useEffect(()=>{
    if(!selected)return;
    let active=true;
    setPreview(undefined);
    setError('');
    void window.desktop.careerGeneratedPreview(profileId,selected).then(value=>{if(active)setPreview(value);}).catch(error=>{if(active)setError(error.message);});
    return ()=>{active=false;};
  },[profileId,selected]);
  return <section className="generated-documents">
    <h3>Generated resumes and cover letters</h3>
    {error&&<p role="alert">{error}</p>}
    {documents.length>0?<label>Application document<select value={selected} onChange={event=>setSelected(event.target.value)}>
      <option value="">Choose an application document</option>
      {documents.map(row=><option key={row.id} value={row.id}>{row.company} / {row.title} ({new Date(row.createdAt).toLocaleString()})</option>)}
    </select></label>:<p>Generated documents will appear here after a career workflow runs.</p>}
    {selected&&preview&&<>
      <div className="button-row" aria-label="Document type">
        <button aria-pressed={kind==='resume'} onClick={()=>setKind('resume')}>Resume</button>
        <button aria-pressed={kind==='cover'} onClick={()=>setKind('cover')}>Cover letter</button>
      </div>
      <iframe className="generated-document-preview" title={kind==='resume'?'Generated resume':'Generated cover letter'} sandbox="" srcDoc={profilePreviewHtml(kind==='resume'?preview.resumeHtml:preview.coverHtml)}/>
      <AtsMatch key={selected} resume={resumePlainText(preview.resumeHtml)} job={preview.description}/>
    </>}
  </section>;
}
