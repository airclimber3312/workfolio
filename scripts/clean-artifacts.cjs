// Disposable project outputs only. Never resolves a path outside this workspace.
const fs=require('node:fs'),path=require('node:path');
const root=fs.realpathSync(path.resolve(__dirname,'..')),{version}=require('../package.json');
function remove(relative){
 const target=path.resolve(root,relative);
 if(!target.startsWith(root+path.sep)||target===root)throw new Error('Cleanup target outside workspace.');
 if(!fs.existsSync(target))return;
 if(fs.lstatSync(target).isSymbolicLink()||!fs.realpathSync(target).startsWith(root+path.sep))throw new Error('Cleanup refuses links/outside targets: '+target);
 fs.rmSync(target,{recursive:true,force:true});console.log('Removed '+relative);
}
const release=path.join(root,'release/workfolio'),current='v'+version;
let extractedVersion;try{extractedVersion=JSON.parse(require('@electron/asar').extractFile(path.join(release,'win-unpacked/resources/app.asar'),'package.json')).version;}catch{}
if(fs.existsSync(path.join(release,current,'Workfolio-'+version+'-Setup.exe'))&&extractedVersion===version){
 for(const item of fs.readdirSync(release))if(/^(?:v\d+\.\d+\.\d+|workfolio-\d+\.\d+\.\d+)$/.test(item)&&item!==current)remove('release/workfolio/'+item);
 const installers=path.join(release,'nsis-web');
 if(fs.existsSync(installers))for(const item of fs.readdirSync(installers))if(/(?:workfolio-|Workfolio-)\d+\.\d+\.\d+-/.test(item)&&!item.includes('-'+version+'-'))remove('release/workfolio/nsis-web/'+item);
}else console.log('Keeping prior releases until the current installer and extracted app exist.');
remove('test-results');
// Packaging intermediates duplicate the full backend; resources/backend is the reusable runtime.
remove('build/backend-dist');remove('build/backend-work');
