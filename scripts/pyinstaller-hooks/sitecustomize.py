"""Build-time FFmpeg DLL discovery for PyInstaller's isolated import probes."""
import os
from pathlib import Path
_dll_handles=[]
_ffmpeg=os.environ.get('TRANSCRIBER_FFMPEG_DIR')
if os.name=='nt' and _ffmpeg and Path(_ffmpeg).is_dir():
    _dll_handles.append(os.add_dll_directory(_ffmpeg))
