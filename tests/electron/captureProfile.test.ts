import {it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {captureBrowserProfile} from '../../electron/features/capture/profile';
it('isolates light/dark capture profiles and seeds English and color preferences without overwriting existing profiles',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-picker-'));
 try{
  const light=captureBrowserProfile(root,false),dark=captureBrowserProfile(root,true);expect(light).not.toBe(dark);
  const read=(profile:string)=>JSON.parse(fs.readFileSync(path.join(profile,'Default','Preferences'),'utf8'));
  expect(read(light).browser.theme.color_scheme2).toBe(1);expect(read(dark).browser.theme.color_scheme2).toBe(2);expect(read(light).intl.accept_languages).toBe('en-US,en');
  fs.writeFileSync(path.join(light,'Default','Preferences'),'{}');captureBrowserProfile(root,false);expect(read(light)).toEqual({});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
