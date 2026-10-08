import type {Job} from '../../../../shared/schema';

export type HistoryFilter = 'all'|'active'|'Completed'|'Failed'|'Cancelled';
export type HistorySort = 'recent'|'oldest'|'name';
export const isProcessing = (job:Job) => ['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(job.state);

export function jobHistory(jobs:Job[], options:{query:string;filter:HistoryFilter;sort:HistorySort;page:number;size:number}) {
  const terms=options.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matching=jobs.filter(job=>{
    if(options.filter==='active' ? !(isProcessing(job)||job.state==='Queued') : options.filter!=='all'&&job.state!==options.filter)return false;
    const text=[job.media.name,job.media.path,job.state,job.settings.model,job.message].join(' ').toLocaleLowerCase();
    return terms.every(term=>text.includes(term));
  });
  matching.sort((a,b)=> (options.sort==='name'?a.media.name.localeCompare(b.media.name,undefined,{numeric:true,sensitivity:'base'}):options.sort==='oldest'?a.createdAt-b.createdAt:b.createdAt-a.createdAt)||a.id.localeCompare(b.id));
  const size=Math.max(1,Math.floor(options.size)),pages=Math.max(1,Math.ceil(matching.length/size));
  const page=Math.max(1,Math.min(pages,options.page));
  return {items:matching.slice((page-1)*size,page*size),total:matching.length,page,pages};
}
