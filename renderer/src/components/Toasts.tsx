import {useEffect} from 'react';
import {X} from 'lucide-react';
import type {DesktopState} from '../hooks/useDesktop';
export function Toasts({state}:{state:DesktopState}){
 useEffect(()=>{if(!state.notice)return;const timer=setTimeout(()=>state.setNotice(''),8000);return()=>clearTimeout(timer);},[state.notice,state.setNotice]);
 return <div className="toast-stack" aria-label="Notifications">{state.error&&<div className="alert error toast" role="alert"><span>{state.error}</span><button aria-label="Dismiss error" onClick={()=>state.setError('')}><X size={16}/></button></div>}{state.notice&&<div className="alert notice toast" role="status"><span>{state.notice}</span><button aria-label="Dismiss notice" onClick={()=>state.setNotice('')}><X size={16}/></button></div>}</div>;
}
