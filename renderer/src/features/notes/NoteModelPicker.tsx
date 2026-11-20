import {useEffect,useState} from 'react';
import {noteModels} from '../../../../shared/noteModels';
import {noteProvider,noteProviders,type NoteProvider} from '../../../../shared/noteProviders';
import {useModelAvailability,ModelLibraryHint} from '../models/ModelAvailability';

const providerNames:Record<NoteProvider,string>={local:'Local',poe:'Poe',openai:'OpenAI',openrouter:'OpenRouter',claude:'Claude (Anthropic)'};

export function NoteModelPicker({value,onChange,disabled=false,onReady,label='AI notes'}:{value:string;onChange:(value:string)=>void;disabled?:boolean;onReady?:(ready:boolean)=>void;label?:string}){
  const {available,providerStatus}=useModelAvailability();
  const [provider,setProvider]=useState<NoteProvider>(noteProvider(value));
  const [catalog,setCatalog]=useState<{provider:NoteProvider;models:string[];error?:string}>();
  const configured=(name:NoteProvider)=>name==='local'||!!providerStatus?.some(item=>item.provider===name&&item.configured);
  const enabled=configured(provider);
  const selected=noteProvider(value)===provider?value:'';
  const loaded=catalog?.provider===provider?catalog:undefined;

  useEffect(()=>setProvider(noteProvider(value)),[value]);
  useEffect(()=>{
    setCatalog(undefined);
    if(provider==='local'||!enabled)return;
    let active=true;
    void window.desktop.noteProviderModels(provider).then(models=>{
      if(active)setCatalog({provider,models});
    }).catch((error:Error)=>{
      if(active)setCatalog({provider,models:[],error:error.message.replace(/^Error invoking remote method '[^']+': Error: /,'')});
    });
    return ()=>{active=false;};
  },[provider,enabled,providerStatus]);
  useEffect(()=>{
    onReady?.(!!selected&&enabled&&(provider==='local'?available('notes',selected):!!loaded));
  },[selected,enabled,loaded,onReady,provider,available]);

  const loading=enabled&&provider!=='local'&&!loaded;
  return <div className="note-model-picker">
    <label>AI provider<select aria-label={label+' provider'} disabled={disabled} value={provider} onChange={event=>{
      const next=event.target.value as NoteProvider;
      setProvider(next);
      if(next==='local')onChange('ollama:phi4-mini');
    }}>
      {noteProviders.map(name=><option key={name} value={name} disabled={!configured(name)}>
        {providerNames[name]}{providerStatus&&!configured(name)?' (API key required)':''}
      </option>)}
    </select></label>
    <label>Text model<select aria-label={label+' model'} disabled={disabled||!enabled||loading} value={selected} onChange={event=>onChange(event.target.value)}>
      <option value="" disabled>{loading?'Loading text models...':'Select a text model'}</option>
      {provider==='local'?noteModels.map(model=><option disabled={!available('notes',model.id)} key={model.id} value={model.id}>
        {model.label}{available('notes',model.id)?'':' (not downloaded)'}
      </option>):[...new Set([...(selected?[selected]:[]),...(loaded?.models??[])])].map(model=><option key={model} value={model}>{model.slice(provider.length+1)}</option>)}
    </select></label>
    {provider==='local'?<ModelLibraryHint/>:enabled?<small>Generation sends the selected inputs to {providerNames[provider]}.</small>:
      <small>{providerStatus?`Save an API key for ${providerNames[provider]} in Settings under AI, or choose another provider.`:'Checking configured providers...'}</small>}
    {enabled&&loaded?.error&&<small role="alert" className="warning-text">{loaded.error}</small>}
  </div>;
}
