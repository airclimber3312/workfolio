import {it,expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {gzipSync,gunzipSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {defaults} from '../../shared/schema';
import {createBackup,inspectBackup,restoreBackup} from '../../electron/features/backup/archive';

it('round-trips SQLite content/tags and note attachments, preserves media paths without archiving video, and rejects corrupt backups',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-backup-')),db=new WorkspaceDatabase(root);
 try{
  db.setSettings({...defaults,recordingDirectory:root,outputDirectory:root});
  const noteId=randomUUID(),assetId=randomUUID(),jobId=randomUUID(),recordingId=randomUUID(),key='a'.repeat(64),video=path.join(root,'meeting.webm');
  fs.writeFileSync(video,Buffer.alloc(1000000,7));fs.mkdirSync(path.join(root,'note-assets'));fs.writeFileSync(path.join(root,'note-assets',assetId+'.png'),Buffer.from([1,2,3,4]));
  const asset={id:assetId,noteId,name:'Diagram.png',kind:'image',url:'noteasset://'+assetId,file:assetId+'.png',mime:'image/png'};
  db.replace('assets',[asset]);db.replace('notes',[{id:noteId,title:'Meeting',body:'Decisions',markdown:'![Diagram](noteasset://'+assetId+')',assets:[asset],updatedAt:100,tags:['work'],recordingId,transcriptJobId:jobId}]);
  db.replace('recordings',[{id:recordingId,name:'Meeting',path:video,createdAt:100,endedAt:200,status:'completed',options:{name:'Meeting',screen:true,microphone:true,systemAudio:false,transcribe:true,notes:false},segments:[{start:0,end:1,text:'Saved live captions'}],notes:'',tags:['recording']}]);
  db.replace('jobs',[{id:jobId,media:{path:video,name:'meeting.webm',size:1000000,duration:1,mediaType:'video'},settings:defaults,createdAt:100,state:'Completed',cacheKey:key,tags:['transcript'],outputs:[],progress:1,stage:'Done',message:'Done'}]);
  db.putTranscript(key,{file:video,duration:1,language:'en',model:'tiny',speakers:{},segments:[{start:0,end:1,text:'Saved transcript'}],settings:defaults});
  const archive=path.join(root,'backup.wfb.gz');await createBackup(db,archive);
  expect(fs.statSync(archive).size).toBeLessThan(10000);
  const checked=await inspectBackup(archive,root);
  expect(checked.manifest.version).toBe(3);
  expect(checked.manifest.transcripts).toEqual([]);
  expect(checked.manifest.records.find(record=>record.kind==='transcripts')?.count).toBe(1);
  expect(checked.manifest.files).toHaveLength(1);expect(checked.manifest.files[0].assetId).toBe(assetId);
  fs.unlinkSync(video);db.replace('notes',[]);db.replace('recordings',[]);db.replace('jobs',[]);db.clearTranscripts();
  restoreBackup(db,checked);checked.dispose();
  const note=db.list<any>('notes')[0],restoredAsset=db.list<any>('assets')[0];
  expect(note.tags).toEqual(['work']);expect(note.recordingId).toBe(recordingId);expect(note.transcriptJobId).toBe(jobId);expect(restoredAsset.id).not.toBe(assetId);
  expect(note.markdown).toContain(restoredAsset.url);expect([...fs.readFileSync(path.join(root,'note-assets',restoredAsset.file))]).toEqual([1,2,3,4]);
  expect(db.list<any>('recordings')[0].path).toBe(video);expect(db.list<any>('jobs')[0].media.path).toBe(video);expect(fs.existsSync(video)).toBe(false);expect((db.transcript(key) as any).segments[0].text).toBe('Saved transcript');
  // Valid gzip with changed attachment data must still fail SHA verification.
  const payload=gunzipSync(fs.readFileSync(archive));payload[payload.length-1]^=1;const corrupt=path.join(root,'corrupt.gz');fs.writeFileSync(corrupt,gzipSync(payload));
  await expect(inspectBackup(corrupt,root)).rejects.toThrow('checksum');expect(db.list<any>('notes')[0].title).toBe('Meeting');expect(fs.readdirSync(root).filter(name=>name.startsWith('restore-'))).toEqual([]);
  const clean=gunzipSync(fs.readFileSync(archive)),length=clean.readUInt32BE(),manifest=JSON.parse(clean.subarray(4,4+length).toString('utf8'));manifest.assets[0].file=assetId+'.exe';manifest.assets[0].mime='application/octet-stream';const json=Buffer.from(JSON.stringify(manifest)),header=Buffer.alloc(4);header.writeUInt32BE(json.length);const unsafe=path.join(root,'unsafe.gz');fs.writeFileSync(unsafe,gzipSync(Buffer.concat([header,json,clean.subarray(4+length)])));await expect(inspectBackup(unsafe,root)).rejects.toThrow('Unsupported or invalid');
  const damaged=Buffer.from(clean);damaged[4+length]^=1;fs.writeFileSync(unsafe,gzipSync(damaged));
  await expect(inspectBackup(unsafe,root)).rejects.toThrow('checksum failed: transcripts');
  const truncated=path.join(root,'truncated.gz');fs.writeFileSync(truncated,fs.readFileSync(archive).subarray(0,20));await expect(inspectBackup(truncated,root)).rejects.toThrow();
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});

it('restores inline transcripts from a version 2 backup', async () => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-backup-v2-')),db=new WorkspaceDatabase(root);
 try{
  db.setSettings(defaults);
  const key='b'.repeat(64),file=path.join(root,'legacy.wfb.gz');
  const manifest=Buffer.from(JSON.stringify({
   format:'workfolio-backup',version:2,scope:'all',createdAt:100,settings:defaults,
   jobs:[],recordings:[],notes:[],assets:[],files:[],missing:[],
   transcripts:[{key,data:{file:path.join(root,'clip.wav'),duration:1,language:'en',model:'tiny',settings:defaults,speakers:{},segments:[{start:0,end:1,text:'Older transcript'}]}}],
  }));
  const header=Buffer.alloc(4);header.writeUInt32BE(manifest.length);
  fs.writeFileSync(file,gzipSync(Buffer.concat([header,manifest])));
  const checked=await inspectBackup(file,root);
  try{restoreBackup(db,checked);expect((db.transcript(key) as any).segments[0].text).toBe('Older transcript');}
  finally{checked.dispose();}
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});

it('rolls back failed restore transactions and removes newly installed attachments',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-backup-rollback-')),db=new WorkspaceDatabase(root);
 try{
  db.setSettings(defaults);const id=randomUUID();db.replace('notes',[{id,title:'Keep me',body:'Original',updatedAt:1}]);
  const file=path.join(root,'backup.wfb.gz');await createBackup(db,file);const checked=await inspectBackup(file,root);
  checked.manifest.notes.push({...checked.manifest.notes[0]});expect(()=>restoreBackup(db,checked)).toThrow('duplicate');
  expect(db.list<any>('notes')).toHaveLength(1);expect(db.list<any>('notes')[0].title).toBe('Keep me');checked.dispose();
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});

it('includes profile documents and calendar in a career archive and restores optional media as new copies',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-backup-scopes-')),db=new WorkspaceDatabase(root);
 const profileId=randomUUID(),docId=randomUUID(),noteId=randomUUID(),recordingId=randomUUID();
 const document=path.join(root,'career','profile-documents',profileId,docId+'.html');
 const profile={id:profileId,name:'Example',createdAt:1,updatedAt:1,profileDocuments:[{id:docId,name:'Resume',kind:'html',importedAt:1}]};
 const video=path.join(root,'interview.webm'),careerArchive=path.join(root,'career.wfb.gz'),fullArchive=path.join(root,'full.wfb.gz');
 try{
  db.setSettings(defaults);
  db.connection.prepare('INSERT INTO career_profiles(id,data,private_data) VALUES(?,?,?)').run(profileId,JSON.stringify(profile),'');
  db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?)").run(JSON.stringify({preferences:{timezones:['America/Los_Angeles']}}));
  db.replace('notes',[{id:noteId,title:'Still here',body:'Unchanged',updatedAt:1}]);
  db.replace('recordings',[{id:recordingId,name:'Interview',path:video,createdAt:1,status:'completed',options:{name:'Interview',screen:true,microphone:false,systemAudio:false,transcribe:false,notes:false},segments:[],notes:''}]);
  fs.mkdirSync(path.dirname(document),{recursive:true});
  fs.writeFileSync(document,'<html>Resume</html>');
  fs.writeFileSync(video,'media bytes');
  await createBackup(db,careerArchive,undefined,{scope:'career'});
  await createBackup(db,fullArchive,undefined,{includeMedia:true});
  fs.writeFileSync(document,'different resume');
  db.connection.exec("DELETE FROM career_settings WHERE key='call-calendar'");
  const career=await inspectBackup(careerArchive,root);
  try{
   restoreBackup(db,career);
   expect(db.list<any>('notes')[0].id).toBe(noteId);
   expect(fs.readFileSync(document,'utf8')).toBe('<html>Resume</html>');
   expect(String(db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get()?.data)).toContain('America/Los_Angeles');
  }finally{career.dispose();}
  const full=await inspectBackup(fullArchive,root);
  try{
   restoreBackup(db,full);
   const media=db.list<any>('recordings')[0].path;
   expect(media).not.toBe(video);
   expect(fs.readFileSync(media,'utf8')).toBe('media bytes');
   expect(fs.readFileSync(video,'utf8')).toBe('media bytes');
  }finally{full.dispose();}
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
