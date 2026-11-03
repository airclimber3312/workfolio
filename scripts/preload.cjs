const fs = require('node:fs');
// A sandboxed preload cannot require local modules. This preload only imports Electron.
fs.copyFileSync('dist-electron/electron/app/preload.js', 'dist-electron/electron/app/preload.cjs');

fs.copyFileSync('dist-electron/electron/features/recordings/toolbarPreload.js','dist-electron/electron/features/recordings/toolbarPreload.cjs');
fs.copyFileSync('dist-electron/electron/features/career/reminderPreload.js','dist-electron/electron/features/career/reminderPreload.cjs');
