// Read actual SQLite persistence without relying on retained legacy JSON backups.
const {DatabaseSync}=require('node:sqlite'),path=require('node:path');
exports.readProfile=(root,collection)=>{
 if(!['jobs','recordings','notes','assets','settings'].includes(collection))throw new Error('Invalid test collection');
 const db=new DatabaseSync(path.join(root,'workspace.sqlite'),{readOnly:true});
 try{
  if(collection==='settings')return JSON.parse(db.prepare("SELECT data FROM settings WHERE key='app'").get().data);
  return db.prepare(`SELECT id,data FROM ${collection} ORDER BY position`).all().map(row=>({...JSON.parse(row.data),...(['jobs','recordings','notes'].includes(collection)?{tags:db.prepare(`SELECT tag FROM ${collection}_tags WHERE owner_id=? ORDER BY position`).all(row.id).map(row=>row.tag)}:{})}));
 }finally{db.close();}
};
