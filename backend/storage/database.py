"""Transcript repository shared with Electron; inference intermediates remain disposable files."""
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

@contextmanager
def connection(root):
    db = sqlite3.connect(Path(root) / 'workspace.sqlite', timeout=10)
    try:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('CREATE TABLE IF NOT EXISTS transcripts (cache_key TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)))')
        with db:
            yield db
    finally:
        db.close()

def read(root, key):
    with connection(root) as db:
        row = db.execute('SELECT data FROM transcripts WHERE cache_key=?', (key,)).fetchone()
    return json.loads(row[0]) if row else None

def write(root, key, data):
    encoded = json.dumps(data, ensure_ascii=False, allow_nan=False, default=lambda x: x.item())
    with connection(root) as db:
        db.execute('INSERT INTO transcripts(cache_key,data) VALUES(?,?) ON CONFLICT(cache_key) DO UPDATE SET data=excluded.data', (key, encoded))

def clear(root):
    with connection(root) as db:
        db.execute('DELETE FROM transcripts')
