import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
export class Vault {
 private folder:string;private known=new Set<string>();
 constructor(root:string){this.folder=path.join(root,'credentials');fs.mkdirSync(this.folder,{recursive:true});}
 put(value:Record<string,unknown>,id:string=randomUUID()){if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid credential reference.');if(!safeStorage.isEncryptionAvailable()||(process.platform==='linux'&&safeStorage.getSelectedStorageBackend()==='basic_text'))throw Error('OS secure credential storage is unavailable.');for(const item of Object.values(value))if(typeof item==='string'&&item.length>6)this.known.add(item);const file=path.join(this.folder,id+'.enc'),tmp=file+'.tmp';fs.writeFileSync(tmp,safeStorage.encryptString(JSON.stringify(value)));fs.renameSync(tmp,file);return id;}
 get(id:string){if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid credential reference.');const value=JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(this.folder,id+'.enc'))));for(const item of Object.values(value))if(typeof item==='string'&&item.length>6)this.known.add(item);return value;}
 remove(id:string){if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid credential reference.');fs.rmSync(path.join(this.folder,id+'.enc'),{force:true});}
 redact(text:string){for(const secret of this.known)text=text.split(secret).join('[REDACTED]');return text.replace(/(Bearer\s+)[^\s"']+/gi,'$1[REDACTED]').replace(/(access_token|refresh_token|password|client_secret)["']?\s*[:=]\s*["']?[^,\s}"']+/gi,'$1=[REDACTED]');}
}
