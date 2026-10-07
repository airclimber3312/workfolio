import {useCallback,useEffect,useState} from 'react';
import type {EntityName,Row} from '../../../shared/domain';
export function useRows(entity:EntityName,filters:Record<string,string|number|boolean|undefined>={}){
 const [rows,setRows]=useState<Row[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const key=JSON.stringify(filters);
 const refresh=useCallback(async()=>{try{const result=await window.desktop.workspace.list({entity,limit:500,...JSON.parse(key)});setRows(result);setError('');}catch(e){setError((e as Error).message);}finally{setLoading(false);}},[entity,key]);
 useEffect(()=>{setLoading(true);void refresh();return window.desktop.workspace.onUpdate(changed=>{if(!changed||changed===entity)void refresh();});},[refresh]);
 return{rows,error,setError,loading,refresh};
}
