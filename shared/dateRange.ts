export function matchesDateRange(timestamp:number,from='',to=''){
 const date=new Date(timestamp);if(!Number.isFinite(date.getTime()))return false;
 const day=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
 return (!from||day>=from)&&(!to||day<=to);
}
