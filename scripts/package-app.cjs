const {execFileSync}=require('node:child_process');
const {root,packageRoot}=require('./release-paths.cjs');
const target=process.argv[2];
if(!['dir','nsis','nsis-web'].includes(target))throw new Error('Choose dir, nsis or nsis-web.');
execFileSync(process.execPath,[require.resolve('electron-builder/cli.js'),'--win',target==='dir'?'--dir':target,'--config.directories.output='+packageRoot],{cwd:root,stdio:'inherit'});
