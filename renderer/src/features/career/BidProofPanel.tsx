import {useEffect,useState} from 'react';
import type {BidProofInventory,CareerProfile} from '../../../../shared/career';
import {careerModelSelection,cloudNoteModel} from '../../../../shared/noteProviders';
import {profileToday} from '../../../../shared/careerWorkbook';
import {Card} from '../../components/Controls';
import {NoteModelPicker} from '../notes/NoteModelPicker';
import type {Perform} from './SheetSetup';

export function BidProofPanel({profile,busy,perform,defaultModel}:{profile:CareerProfile;busy:boolean;perform:Perform;defaultModel:string}) {
  const [date,setDate]=useState(()=>profileToday(profile)),[folder,setFolder]=useState(profile.bidProofFolder);
  const [template,setTemplate]=useState(profile.bidProofTemplate),[model,setModel]=useState(careerModelSelection(defaultModel));
  const [ready,setReady]=useState(false),[reference,setReference]=useState(''),[inventory,setInventory]=useState<BidProofInventory>();
  useEffect(()=>{setInventory(undefined);},[date,folder,template]);
  const refresh=async()=>{
    setInventory(undefined);
    await window.desktop.careerBidProofSave(profile.id,template);
    if(profile.sheetId)await window.desktop.careerSyncDate(profile.id,date);
    setInventory(await window.desktop.careerBidProofInventory(profile.id,date));
  };
  return <Card title="Bid proof review" description="Find saved application pages for jobs marked Applied on the selected date.">
    <div className="bid-proof-form">
      <label>Screenshots folder<div className="input-button"><input readOnly value={folder} placeholder="Choose a folder"/><button disabled={busy} onClick={()=>void perform('',async()=>{
        const chosen=await window.desktop.careerBidProofFolder(profile.id);
        if(chosen)setFolder(chosen);
      })}>Browse</button></div></label>
      <label>Dated subfolder pattern<input value={template} maxLength={120} onChange={event=>setTemplate(event.target.value)}/>
        <small>Available variables {'{month}'}, {'{date}'}, {'{year}'}, {'{MM}'}, {'{DD}'}, and {'{iso}'}.</small>
      </label>
      <label>Batch date<input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label>
    </div>
    <div className="button-row">
      <button disabled={busy||!template.trim()} onClick={()=>void perform('Bid proof folder pattern saved.',()=>window.desktop.careerBidProofSave(profile.id,template))} title="Save this pattern for future bid-proof checks">Save pattern</button>
      <button className="primary" disabled={busy||!date||!folder||!template.trim()} onClick={()=>void perform('Bid proof inventory refreshed.',refresh)}>Find saved proof</button>
    </div>
    {inventory&&<section className="bid-proof-results">
      <h3>Applied jobs</h3>
      <p className="path-text">{inventory.folder}</p>
      <p>{inventory.entries.length} distinct jobs, {inventory.excluded} other statuses, {inventory.duplicates} duplicate rows</p>
      <div className="native-table-scroll"><table className="native-overview">
        <thead><tr><th>Company and role</th><th>Sheet row</th><th>Saved proof</th></tr></thead>
        <tbody>{inventory.entries.map(entry=><tr key={entry.id}>
          <td>{entry.company} / {entry.title}</td><td>{entry.sheetTab} / {entry.sheetRow}</td>
          <td>{entry.proof.length?entry.proof.join(', '):'Missing'}{!entry.hasDescription&&<small>Job description missing</small>}</td>
        </tr>)}</tbody>
      </table></div>
      {!!inventory.unmatched.length&&<p>Unmatched proof files ({inventory.unmatched.length})</p>}
      {!!inventory.unreadable.length&&<p role="status">Unreadable proof files ({inventory.unreadable.length})</p>}
      <h3>Review captured answers</h3>
      <NoteModelPicker label="Bid review" value={model} onChange={setModel} onReady={setReady} disabled={busy}/>
      <label>Additional verified profile facts<textarea rows={3} maxLength={40000} value={reference} onChange={event=>setReference(event.target.value)}/></label>
      {cloudNoteModel(model)&&<p>The selected provider receives captured answers, the saved job description, and profile facts for this review.</p>}
      <div className="button-row"><button className="primary" disabled={busy||!ready||!inventory.entries.length} onClick={()=>void perform('',async()=>{
        const file=await window.desktop.careerBidProofReport(profile.id,date,model,reference);
        return file?'Bid proof review saved to '+file:undefined;
      })}>Review answers and save HTML</button></div>
    </section>}
  </Card>;
}
