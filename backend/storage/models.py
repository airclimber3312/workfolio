import os
import shutil
from pathlib import Path

SIZES = {'tiny': '75 MB', 'base': '145 MB', 'small': '480 MB', 'medium': '1.5 GB', 'large-v2': '3.1 GB', 'large-v3': '3.1 GB', 'large-v3-turbo': '1.6 GB'}

def repositories():
    try:
        from faster_whisper.utils import _MODELS
        return _MODELS
    except ImportError:
        return {name: f'Systran/faster-whisper-{name}' for name in SIZES}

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
