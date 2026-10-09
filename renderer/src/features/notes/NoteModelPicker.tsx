import {noteModels} from '../../../../shared/noteModels';
import {useModelAvailability,ModelLibraryHint} from '../models/ModelAvailability';
export function NoteModelPicker({value,onChange,disabled=false}:{value:string;onChange:(value:string)=>void;disabled?:boolean}){
 const {available}=useModelAvailability();
 return <div className="note-model-picker"><label>Local model<select aria-label="AI notes model" disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}>{noteModels.map(model=><option disabled={!available('notes',model.id)} key={model.id} value={model.id}>{model.label}{available('notes',model.id)?'':' (not downloaded)'}</option>)}</select></label><ModelLibraryHint/></div>;
}
