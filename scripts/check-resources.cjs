const fs = require('node:fs');
for (const path of ['resources/icon.ico', 'resources/icon.png', 'resources/backend/transcriber-backend.exe', 'resources/ffmpeg/ffmpeg.exe', 'resources/ffmpeg/ffprobe.exe', 'resources/licenses/FFmpeg-NOTICE.txt']) {
  if (!fs.existsSync(path)) throw new Error(`Packaging prerequisite missing: ${path}. See README.md.`);
}

// Renderer PNG and the largest Windows icon must use identical artwork.
const icon=fs.readFileSync('resources/icon.ico'),png=fs.readFileSync('resources/icon.png');
if(icon.length<6||icon.readUInt16LE(0)!==0||icon.readUInt16LE(2)!==1)throw new Error('Invalid Windows icon.');
let matches=false;
for(let index=0;index<icon.readUInt16LE(4);index++){
 const entry=6+16*index;if(entry+16>icon.length)throw new Error('Incomplete Windows icon.');
 if(icon[entry]===0&&icon[entry+1]===0){const size=icon.readUInt32LE(entry+8),offset=icon.readUInt32LE(entry+12);matches=icon.subarray(offset,offset+size).equals(png);}
}
if(!matches)throw new Error('App and executable artwork differ. Regenerate resources with scripts/create-icon.py.');
