import {importSheetTables} from '../../electron/features/career/sheetData';
import {expect,it,vi} from 'vitest';
vi.mock('electron',()=>({safeStorage:{},BrowserWindow:class{}}));
import {resolveWorkbookTabs,quotedTab} from '../../electron/features/career/sheetTabs';
import {profileSchema,applicationSchema} from '../../shared/career';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {CareerRepository} from '../../electron/features/career/repository';
import {applicationRow,logHeaders} from '../../electron/features/career/tabular';
import {randomUUID} from 'node:crypto';
import {generateKeyPairSync} from 'node:crypto';
import {serviceCredentials} from '../../electron/features/career/serviceAccount';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {defaultProfileFields} from '../../shared/careerProfileFields';
it.each([false,true])('imports identity answers with configured fields: %s',configured=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-identity-')),db=new WorkspaceDatabase(root),repo=new CareerRepository(db,{seal:s=>s,open:s=>s});
 try {
   const p=repo.saveProfile(profileSchema.parse({id:randomUUID(),name:'Example',createdAt:1,updatedAt:1,fieldDefinitions:configured?defaultProfileFields:undefined}));
   importSheetTables(repo,p,[],[],[['Sex:','Female'],['Transgender:','Yes'],['Sexual orientation:','Bisexual'],['Veteran:','Veteran'],['Country:','CA'],['Disability:','Yes']]);
   expect(repo.profile(p.id)).toMatchObject({sex:'Female',transgender:'Yes',sexualOrientation:'Bisexual',veteranStatus:'Veteran',country:'CA',disability:'Yes'});
   importSheetTables(repo,repo.profile(p.id),[],[],[['Citizenship:','Ctizen']]);
   expect(repo.profile(p.id).citizenship).toBe('US Citizen');
   importSheetTables(repo,repo.profile(p.id),[],[],[['Work Authorization:','Permanent resident']]);
   expect(repo.profile(p.id).citizenship).toBe('Permanent resident');
 } finally {db.close();fs.rmSync(root,{recursive:true,force:true});}
});
it('imports mapped private Info fields into encrypted storage and splits city/state',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-info-')),db=new WorkspaceDatabase(root),repo=new CareerRepository(db,{seal:s=>'encrypted:'+s,open:s=>s.slice(10)});
 try{
   const p=repo.saveProfile(profileSchema.parse({id:randomUUID(),name:'Example',createdAt:1,updatedAt:1}));
   importSheetTables(repo,p,[],[],[['City, state:','Portland, OR'],['DOB:','01/02'],['SSN:','0059'],['Password:','test-only-password'],['Salary range:','140k-180k'],['Bid Prompt:','Tailor using verified facts.']]);
   expect(repo.profile(p.id)).toMatchObject({city:'Portland',state:'OR',ssnLast4:'0059',salaryMin:140000,salaryMax:180000,bidPrompt:'Tailor using verified facts.'});
   expect(repo.privateProfile(p.id)).toMatchObject({dob:'01/02',ssn:'0059',applicationPassword:'test-only-password'});
   const stored=db.connection.prepare('SELECT data,private_data FROM career_profiles WHERE id=?').get(p.id)!;
   expect(String(stored.data)).not.toContain('test-only-password');expect(String(stored.private_data)).toMatch(/^encrypted:/);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
it('validates replacement service-account keys and strips custom token endpoints',()=>{
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const credentials=serviceCredentials({type:'service_account',client_email:'test@example.iam.gserviceaccount.com',private_key:privateKey.export({type:'pkcs8',format:'pem'}),token_uri:'https://example.com/token'});
 expect(credentials.client_email).toBe('test@example.iam.gserviceaccount.com');expect(credentials).not.toHaveProperty('token_uri');
 expect(()=>serviceCredentials({...credentials,private_key:'invalid-key-'.repeat(20)})).toThrow('valid RSA');
});
