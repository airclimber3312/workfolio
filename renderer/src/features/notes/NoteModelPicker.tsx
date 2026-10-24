import {useEffect,useState} from 'react';
import {noteModels} from '../../../../shared/noteModels';
import {noteProvider,noteProviders,type NoteProvider} from '../../../../shared/noteProviders';
import {useModelAvailability,ModelLibraryHint} from '../models/ModelAvailability';
export function NoteModelPicker({value,onChange,disabled=false,onReady}:{value:string;onChange:(value:string)=>void;disabled?:boolean;onReady?:(ready:boolean)=>void}){
 const {available}=useModelAvailability();
 const [provider,setProvider]=useState<NoteProvider>(noteProvider(value)),[models,setModels]=useState<string[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 useEffect(()=>setProvider(noteProvider(value)),[value]);
 useEffect(()=>{let alive=true;setError('');setModels([]);if(provider==='local')return;setLoading(true);void window.desktop.noteProviderModels(provider).then(result=>{if(alive)setModels(result);}).catch(error=>{if(alive)setError(error.message);}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[provider]);
 const selected=noteProvider(value)===provider?value:'';
 useEffect(()=>{onReady?.(!!selected&&!loading);},[selected,loading,onReady]);
 return <div className="note-model-picker"><label>AI provider<select aria-label="AI notes provider" disabled={disabled} value={provider} onChange={e=>{const next=e.target.value as NoteProvider;setProvider(next);if(next==='local')onChange('ollama:phi4-mini');}}>{noteProviders.map(p=><option key={p} value={p}>{p==='local'?'Local':p==='claude'?'Claude (Anthropic)':p==='openai'?'OpenAI':p==='openrouter'?'OpenRouter':'Poe'}</option>)}</select></label><label>Text model<select aria-label="AI notes model" disabled={disabled||loading} value={selected} onChange={e=>onChange(e.target.value)}><option value="" disabled>{loading?'Loading text models...':'Select a text model'}</option>{provider==='local'?noteModels.map(model=><option disabled={!available('notes',model.id)} key={model.id} value={model.id}>{model.label}{available('notes',model.id)?'':' (not downloaded)'}</option>):[...new Set([...(selected?[selected]:[]),...models])].map(model=><option key={model} value={model}>{model.slice(provider.length+1)}</option>)}</select></label>{provider==='local'?<ModelLibraryHint/>:<small>Transcript text is sent to {provider} when generating. Configure the API key in Settings.</small>}{error&&<small role="alert" className="warning-text">{error}</small>}</div>;
}
