import {Minus,Plus} from 'lucide-react';
export const validSpeakerCount=(value:string)=>value===''||(/^\d+$/.test(value)&&Number(value)>=1&&Number(value)<=100);
export function SpeakerCountInput({label,value,onChange,placeholder='Auto',defaultCount=0}:{label:string;value:string;onChange:(value:string)=>void;placeholder?:string;defaultCount?:number}){
 const count=value===''?defaultCount:Number(value);
 return <div className="speaker-stepper">
   <button type="button" aria-label={'Decrease '+label} disabled={count<=1} onClick={()=>onChange(String(count-1))}><Minus size={14}/></button>
   <input type="number" aria-label={label} min={1} max={100} step={1} placeholder={placeholder} value={value} onChange={e=>onChange(e.target.value)}/>
   <button type="button" aria-label={'Increase '+label} disabled={count>=100} onClick={()=>onChange(String(count+1))}><Plus size={14}/></button>
 </div>;
}
