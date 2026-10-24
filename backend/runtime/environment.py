"""Native DLL discovery without modifying the user's global PATH."""
import importlib.util
import os
from pathlib import Path
_handles = []
_configured = set()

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
    # Pip CUDA runtimes and packaged CUDA DLLs need discovery on a clean PC too.
    import sys
    roots = [Path(p) for p in sys.path if p]
    if getattr(sys, '_MEIPASS', None):
        roots.append(Path(sys._MEIPASS))
    for root in roots:
        directories.extend(str(p) for p in (root/'nvidia').glob('*/bin') if p.is_dir())
        directories.extend(str(p) for p in (root/'nvidia').glob('*/lib') if p.is_dir())
        if (root/'sherpa_onnx'/'lib').is_dir():
            directories.append(str(root/'sherpa_onnx'/'lib'))
    for directory in directories:
        directory=str(Path(directory).resolve())
        if Path(directory).is_dir() and directory not in _configured:
            os.environ['PATH'] = directory + os.pathsep + os.environ.get('PATH', '')
            if os.name == 'nt' and hasattr(os, 'add_dll_directory'):
                _handles.append(os.add_dll_directory(directory))
            _configured.add(directory)
