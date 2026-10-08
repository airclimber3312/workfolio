import fs from 'node:fs';
import path from 'node:path';
import {safeStorage} from 'electron';
import {z} from 'zod';
import type {Credential,CredentialStore} from './types';
const credential=z.object({clientId:z.string(),clientSecret:z.string().optional(),accessToken:z.string(),refreshToken:z.string().optional(),expiresAt:z.number(),scopes:z.array(z.string())});
export class OSCredentialStore implements CredentialStore {
 private directory:string;
 constructor(root:string,private protect:(value:string)=>void){this.directory=path.join(root,'account-credentials');fs.mkdirSync(this.directory,{recursive:true,mode:0o700});}
 private file(id:string){return path.join(this.directory,z.string().uuid().parse(id)+'.enc');}
 private secure(){if(!safeStorage.isEncryptionAvailable()||(process.platform==='linux'&&safeStorage.getSelectedStorageBackend()==='basic_text'))throw new Error('OS-backed secure credential storage is unavailable. Unlock your keychain or keyring and retry.');}
 private protectValue(c:Credential){for(const s of [c.accessToken,c.refreshToken,c.clientSecret])if(s)this.protect(s);}
 has(id:string){return fs.existsSync(this.file(id));}
 get(id:string){this.secure();const file=this.file(id);if(!fs.existsSync(file))return;const value=credential.parse(JSON.parse(safeStorage.decryptString(fs.readFileSync(file))));this.protectValue(value);return value;}
 set(id:string,value:Credential){this.secure();this.protectValue(value);const file=this.file(id),temporary=file+'.tmp';try{fs.writeFileSync(temporary,safeStorage.encryptString(JSON.stringify(credential.parse(value))),{mode:0o600});fs.renameSync(temporary,file);}finally{fs.rmSync(temporary,{force:true});}}
 delete(id:string){fs.rmSync(this.file(id),{force:true});}
}
