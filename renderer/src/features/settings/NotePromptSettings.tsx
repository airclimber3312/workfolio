import {useState} from 'react';
import {Card} from '../../components/Controls';
import type {DesktopState} from '../../hooks/useDesktop';

export function NotePromptSettings({state}:{state:DesktopState}) {
  const [selected,setSelected]=useState(''),[name,setName]=useState(''),[instruction,setInstruction]=useState('');
  const prompts=state.settings.notePrompts;
  const choose=(id:string)=>{
    const prompt=prompts.find(item=>item.id===id);
    setSelected(id);
    setName(prompt?.name??'');
    setInstruction(prompt?.instruction??'');
  };
  return <Card title="Note prompts" description="Save instructions to reuse in Notes, Transcript, and Recording.">
    <div className="form-grid two-columns">
      <label>Saved prompt<select value={selected} onChange={event=>choose(event.target.value)}>
        <option value="">New prompt</option>
        {prompts.map(prompt=><option key={prompt.id} value={prompt.id}>{prompt.name}</option>)}
      </select></label>
      <label>Prompt name<input value={name} maxLength={80} onChange={event=>setName(event.target.value)}/></label>
    </div>
    <label>Instructions<textarea rows={4} maxLength={4000} value={instruction} onChange={event=>setInstruction(event.target.value)}/></label>
    <div className="button-row">
      <button className="primary" disabled={!name.trim()||!instruction.trim()||(!selected&&prompts.length>=40)} onClick={()=>{
        const id=selected||crypto.randomUUID(), prompt={id,name:name.trim(),instruction:instruction.trim()};
        state.setSettings(previous=>({...previous,notePrompts:selected?previous.notePrompts.map(item=>item.id===id?prompt:item):[...previous.notePrompts,prompt]}));
        setSelected(id);
      }}>Save prompt</button>
      {selected&&<button onClick={()=>{
        state.setSettings(previous=>({...previous,notePrompts:previous.notePrompts.filter(prompt=>prompt.id!==selected),recordingNotePreset:previous.recordingNotePreset===selected?'':previous.recordingNotePreset}));
        choose('');
      }}>Remove prompt</button>}
    </div>
  </Card>;
}
