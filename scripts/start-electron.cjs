const {spawn} = require('node:child_process');
const environment={...process.env};delete environment.ELECTRON_RUN_AS_NODE;
const path=require('node:path');
const child=spawn(require('electron'),[path.resolve(__dirname,'..')],{stdio:'inherit',windowsHide:false,env:environment});
child.on('error',error=>{console.error('Workfolio could not start:',error.message);process.exitCode=1;});
child.on('exit',code=>process.exit(code || 0));
