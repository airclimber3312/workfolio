import {useEffect,useState} from 'react';
import {X} from 'lucide-react';
import type {DesktopState} from '../hooks/useDesktop';
export function Toasts({state}:{state:DesktopState}){
 const [items,setItems]=useState<{id:number;text:string;time:number}[]>([]);
 useEffect(()=>{if(!state.notice)return;setItems(previous=>previous.some(item=>item.text===state.notice&&Date.now()-item.time<1000)?previous:[...previous,{id:state.noticeId,text:state.notice,time:Date.now()}].slice(-5));},[state.noticeId]);
 useEffect(()=>{const timer=setInterval(()=>setItems(previous=>previous.filter(item=>Date.now()-item.time<8000)),1000);return()=>clearInterval(timer);},[]);
 return <div className="toast-stack" aria-label="Notifications">{state.error&&<div className="alert error toast" role="alert"><span>{state.error}</span><button aria-label="Dismiss error" onClick={()=>state.setError('')}><X size={16}/></button></div>}{items.map(item=><div key={item.id} className="alert notice toast" role="status"><span>{item.text}</span><button aria-label="Dismiss notice" onClick={()=>setItems(previous=>previous.filter(value=>value.id!==item.id))}><X size={16}/></button></div>)}</div>;
}
