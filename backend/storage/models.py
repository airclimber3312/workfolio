import os
import shutil
from pathlib import Path

SIZES = {'tiny': '75 MB', 'base': '145 MB', 'small': '480 MB', 'medium': '1.5 GB', 'large-v2': '3.1 GB', 'large-v3': '3.1 GB', 'large-v3-turbo': '1.6 GB'}

# Keep in sync with the pinned faster-whisper model catalog. Importing its
# package just for these names initializes NumPy on the inventory thread.
REPOSITORIES = {
    'tiny.en': 'Systran/faster-whisper-tiny.en',
    'tiny': 'Systran/faster-whisper-tiny',
    'base.en': 'Systran/faster-whisper-base.en',
    'base': 'Systran/faster-whisper-base',
    'small.en': 'Systran/faster-whisper-small.en',
    'small': 'Systran/faster-whisper-small',
    'medium.en': 'Systran/faster-whisper-medium.en',
    'medium': 'Systran/faster-whisper-medium',
    'large-v1': 'Systran/faster-whisper-large-v1',
    'large-v2': 'Systran/faster-whisper-large-v2',
    'large-v3': 'Systran/faster-whisper-large-v3',
    'large': 'Systran/faster-whisper-large-v3',
    'distil-large-v2': 'Systran/faster-distil-whisper-large-v2',
    'distil-medium.en': 'Systran/faster-distil-whisper-medium.en',
    'distil-small.en': 'Systran/faster-distil-whisper-small.en',
    'distil-large-v3': 'Systran/faster-distil-whisper-large-v3',
    'distil-large-v3.5': 'distil-whisper/distil-large-v3.5-ct2',
    'large-v3-turbo': 'mobiuslabsgmbh/faster-whisper-large-v3-turbo',
    'turbo': 'mobiuslabsgmbh/faster-whisper-large-v3-turbo',
}

def repositories():
    return REPOSITORIES

def model_info(root):
    result = []
    for name, repo in repositories().items():
        path = Path(root) / ('models--' + repo.replace('/', '--'))
        files = list(path.rglob('*')) if path.exists() else []
        complete = any(all((snap / name).is_file() and (snap / name).stat().st_size > 0 for name in ('model.bin','config.json','tokenizer.json')) for snap in (path / 'snapshots').glob('*'))
        size = sum(file.stat().st_size for file in files if file.is_file() and not file.is_symlink())
        result.append({'name': name, 'cached': complete, 'path': str(path), 'size': size, 'approximateSize': SIZES.get(name, 'varies'), 'lastUsed': int(path.stat().st_mtime * 1000) if path.exists() else None})
    return result

def remove_model(root, name):
    repo = repositories().get(name)
    if not repo:
        raise ValueError('Unknown model.')
    root = Path(root).resolve()
    path = root / ('models--' + repo.replace('/', '--'))
    if path.is_symlink() or path.resolve().parent != root:
        raise ValueError('Invalid model cache path.')
    if path.exists():
        shutil.rmtree(path)
    return True
