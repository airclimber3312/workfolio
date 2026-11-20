import fs from 'node:fs';
import path from 'node:path';
import type {WorkspaceDatabase} from './database';

const marker='.workfolio-relocated-from';
const dataFiles=['workspace.sqlite','settings.json','notes.json','recordings.json','jobs.json','token.enc'];
const hasData=(folder:string)=>dataFiles.some(file=>fs.existsSync(path.join(folder,file)));

export function defaultWorkspacePaths(appData:string) {
  const current=path.join(appData,'Workfolio'),legacy=path.join(appData,'meeting-transcriber');
  return {current,legacy,root:!hasData(current)&&hasData(legacy)?legacy:current};
}

export function moveLegacyWorkspace(legacy:string,current:string) {
  try {
    if(fs.lstatSync(legacy).isSymbolicLink())return false;
    if(fs.existsSync(current)){
      if(fs.lstatSync(current).isSymbolicLink()||fs.readdirSync(current).length)return false;
      fs.rmdirSync(current);
    }
    fs.writeFileSync(path.join(legacy,marker),legacy,'utf8');
    fs.renameSync(legacy,current);
    return true;
  } catch {
    // A running process, permissions, or a conflicting directory can prevent the move.
    return false;
  }
}

export function rebaseMovedWorkspace(db:WorkspaceDatabase,legacy:string) {
  const migration=path.join(db.root,marker);
  if(!fs.existsSync(migration)||path.relative(legacy,fs.readFileSync(migration,'utf8'))!=='')return;
  const rebase=(file:unknown)=>{
    if(typeof file!=='string'||!path.isAbsolute(file))return file;
    const relative=path.relative(legacy,file);
    return relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)?file:path.join(db.root,relative);
  };
  const fields=(record:Record<string,unknown>,keys:string[])=>{
    for(const key of keys)if(typeof record[key]==='string')record[key]=rebase(record[key]);
  };
  const settings=(value:unknown)=>{
    if(value&&typeof value==='object')fields(value as Record<string,unknown>,['outputDirectory','recordingDirectory','pythonPath','ffmpegPath','canaryPythonPath']);
  };
  db.transaction(()=>{
    const appSettings=db.settings();
    if(appSettings){settings(appSettings);db.setSettings(appSettings);}
    const jobs=db.list<any>('jobs');
    for(const job of jobs){
      if(job.media)fields(job.media,['path']);
      for(const audio of job.audioFiles??[])fields(audio,['path']);
      if(Array.isArray(job.outputs))job.outputs=job.outputs.map(rebase);
      settings(job.settings);
    }
    db.replace('jobs',jobs);
    const recordings=db.list<any>('recordings');
    for(const recording of recordings)fields(recording,['path','managedPath']);
    db.replace('recordings',recordings);
    const updateRows=(table:string,id:string,update:(record:Record<string,unknown>)=>void)=>{
      const save=db.connection.prepare(`UPDATE ${table} SET data=? WHERE ${id}=?`);
      const read=db.connection.prepare(`SELECT data FROM ${table} WHERE ${id}=?`);
      for(const row of db.connection.prepare(`SELECT ${id} AS id FROM ${table}`).all()){
        const original=String(read.get(row.id)?.data),record=JSON.parse(original);
        update(record);
        const data=JSON.stringify(record);
        if(data!==original)save.run(data,row.id);
      }
    };
    updateRows('transcripts','cache_key',record=>{fields(record,['file']);settings(record.settings);});
    updateRows('career_profiles','id',record=>fields(record,['outputFolder','bidProofFolder']));
    updateRows('career_documents','id',record=>fields(record,['resumePath','coverPath']));
  });
  fs.rmSync(migration,{force:true});
}
