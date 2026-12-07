import {useEffect,useState} from 'react';
import {Card,Field} from '../../components/Controls';
import type {DesktopState} from '../../hooks/useDesktop';
import {NoteModelPicker} from '../notes/NoteModelPicker';
import {careerModelSelection} from '../../../../shared/noteProviders';
import {careerGenerationConcurrencySchema,careerProfileRateLimitThreshold,defaultCareerProfileConcurrency} from '../../../../shared/career';

export function CareerModelSettings({state}:{state:DesktopState}) {
  const [model,setModel]=useState(''),[concurrency,setConcurrency]=useState(30),[profiles,setProfiles]=useState(defaultCareerProfileConcurrency),[busy,setBusy]=useState(true);
  useEffect(()=>{
    let active=true;
    void state.run(async()=>{
      try {
        const {config}=await window.desktop.careerSnapshot();
        if(active){setModel(careerModelSelection(config.model));setConcurrency(config.generationConcurrency??30);setProfiles(config.profileConcurrency??defaultCareerProfileConcurrency);}
      } finally {if(active)setBusy(false);}
    });
    return ()=>{active=false;};
  },[state.run]);
  return <Card title="Default career model" description="Profiles can override the model for salary, resume, and cover letter generation.">
    <div className="settings-model-fields">
      <NoteModelPicker value={model} onChange={setModel} disabled={busy} label="Default career"/>
      <Field label="Parallel profiles"><input type="number" min={1} step={1} value={profiles||''} disabled={busy} onChange={event=>setProfiles(Number(event.target.value))}/></Field>
      <Field label="Concurrent career tasks"><input type="number" min={1} step={1} value={concurrency||''} disabled={busy} onChange={event=>setConcurrency(Number(event.target.value))}/></Field>
    </div>
    <p className="muted">Sheet sync and workflows share the profile limit. The limit drops after {careerProfileRateLimitThreshold} HTTP 429 responses in one batch.</p>
    <div className="button-row"><button className="primary" disabled={busy||!careerGenerationConcurrencySchema.safeParse(concurrency).success||!careerGenerationConcurrencySchema.safeParse(profiles).success} onClick={()=>void state.run(async()=>{
      setBusy(true);
      try{await window.desktop.careerConfig({model,generationConcurrency:concurrency,profileConcurrency:profiles});state.setNotice('Career AI settings saved.');}
      finally{setBusy(false);}
    })}>Save career AI settings</button></div>
  </Card>;
}
