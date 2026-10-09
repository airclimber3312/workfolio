export function DateFilter({from,to,onChange}:{from:string;to:string;onChange:(from:string,to:string)=>void}){
 return <div className="date-filter"><label>From<input type="date" aria-label="From date" value={from} max={to||undefined} onChange={e=>onChange(e.target.value,to)}/></label><label>To<input type="date" aria-label="To date" value={to} min={from||undefined} onChange={e=>onChange(from,e.target.value)}/></label>{(from||to)&&<button onClick={()=>onChange('','')}>Clear dates</button>}</div>;
}
