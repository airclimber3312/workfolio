import {expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {bidBatchFolder,registerBidProof} from '../../electron/features/career/bidProof';
import {applicationSchema,profileSchema} from '../../shared/career';
import {careerDialog} from '../../electron/features/career/workerHost';

it('formats variable-based bid batches and rejects invalid dates and folder names',()=>{
  expect(bidBatchFolder('{month}-{date}','2026-02-03')).toBe('2-3');
  expect(bidBatchFolder('{YYYY}_{MM}_{DD}','2026-02-03')).toBe('2026_02_03');
  expect(()=>bidBatchFolder('{iso}','2026-02-30')).toThrow('valid batch date');
  expect(()=>bidBatchFolder('../{iso}','2026-02-03')).toThrow('valid folder');
  expect(()=>bidBatchFolder('{weekday}','2026-02-03')).toThrow('Unknown');
});

it('matches only Applied cached rows to date-folder proof and exports escaped review findings',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'workfolio-bid-proof-'));
  const output=path.join(root,'report.html'),folder=path.join(root,'2-3');
  const profile=profileSchema.parse({id:randomUUID(),name:'Test profile',createdAt:1,updatedAt:1,bidProofFolder:root});
  const row=applicationSchema.parse({
    id:randomUUID(),profileId:profile.id,date:'2026-02-03',title:'Software Engineer',company:'Example',
    url:'https://example.com/jobs/42',description:'Node.js required',status:'Applied',sheetTab:'Links',sheetRow:6,createdAt:1,updatedAt:1
  });
  const handlers=new Map<string,Function>();
  const repo={profile:()=>profile,applications:()=>[row,{...row,id:randomUUID()},{...row,id:randomUUID(),status:'Queued'}]};
  const dialog=vi.spyOn(careerDialog,'showSaveDialog').mockResolvedValue({canceled:false,filePath:output});
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({message:{content:JSON.stringify({fields:[{index:0,status:'Matches',finding:'Supported <tag>'}]})}})));
  vi.stubGlobal('fetch',fetcher);
  try{
    await mkdir(folder);
    await writeFile(path.join(folder,'proof.html'),'<link rel="canonical" href="https://example.com/jobs/42"><label for="skill">Which language?</label><input id="skill" value="Node.js">');
    registerBidProof((channel,fn)=>handlers.set(channel,fn),repo as any,()=>null as any,()=> '');
    const result=await handlers.get('career:bid-proof:inventory')!(profile.id,row.date);
    expect(result).toMatchObject({folder,entries:[{id:row.id,proof:[path.join('2-3','proof.html')]}],duplicates:1,excluded:1});
    expect(await handlers.get('career:bid-proof:report')!(profile.id,row.date,'ollama:phi4-mini','Node.js experience')).toBe(output);
    const report=await readFile(output,'utf8');
    expect(report).toContain('Green: 1');
    expect(report).toContain('Which language?');
    expect(report).toContain('Supported &lt;tag&gt;');
    expect(fetcher).toHaveBeenCalledOnce();
  }finally{dialog.mockRestore();vi.unstubAllGlobals();await rm(root,{recursive:true,force:true});}
});
