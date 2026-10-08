import json
import sys
import threading
from backend.core.errors import redact

# ML libraries may print to stdout. Reserve the original stream for NDJSON only.
_stream = sys.stdout
_lock = threading.Lock()
_secrets = set()

def reserve_stdout():
    sys.stdout = sys.stderr

def add_secret(secret):
    if secret:
        _secrets.add(secret)

def emit(event):
    encoded = redact(json.dumps(event, ensure_ascii=False, allow_nan=False, default=_json_default), _secrets)
    with _lock:
        _stream.write(encoded + '\n')
        _stream.flush()

def _json_default(value):
    if hasattr(value, 'item'):
        return value.item()
    raise TypeError(f'Cannot encode {type(value).__name__}')

def decode(line):
    if len(line) > 64 * 1024 * 1024:
        raise ValueError('Protocol message is too large.')
    value = json.loads(line, parse_constant=lambda x: (_ for _ in ()).throw(ValueError('Non-finite JSON number')))
    if not isinstance(value, dict) or not isinstance(value.get('type'), str):
        raise ValueError('A protocol message must contain a type.')
    return value
