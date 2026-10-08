// Keep each packaged version separate from an app the user may still be running.
const path=require('node:path');
const root=path.resolve(__dirname,'..'),{version}=require('../package.json');
const releaseRoot=path.join(root,'release/workfolio');
const packageRoot=path.join(releaseRoot,'workfolio-'+version);
module.exports={root,version,releaseRoot,packageRoot,assetsRoot:path.join(releaseRoot,'v'+version),installerRoot:path.join(packageRoot,'nsis-web'),extractedRoot:path.join(packageRoot,'win-unpacked')};
