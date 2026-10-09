import fs from 'node:fs';
import path from 'node:path';

export function captureBrowserProfile(root:string,dark:boolean){
 const profile=path.join(root,'capture-browser-en-'+(dark?'dark':'light')),directory=path.join(profile,'Default'),file=path.join(directory,'Preferences');
 fs.mkdirSync(directory,{recursive:true});
 // Seed only our own new profile. Never rewrite a running browser's preferences.
 // Chromium ThemeService: BrowserColorScheme Light=1, Dark=2; color_scheme2 is the current pref.
 if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify({browser:{theme:{color_scheme:dark?2:1,color_scheme2:dark?2:1}},intl:{accept_languages:'en-US,en'}}),{flag:'wx'});
 return profile;
}
