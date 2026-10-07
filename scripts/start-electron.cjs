const {spawn} = require('node:child_process');
const environment={...process.env};delete environment.ELECTRON_RUN_AS_NODE;
const child=spawn(require('electron'),['.'],{stdio:'inherit',windowsHide:true,env:environment});
child.on('exit',code=>process.exit(code || 0));
