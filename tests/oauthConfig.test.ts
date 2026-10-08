import {describe,it,expect} from 'vitest';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {providerConfig,type SecureConfigCodec} from '../electron/communications/config';
// Test-only codec: the real Electron OS encryption is covered by oauth-settings-smoke.cjs.
const codec:SecureConfigCodec={isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v).reverse(),decryptString:v=>Buffer.from(v).reverse().toString()};
const google='123456789-contract.apps.googleusercontent.com',microsoft='7daaaf0b-20b8-4d0c-bfb3-3195a4c00bfb';
describe('Editable OAuth application configuration',()=>{
 it('saves per-provider settings, retains secrets only for the same client ID, and returns no secrets',()=>{
  const root=mkdtempSync(join(tmpdir(),'workfolio-oauth-config-'));try{
   const config=providerConfig(root,{WORKFOLIO_GOOGLE_CLIENT_ID:'environment-client'},codec);
   config.save({provider:'gmail',clientId:google,clientSecret:'contract-secret'});config.save({provider:'outlook',clientId:microsoft,tenant:'common'});
   expect(config.applications()).toEqual([{provider:'gmail',clientId:google,tenant:'common',secretConfigured:true,source:'settings'},{provider:'outlook',clientId:microsoft,tenant:'common',secretConfigured:false,source:'settings'}]);
   expect(JSON.stringify(config.applications())).not.toContain('contract-secret');expect(readFileSync(join(root,'oauth-applications.enc')).toString()).not.toContain('contract-secret');
   config.save({provider:'gmail',clientId:google});expect(config.get('gmail').clientSecret).toBe('contract-secret');
   const restarted=providerConfig(root,{WORKFOLIO_GOOGLE_CLIENT_ID:'environment-client'},codec);expect(restarted.get('gmail').clientId).toBe(google);
   restarted.save({provider:'gmail',clientId:'123456789-other.apps.googleusercontent.com'});expect(restarted.get('gmail').clientSecret).toBeUndefined();
   restarted.save({provider:'gmail',clientId:''});expect(()=>restarted.get('gmail')).toThrow('Settings');expect(restarted.get('outlook').clientId).toBe(microsoft);
  }finally{rmSync(root,{recursive:true,force:true});}
 });
 it('rejects malformed input, secrets for Microsoft, and insecure storage without changing saved settings',()=>{
  const root=mkdtempSync(join(tmpdir(),'workfolio-oauth-config-'));try{const config=providerConfig(root,{},codec);
   expect(()=>config.save({provider:'gmail',clientId:'arbitrary-client',clientSecret:'secret'})).toThrow();
   expect(()=>config.save({provider:'outlook',clientId:microsoft,tenant:'../../evil'})).toThrow();
   expect(()=>config.save({provider:'outlook',clientId:microsoft,clientSecret:'not-public-client'})).toThrow();
   expect(()=>config.save({provider:'gmail',clientId:google,token:'extra'})).toThrow();
   const locked=providerConfig(root,{}, {...codec,isEncryptionAvailable:()=>false});expect(()=>locked.save({provider:'gmail',clientId:google})).toThrow('secure storage');expect(config.applications()[0].clientId).toBe('');
  }finally{rmSync(root,{recursive:true,force:true});}
 });
 it('checks fixed provider endpoints and callback/storage availability without claiming client registration proof',async()=>{
  const root=mkdtempSync(join(tmpdir(),'workfolio-oauth-config-'));try{const config=providerConfig(root,{},codec);config.save({provider:'gmail',clientId:google,clientSecret:'contract-secret'});
   const result=await config.check('gmail',async(url)=>{expect(String(url)).toBe('https://accounts.google.com/.well-known/openid-configuration');return new Response(JSON.stringify({authorization_endpoint:'https://accounts.google.com/o/oauth2/v2/auth',token_endpoint:'https://oauth2.googleapis.com/token'}));});expect(result.message).toContain('Test sign-in');
   await expect(config.check('gmail',async()=>new Response(JSON.stringify({authorization_endpoint:'https://evil.example/auth',token_endpoint:'https://evil.example/token'})))).rejects.toThrow('unexpected OAuth endpoints');
  }finally{rmSync(root,{recursive:true,force:true});}
 });
});
