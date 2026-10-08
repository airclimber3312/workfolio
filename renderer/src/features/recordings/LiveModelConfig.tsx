import {useModelAvailability,ModelLibraryHint} from '../models/ModelAvailability';
import type {Dispatch,SetStateAction} from 'react';
import type {Settings} from '../../../../shared/schema';
import {liveModels,liveModelInfo} from '../../../../shared/liveModels';
import {Field} from '../../components/Controls';

export function LiveModelConfig({settings:s,onChange}:{settings:Settings;onChange:Dispatch<SetStateAction<Settings>>}) {
  const {available}=useModelAvailability();
  const info=liveModelInfo(s.liveModel);
  return <><Field label="Live caption model" hint={info.hint}><select aria-label="Live caption model" value={s.liveModel} onChange={e=>{const id=e.target.value as Settings['liveModel'];onChange(previous=>({...previous,liveModel:id,liveDevice:liveModelInfo(id).cpuOnly?'cpu':previous.liveDevice}));}}>{liveModels.map(model=><option disabled={!available('live',model.id)} key={model.id} value={model.id}>{model.label}{available('live',model.id)?'':' (not downloaded)'}</option>)}</select><ModelLibraryHint/></Field><Field label="Live caption compute"><select aria-label="Live caption compute" value={s.liveDevice} onChange={e=>onChange(previous=>({...previous,liveDevice:e.target.value as Settings['liveDevice']}))}><option value="auto">Auto</option><option value="cpu">CPU</option><option value="cuda" disabled={info.cpuOnly}>NVIDIA GPU / CUDA{info.cpuOnly?' (unavailable for Moonshine)':''}</option></select></Field></>;
}
