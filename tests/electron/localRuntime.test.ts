import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect,vi,afterEach} from 'vitest';
import {LocalNoteRuntime,runtimeAsset} from '../../electron/features/notes/localRuntime';
afterEach(()=>vi.unstubAllGlobals());
const metadata={tag_name:'v0.40.1',assets:[{name:'ollama-windows-amd64.zip',size:100,digest:'sha256:'+'a'.repeat(64),browser_download_url:'https://github.com/ollama/ollama/releases/download/v0.40.1/ollama-windows-amd64.zip'}]};
it('accepts only the official runtime asset with a SHA256 digest',()=>{
 expect(runtimeAsset(metadata).sha256).toBe('a'.repeat(64));
 expect(()=>runtimeAsset({...metadata,tag_name:'../../outside'})).toThrow();
 expect(()=>runtimeAsset({...metadata,assets:[{...metadata.assets[0],digest:null}]})).toThrow();
 expect(()=>runtimeAsset({...metadata,assets:[{...metadata.assets[0],browser_download_url:'https://example.com/runtime.zip'}]})).toThrow();
});
it('reuses an existing local runtime without downloading or stopping it',async()=>{
 const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({version:'0.40.1'})));vi.stubGlobal('fetch',fetch);
 const runtime=new LocalNoteRuntime(os.tmpdir(),()=>{},()=>{});await runtime.ensure();expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/version');expect(runtime.stop()).toBeUndefined();
});
it('availability checks report missing setup without starting a download',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-note-runtime-'));const fetch=vi.fn().mockRejectedValue(new Error('offline'));vi.stubGlobal('fetch',fetch);
 try{const runtime=new LocalNoteRuntime(root,()=>{},()=>{});await expect(runtime.ensure(false)).rejects.toThrow('Install engine & download model');expect(fetch).toHaveBeenCalledTimes(1);expect(fs.readdirSync(root)).toEqual([]);runtime.stop();}finally{fs.rmSync(root,{recursive:true,force:true});}
});
it('rejects unverified runtime metadata before downloading executable code',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-note-runtime-'));const fetch=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(JSON.stringify({...metadata,assets:[{...metadata.assets[0],digest:null}]})));vi.stubGlobal('fetch',fetch);
 try{const runtime=new LocalNoteRuntime(root,()=>{},()=>{});await expect(runtime.ensure(true)).rejects.toThrow('verified download');expect(fetch).toHaveBeenCalledTimes(2);runtime.stop();}finally{fs.rmSync(root,{recursive:true,force:true});}
});
