// Keep each packaged version separate from an app the user may still be running.
const path=require('node:path');
const root=path.resolve(__dirname,'..'),{version}=require('../package.json');
const releaseRoot=path.join(root,'release/workfolio');
// An isolated variant lets release packaging coexist with a running unpacked app.
const variant=process.env.WORKFOLIO_BUILD_VARIANT||'';
if(variant&&!/^[a-z0-9][a-z0-9-]{0,30}$/.test(variant))throw new Error('Invalid build variant. Use lowercase letters, numbers and hyphens.');
const packageRoot=path.join(releaseRoot,'workfolio-'+version+(variant?'-'+variant:''));
module.exports={root,version,releaseRoot,packageRoot,assetsRoot:path.join(releaseRoot,'v'+version),installerRoot:path.join(packageRoot,'nsis-web'),extractedRoot:path.join(packageRoot,'win-unpacked')};
