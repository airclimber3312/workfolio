import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from backend.core.settings import TRANSCRIPTION_KEYS
from backend.storage import database

def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            json.dump(data, handle, ensure_ascii=False, allow_nan=False, default=lambda x: x.item())
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()

def cache_key(file, settings):
    path = Path(file).resolve(strict=True)
    stat = path.stat()
    # Sample content alongside path, size and nanosecond mtime for stable file identity.
    with path.open('rb') as handle:
        sample = handle.read(65536)
        handle.seek(max(0, stat.st_size - 65536))
        sample += handle.read(65536)
    return digest({'schema': 1, 'file': str(path), 'size': stat.st_size, 'mtime': stat.st_mtime_ns, 'sample': hashlib.sha256(sample).hexdigest(), 'settings': {key: settings.get(key) for key in TRANSCRIPTION_KEYS}})

class Cache:
    def __init__(self, root, key):
        if not re.fullmatch(r'[a-f0-9]{64}', key):
            raise ValueError('Invalid cache key.')
        self.path = Path(root) / key
        self.path.mkdir(parents=True, exist_ok=True)

    def read(self, name):
        if name == 'final':
            stored = database.read(self.path.parent.parent, self.path.name)
            if stored is not None:
                return stored
        path = self.path / (name + '.json')
        if not path.exists():
            return None
        try:
            value = json.loads(path.read_text(encoding='utf-8'))
            if name == 'final':
                database.write(self.path.parent.parent, self.path.name, value)
            return value
        except (OSError, ValueError):
            return None

    def write(self, name, data):
        if name == 'final':
            database.write(self.path.parent.parent, self.path.name, data)
        else:
            atomic_json(self.path / (name + '.json'), data)

    def prune_intermediates(self):
        for name in ('transcription', 'aligned', 'diarization'):
            (self.path / (name + '.json')).unlink(missing_ok=True)
