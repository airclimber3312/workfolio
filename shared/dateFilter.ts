export function matchesDate(timestamp:number,selected=''){
 if(!selected)return true;
 const date=new Date(timestamp);if(!Number.isFinite(date.getTime()))return false;
 const day=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
 return day===selected;
}
