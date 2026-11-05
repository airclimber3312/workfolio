import { SearchInput } from "../../components/SearchInput";
import { matchesSearch } from "../../../../shared/search";
import {useState} from 'react';
import {Database,RefreshCw,Download,Search,Trash2} from 'lucide-react';
import type {DesktopState} from '../../hooks/useDesktop';
import {Card} from '../../components/Controls';
import {noteModels} from '../../../../shared/noteModels';
import {liveModels} from '../../../../shared/liveModels';
const categories={transcription:'File transcription',live:'Live captions',notes:'AI notes',diarization:'Speaker detection',support:'Transcription support'};
export function Models({state}:{state:DesktopState}){
 const [query,setQuery]=useState(''),[category,setCategory]=useState('all'),[status,setStatus]=useState('all'),[loading,setLoading]=useState(false),[removing,setRemoving]=useState('');
 const pending=state.modelDownloads;
 const refresh=async()=>{setLoading(true);try{await state.run(state.refreshModelLibrary);}finally{setLoading(false);}};
 const label=(model:DesktopState['modelLibrary'][number])=>model.category==='support'?(model.name==='silero'?'Voice detection support (Silero)':'Word alignment support ('+model.name.slice(10)+')'):model.category==='notes'?noteModels.find(m=>m.id===model.name)?.label||model.name:model.category==='live'?liveModels.find(m=>m.id===model.name)?.label||model.name:model.name;
 const shown=state.modelLibrary.filter(m=>(category==='all'||m.category===category)&&(status==='all'||m.installed===(status==='installed'))&&matchesSearch(query,[label(m),m.name,categories[m.category],m.detail]));
 const download=async(id:string)=>{await state.run(async()=>{await state.downloadLibraryModel(id);state.setNotice('Model downloaded and ready to select.');});};
 return <Card title="Model library" description="Download models here, then select them anywhere in Workfolio. All inference runs locally." actions={<button disabled={loading||!state.loaded} onClick={()=>void refresh()}><RefreshCw size={16}/>{loading?'Checking...':'Refresh'}</button>}>
 <div className="history-toolbar"><label className="search-box"><Search size={16}/><SearchInput aria-label="Search models" placeholder="Search models, providers or features..." value={query} onChange={e=>setQuery(e.target.value)}/></label><select aria-label="Model category" value={category} onChange={e=>setCategory(e.target.value)}><option value="all">All features</option>{Object.entries(categories).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select><select aria-label="Model download status" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All models</option><option value="installed">Downloaded</option><option value="missing">Not downloaded</option></select></div>
 <small role="status">{state.modelsReady?`${shown.length} models shown; ${state.modelLibrary.filter(m=>m.installed).length} downloaded`:'Checking local model files...'}</small>
 <div className="models-grid model-library-grid">{shown.map(model=><article className="model-card" key={model.id}><Database size={20} className="accent"/><div className="model-title"><small>{categories[model.category]}</small><h3>{label(model)}</h3><span className={`badge ${model.installed?'state-completed':''}`}>{pending.includes(model.id)?'Downloading / preparing...':model.installed?'Downloaded':'Not downloaded'}</span></div>{model.category==='live'&&<p>{liveModels.find(m=>m.id===model.name)?.hint}</p>}<p>{model.detail}</p>{model.manual&&!model.installed?<p className="warning-text">67 GB model: install manually after checking available disk and memory. <code>ollama pull llama4:scout</code>, then Refresh.</p>:<button disabled={model.installed||pending.includes(model.id)||!!removing} onClick={()=>void download(model.id)}><Download size={14}/>{model.installed?'Downloaded':pending.includes(model.id)?'Downloading...':'Download model'}</button>}{model.installed&&model.category!=='support'&&<button disabled={pending.length>0||!!removing} onClick={()=>void state.run(async()=>{setRemoving(model.id);try{if(await state.removeLibraryModel(model.id))state.setNotice('Model deleted. Download it again from Models when needed.');}finally{setRemoving('');}})}><Trash2 size={14}/>{removing===model.id?'Deleting...':'Delete model'}</button>}</article>)}</div>
 {state.modelsReady&&!shown.length&&<div className="empty-state"><h3>No matching models</h3><p>Try another search or filter.</p></div>}
 </Card>;
}
