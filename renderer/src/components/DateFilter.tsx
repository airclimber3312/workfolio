import {CalendarDays,X} from 'lucide-react';
export function DateFilter({value,onChange,label}:{value:string;onChange:(date:string)=>void;label:string}){
 const parts=value.split('-').map(Number),date=value?new Date(parts[0],parts[1]-1,parts[2]).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'';
 return <span className="date-filter"><span className="date-picker-icon" title={`Filter ${label} by exact date`}><CalendarDays size={16}/><input type="date" aria-label={`Filter ${label} by date`} value={value} onChange={event=>onChange(event.target.value)}/></span>{value&&<><span className="date-filter-label">{date}</span><button className="date-filter-clear" title="Clear date filter" aria-label={`Clear ${label} date filter`} onClick={()=>onChange('')}><X size={13}/></button></>}</span>;
}
