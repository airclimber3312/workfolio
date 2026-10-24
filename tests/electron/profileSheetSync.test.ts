import {expect,it,vi} from 'vitest';
vi.mock('electron',()=>({safeStorage:{},BrowserWindow:class{}}));
import ExcelJS from 'exceljs';
import {resolveWorkbookTabs,quotedTab} from '../../electron/features/career/sheetTabs';
import {googleLayoutRequests} from '../../electron/features/career/googleLayout';
import {mergeInfoSheet} from '../../electron/features/career/infoSync';
import {profileSchema,applicationSchema} from '../../shared/career';
import {applyWorkbookLayout} from '../../electron/features/career/workbookLayout';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {CareerRepository} from '../../electron/features/career/repository';
import {importWorkbookTables} from '../../electron/features/career/workbook';
import {applicationRow,logHeaders} from '../../electron/features/career/tabular';
import {randomUUID} from 'node:crypto';
import {generateKeyPairSync} from 'node:crypto';
import {serviceCredentials} from '../../electron/features/career/serviceAccount';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
it('uses profile-prefixed tabs and quotes apostrophes',()=>{
 const metadata={sheets:['Overview',"O'Neil - Blacklist","O'Neil - Logs","O'Neil - Info"].map((title,sheetId)=>({properties:{title,sheetId}}))};
 expect(resolveWorkbookTabs(metadata).Logs).toBe("O'Neil - Logs");expect(quotedTab("O'Neil - Logs")).toBe("'O''Neil - Logs'");
 expect(()=>resolveWorkbookTabs({sheets:['One - Logs','Two - Logs'].map(title=>({properties:{title}}))})).toThrow('Multiple');
 const p=profileSchema.parse({id:randomUUID(),name:'Example',createdAt:1,updatedAt:1}),book=new ExcelJS.Workbook();
 for(const name of ['Overview','Blacklist','Logs','Info'])book.addWorksheet(name);
 applyWorkbookLayout(book,p,[]);
 const canonical={sheets:metadata.sheets.map((s,i)=>({properties:{...s.properties,title:['Overview','Blacklist','Logs','Info'][i]}}))};
 const requests=googleLayoutRequests(book,canonical,resolveWorkbookTabs(metadata));
 expect(JSON.stringify(requests)).toContain("O''Neil - Logs");
});
it('preserves custom Info rows and updates mapped fields without rearranging them',()=>{
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Info');sheet.addRows([['',''],['Name:','Updated name'],['Email:','updated@example.com']]);
 mergeInfoSheet(sheet,[['',''],['Name:','Old name'],['Custom application answer','Keep this']]);
 expect(sheet.getCell('B2').value).toBe('Updated name');expect(sheet.getCell('B3').value).toBe('Keep this');expect(sheet.getCell('B4').value).toBe('updated@example.com');
});
it('keeps deleted workbook jobs deleted on pull, and allows explicit reimport',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-sync-')),db=new WorkspaceDatabase(root),repo=new CareerRepository(db,{seal:s=>s,open:s=>s});
 try{
   const p=repo.saveProfile(profileSchema.parse({id:randomUUID(),name:'Example',createdAt:1,updatedAt:1})),a=repo.saveApplication(applicationSchema.parse({id:randomUUID(),profileId:p.id,date:'2026-10-24',title:'Engineer',company:'Example',url:'https://example.com/job',createdAt:1,updatedAt:1}));
   repo.deleteApplications(p.id,[a.id]);
   importWorkbookTables(repo,p,[logHeaders,applicationRow(a,0)],[],[]);
   expect(repo.applications(p.id)).toHaveLength(0);
   repo.saveApplication({...a,id:randomUUID()});expect(repo.deletedApplicationUrls(p.id)).toEqual([]);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
it('imports mapped private Info fields into encrypted storage and splits city/state',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-info-')),db=new WorkspaceDatabase(root),repo=new CareerRepository(db,{seal:s=>'encrypted:'+s,open:s=>s.slice(10)});
 try{
   const p=repo.saveProfile(profileSchema.parse({id:randomUUID(),name:'Example',createdAt:1,updatedAt:1}));
   importWorkbookTables(repo,p,[],[],[['City, state:','Portland, OR'],['DOB:','01/02'],['SSN:','0059'],['Password:','test-only-password'],['Salary range:','140k-180k'],['Bid Prompt:','Tailor using verified facts.']]);
   expect(repo.profile(p.id)).toMatchObject({city:'Portland',state:'OR',ssnLast4:'0059',salaryMin:140000,salaryMax:180000,tailoringPrompt:'Tailor using verified facts.'});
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
