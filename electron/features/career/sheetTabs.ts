export const workbookTabs=['Overview','Blacklist','Logs','Info'] as const;
export function resolveWorkbookTabs(metadata:any):Record<string,string>{
 const titles:string[]=(metadata.sheets||[]).map((s:any)=>s.properties.title),result:Record<string,string>={};
 for(const tab of workbookTabs){
   const exact=titles.find(title=>title.toLowerCase()===tab.toLowerCase());
   const matches=titles.filter(title=>new RegExp('\\s[-–—]\\s'+tab+'$','i').test(title));
   if(exact)result[tab]=exact;
   else if(matches.length===1)result[tab]=matches[0];
   else if(matches.length>1)throw new Error('Multiple '+tab+' tabs found. Keep one matching tab per profile workbook.');
 }
 return result;
}
export const quotedTab=(title:string)=>"'"+title.replace(/'/g,"''")+"'";
