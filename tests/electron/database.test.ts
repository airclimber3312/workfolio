import {defaultWorkspacePaths,moveLegacyWorkspace,rebaseMovedWorkspace} from '../../electron/infrastructure/userData';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe,it,expect} from 'vitest';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';

describe('SQLite workspace migration and persistence',()=>{
 it('upgrades version 1 notes to indexed tags while preserving content and attachments',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-note-tags-'));let db=new WorkspaceDatabase(root);
  try{
   db.replace('notes',[{id:'tagged',body:'Original',assets:[{id:'image'}]}]);
   db.connection.exec('DROP TABLE notes_tags; PRAGMA user_version=1;');
   db.connection.prepare('UPDATE notes SET data=? WHERE id=?').run(JSON.stringify({id:'tagged',body:'Original',assets:[{id:'image'}],tags:['work']}),'tagged');
   db.close();db=new WorkspaceDatabase(root);
   expect(db.connection.prepare('PRAGMA user_version').get()?.user_version).toBe(3);
   expect(db.list('notes')).toEqual([{id:'tagged',body:'Original',assets:[{id:'image'}],tags:['work']}]);
   expect(db.connection.prepare('SELECT tag FROM notes_tags').get()?.tag).toBe('work');
   db.replace('notes',[]);expect(db.connection.prepare('SELECT count(*) AS n FROM notes_tags').get()?.n).toBe(0);
  }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
 });
 it('migrates notes, attachments, histories, tags and final transcripts once without modifying originals',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-db-'));
  let db:WorkspaceDatabase|undefined;
  try{
   const jobs=[{id:'job',tags:['work'],media:{name:'video.webm'}}];const notes=[{id:'note',body:'회의 notes',assets:[{id:'image'}]}];
   fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify(notes));fs.writeFileSync(path.join(root,'recordings.json'),JSON.stringify([{id:'recording',tags:['team'],segments:[{text:'Live speech'}]}]));fs.mkdirSync(path.join(root,'note-assets'));fs.writeFileSync(path.join(root,'note-assets/assets.json'),JSON.stringify([{id:'image',file:'image.png'}]));
   fs.mkdirSync(path.join(root,'cache','a'.repeat(64)),{recursive:true});fs.writeFileSync(path.join(root,'cache','a'.repeat(64),'final.json'),JSON.stringify({segments:[{text:'Final speech'}]}));
   db=new WorkspaceDatabase(root);expect(db.list('jobs')).toEqual(jobs);expect(db.list('notes')).toEqual(notes);expect(db.list('assets')).toEqual([{id:'image',file:'image.png'}]);expect(db.transcript('a'.repeat(64))).toEqual({segments:[{text:'Final speech'}]});expect(db.connection.prepare('SELECT tag FROM recordings_tags').get()?.tag).toBe('team');
   db.replace('jobs',[]);db.replace('notes',[{id:'new',body:'Edited'}]);db.close();db=new WorkspaceDatabase(root);expect(db.list('jobs')).toEqual([]);expect(db.list('notes')).toEqual([{id:'new',body:'Edited'}]);expect(JSON.parse(fs.readFileSync(path.join(root,'jobs.json'),'utf8'))).toEqual(jobs);
  }finally{db?.close();fs.rmSync(root,{recursive:true,force:true});}
 });
 it('rolls back related changes and removes tag associations with history rows',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-db-'));const db=new WorkspaceDatabase(root);
  try{
   db.replace('jobs',[{id:'job',tags:['work']}]);expect(()=>db.transaction(()=>{db.replace('jobs',[]);db.replace('notes',[{id:'one'},{id:'one'}]);})).toThrow();expect(db.list('jobs')).toEqual([{id:'job',tags:['work']}]);
   db.replace('jobs',[]);expect(db.connection.prepare('SELECT count(*) AS n FROM jobs_tags').get()?.n).toBe(0);
  }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
 });
 it('fails migration atomically when a legacy file is corrupt and can retry after repair',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-db-'));
  try{fs.writeFileSync(path.join(root,'notes.json'),'bad JSON');expect(()=>new WorkspaceDatabase(root)).toThrow('Original JSON files were retained');fs.writeFileSync(path.join(root,'notes.json'),'[{"id":"note","body":"Recovered"}]');const db=new WorkspaceDatabase(root);expect(db.list('notes')).toEqual([{id:'note',body:'Recovered'}]);db.close();}finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});


it('moves the legacy workspace and rebases local media while preserving external paths',()=>{
 const appData=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-user-data-'));
 const {legacy,current}=defaultWorkspacePaths(appData);
 const media=path.join(legacy,'recording.webm'),external=path.join(appData,'unrelated','external.wav'),key='d'.repeat(64);
 try{
  const old=new WorkspaceDatabase(legacy);
  fs.writeFileSync(media,'saved media');
  old.setSettings({outputDirectory:path.join(legacy,'Exports'),recordingDirectory:path.dirname(external)});
  old.replace('jobs',[{id:'job',media:{path:media},outputs:[path.join(legacy,'Exports','result.txt')],settings:{outputDirectory:external}}]);
  old.putTranscript(key,{file:media,speakers:{},segments:[]});
  old.close();
  expect(defaultWorkspacePaths(appData).root).toBe(legacy);
  expect(moveLegacyWorkspace(legacy,current)).toBe(true);
  const upgraded=new WorkspaceDatabase(current);
  try{
   rebaseMovedWorkspace(upgraded,legacy);
   rebaseMovedWorkspace(upgraded,legacy);
   expect(defaultWorkspacePaths(appData).root).toBe(current);
   expect(fs.readFileSync(path.join(current,'recording.webm'),'utf8')).toBe('saved media');
   expect(upgraded.settings()).toMatchObject({outputDirectory:path.join(current,'Exports'),recordingDirectory:path.dirname(external)});
   expect(upgraded.list('jobs')[0]).toMatchObject({media:{path:path.join(current,'recording.webm')},outputs:[path.join(current,'Exports','result.txt')],settings:{outputDirectory:external}});
   expect(upgraded.transcript(key)).toMatchObject({file:path.join(current,'recording.webm')});
  }finally{upgraded.close();}
 }finally{fs.rmSync(appData,{recursive:true,force:true});}
});
