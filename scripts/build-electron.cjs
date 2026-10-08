const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),output=path.join(root,'dist-electron');
if(path.dirname(output)!==root||path.basename(output)!=='dist-electron')throw new Error('Invalid Electron build output directory.');
// Removed source modules must never linger in packaged JavaScript output.
fs.rmSync(output,{recursive:true,force:true});
execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'-p','tsconfig.electron.json'],{cwd:root,stdio:'inherit'});
execFileSync(process.execPath,[path.join(__dirname,'preload.cjs')],{cwd:root,stdio:'inherit'});
