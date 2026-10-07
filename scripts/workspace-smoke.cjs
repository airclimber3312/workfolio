const {Repository}=require('../dist-electron/electron/workspace/repository');
const {randomUUID}=require('node:crypto');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{const root=path.resolve('test-results','db-'+Date.now());fs.mkdirSync(root,{recursive:true});const repo=new Repository(root);
 try{
  const profiles=await repo.list('profiles');assert.equal(profiles[0].name,'General');
  const account=await repo.save('accounts',{id:randomUUID(),provider:'google',email:'fixture@example.com',syncEnabled:true,syncInterval:5,metadata:{color:'green'}});
  const email=await repo.save('emails',{accountId:account.id,subject:'Searchable fixture',bodyText:'Quarterly interview details',isRead:false,from:[{address:'recruiter@example.com'}]});
  assert.equal(email.isRead,false);assert.equal(email.from[0].address,'recruiter@example.com');
  assert.equal((await repo.request('search',{query:'interview'}))[0].id,email.id);
  assert.equal((await repo.list('emails',{search:'fixture'})).length,1);
  assert.equal((await repo.list('emails',{search:'%'})).length,0);
  await assert.rejects(()=>repo.save('meetings',{title:'Invalid foreign key',profileId:randomUUID()}),/FOREIGN KEY/);
  await repo.remove('accounts',account.id);assert.equal(await repo.get('emails',email.id),null);
  assert.equal((await repo.request('search',{query:'interview'})).length,0);
  const id=randomUUID();await assert.rejects(()=>repo.batch([{entity:'profiles',value:{id,name:'Must roll back'}},{entity:'emails',value:{accountId:randomUUID(),subject:'Fail'}}]),/FOREIGN KEY/);assert.equal(await repo.get('profiles',id),null);
  console.log('Workspace database passed: migrations, JSON/boolean round trip, FTS, literal search, foreign keys, cascade cleanup, atomic rollback.');
 }finally{await repo.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
