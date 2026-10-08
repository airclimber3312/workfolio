"""Native DLL discovery without modifying the user's global PATH."""
import importlib.util
import os
from pathlib import Path
_handles = []

def configure_libraries(settings):
    directories = []
    ffmpeg = settings.get('ffmpegPath')
    if ffmpeg:
        directories.append(str(Path(ffmpeg).parent))
    elif os.environ.get('TRANSCRIBER_FFMPEG_DIR'):
        directories.append(os.environ['TRANSCRIBER_FFMPEG_DIR'])
    else:
        import shutil
        found = shutil.which('ffmpeg')
        if found:
            directories.append(str(Path(found).parent))
    torch = importlib.util.find_spec('torch')
    if torch and torch.origin:
        directories.append(str(Path(torch.origin).parent / 'lib'))
    for directory in directories:
        if Path(directory).is_dir():
            os.environ['PATH'] = directory + os.pathsep + os.environ.get('PATH', '')
            if os.name == 'nt' and hasattr(os, 'add_dll_directory'):
                _handles.append(os.add_dll_directory(directory))
