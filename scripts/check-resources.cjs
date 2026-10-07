const fs = require('node:fs');
for (const path of ['resources/backend/transcriber-backend.exe', 'resources/capture/WorkfolioCapture.exe', 'extension/manifest.json', 'resources/ffmpeg/ffmpeg.exe', 'resources/ffmpeg/ffprobe.exe', 'resources/licenses/FFmpeg-NOTICE.txt']) {
  if (!fs.existsSync(path)) throw new Error(`Packaging prerequisite missing: ${path}. See README.md.`);
}
