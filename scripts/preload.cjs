const fs = require('node:fs');
// A sandboxed preload cannot require local modules. This preload only imports Electron.
fs.copyFileSync('dist-electron/electron/app/preload.js', 'dist-electron/electron/app/preload.cjs');
