import {useCallback,useEffect,useRef,useState} from 'react';
import {X,CheckCircle2,Info,AlertCircle} from 'lucide-react';
import type {DesktopState} from '../hooks/useDesktop';
type Kind='success'|'info'|'error';
function ToastCard({text,kind,persistent=false,onRemove}:{text:string;kind:Kind;persistent?:boolean;onRemove:()=>void}){
 const [leaving,setLeaving]=useState(false),[paused,setPaused]=useState(false);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),exitTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),remaining=useRef(8000),started=useRef(0),pausedRef=useRef(false);
 const dismiss=()=>{if(exitTimer.current)return;clearTimeout(timer.current);setLeaving(true);exitTimer.current=setTimeout(onRemove,240);};
 const schedule=()=>{if(persistent||pausedRef.current||exitTimer.current)return;started.current=Date.now();timer.current=setTimeout(dismiss,remaining.current);};
 const pause=()=>{if(persistent||pausedRef.current)return;pausedRef.current=true;clearTimeout(timer.current);if(started.current)remaining.current=Math.max(0,remaining.current-(Date.now()-started.current));setPaused(true);};
 const resume=()=>{if(!pausedRef.current)return;pausedRef.current=false;setPaused(false);schedule();};
 useEffect(()=>{schedule();return()=>{clearTimeout(timer.current);clearTimeout(exitTimer.current);};},[]);
 const Icon=kind==='error'?AlertCircle:kind==='info'?Info:CheckCircle2;
 return <div className={`toast-card toast-${kind} ${leaving?'is-leaving':''} ${paused?'is-paused':''}`} role={kind==='error'?'alert':'status'} onMouseEnter={pause} onMouseLeave={resume} onFocus={pause} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))resume();}}><span className="toast-symbol"><Icon size={18}/></span><div className="toast-message"><strong>{kind==='error'?'Something needs attention':kind==='info'?'Update':'Done'}</strong><p>{text}</p></div><button className="toast-dismiss" aria-label={kind==='error'?'Dismiss error':'Dismiss notice'} onClick={dismiss}><X size={14}/></button>{!persistent&&<span className="toast-lifetime" aria-hidden="true"/>}</div>;
}
export function Toasts({state}:{state:DesktopState}){
 const [items,setItems]=useState<{id:number;text:string;kind:Kind;time:number}[]>([]);
 const remove=useCallback((id:number)=>setItems(previous=>previous.filter(item=>item.id!==id)),[]);
 useEffect(()=>{if(!state.notice)return;setItems(previous=>previous.some(item=>item.text===state.notice&&Date.now()-item.time<1000)?previous:[...previous,{id:state.noticeId,text:state.notice,kind:state.noticeKind||'success',time:Date.now()}].slice(-5));},[state.noticeId]);
 return <div className="toast-stack" aria-label="Notifications">{state.error&&<ToastCard key={'error:'+state.error} text={state.error} kind="error" persistent onRemove={()=>state.setError('')}/>} {items.map(item=><ToastCard key={item.id} text={item.text} kind={item.kind} persistent={item.kind==='error'} onRemove={()=>remove(item.id)}/>)}</div>;
}
