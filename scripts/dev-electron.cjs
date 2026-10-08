const {spawn} = require('node:child_process');
const environment={...process.env,TRANSCRIBER_DEV:'1'};delete environment.ELECTRON_RUN_AS_NODE;
const child = spawn(require('electron'), ['.'], {stdio:'inherit', windowsHide:false, env:environment});
child.on('exit', code => process.exit(code || 0));
