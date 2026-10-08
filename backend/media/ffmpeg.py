import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

CREATE_NO_WINDOW = 0x08000000 if os.name == 'nt' else 0

def executable(name, custom=''):
    if custom:
        candidate = Path(custom) if name == 'ffmpeg' else Path(custom).with_name('ffprobe.exe' if os.name == 'nt' else 'ffprobe')
        if candidate.is_file():
            return str(candidate)
        raise FileNotFoundError(f'{name} could not be found at the configured path.')
    bundled = os.environ.get('TRANSCRIBER_FFMPEG_DIR', '')
    candidate = Path(bundled) / (name + ('.exe' if os.name == 'nt' else ''))
    if bundled and candidate.is_file():
        return str(candidate)
    found = shutil.which(name)
    if not found:
        raise FileNotFoundError(f'{name} could not be found.')
    return found

def probe(file, custom=''):
    path = Path(file).resolve(strict=True)
    if not path.is_file():
        raise ValueError('Select a regular media file.')
    result = subprocess.run([executable('ffprobe', custom), '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)], capture_output=True, timeout=60, creationflags=CREATE_NO_WINDOW)
    if result.returncode:
        raise ValueError('The selected file could not be decoded by FFmpeg.')
    data = json.loads(result.stdout)
    audio = next((s for s in data.get('streams', []) if s.get('codec_type') == 'audio'), None)
    video = next((s for s in data.get('streams', []) if s.get('codec_type') == 'video' and not s.get('disposition', {}).get('attached_pic')), None)
    if not audio:
        raise ValueError('The selected file contains no audio stream.')
    return {'path': str(path), 'name': path.name, 'size': path.stat().st_size, 'duration': float(data.get('format', {}).get('duration') or audio.get('duration') or 0), 'mediaType': 'video' if video else 'audio', 'audioCodec': audio.get('codec_name', 'unknown'), 'videoCodec': video.get('codec_name') if video else None, 'resolution': f"{video.get('width', '?')} × {video.get('height', '?')}" if video else None}

def load_audio(file, custom=''):
    import numpy as np
    # Disk-backed decode bounds pipe memory; ML receives a 16kHz mono array.
    with tempfile.TemporaryDirectory(prefix='transcriber-audio-') as temporary:
        pcm = Path(temporary) / 'audio.f32'
        result = subprocess.run([executable('ffmpeg', custom), '-nostdin', '-v', 'error', '-i', str(file), '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', str(pcm)], capture_output=True, creationflags=CREATE_NO_WINDOW)
        if result.returncode:
            raise ValueError('The selected file could not be decoded by FFmpeg.')
        return np.fromfile(pcm, dtype=np.float32)
