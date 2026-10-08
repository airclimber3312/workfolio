"""Exercise two independent caption streams through the packaged NDJSON runtime."""
import base64
import json
import os
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

executable = Path(sys.argv[1]).resolve()
model = sys.argv[2] if len(sys.argv) > 2 else 'moonshine-tiny'
provider = sys.argv[3] if len(sys.argv) > 3 else 'cpu'
root = Path('test-results/streaming').resolve()
root.mkdir(parents=True, exist_ok=True)
with wave.open(str(root/'fixture/test_wavs/0.wav'), 'rb') as wav:
    assert wav.getframerate() == 16000 and wav.getnchannels() == 1
    audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').astype(np.float32)/32768

env = {**os.environ, 'TRANSCRIBER_DATA': str(root), 'TRANSCRIBER_FFMPEG_DIR': str(Path('resources/ffmpeg').resolve())}
with (root/('packaged-'+model+'-'+provider+'.log')).open('w', encoding='utf-8') as diagnostics:
    child = subprocess.Popen([str(executable), '--streaming'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=diagnostics, text=True, encoding='utf-8', env=env)
    def receive():
        line = child.stdout.readline()
        if not line: raise RuntimeError('Packaged backend stopped; inspect '+str(diagnostics.name))
        return json.loads(line)
    def request(kind, **fields):
        child.stdin.write(json.dumps({'type': kind, 'requestId': kind, **fields})+'\n'); child.stdin.flush()
        while True:
            event = receive()
            if event.get('type') == 'response':
                if event.get('error'): raise RuntimeError(event.get('details', event['error']))
                return event['data']
    try:
        while receive().get('type') != 'ready': pass
        settings = {'liveModel': model, 'liveDevice': provider}
        for sid in ('speech', 'silence'): print(sid, request('liveStart', sessionId=sid, settings=settings), flush=True)
        partials, finals = [], []
        for offset in range(0, len(audio), 4096):
            block = audio[offset:offset+4096]
            result = request('liveFeed', sessionId='speech', audio=base64.b64encode(block.astype('<f4').tobytes()).decode())
            finals.extend(result['segments'])
            if result['partial']: partials.append(result['partial'])
            silent = request('liveFeed', sessionId='silence', audio=base64.b64encode(np.zeros_like(block).tobytes()).decode())
            assert not silent['partial'] and not silent['segments']
        finals.extend(request('liveFinish', sessionId='speech')['segments'])
        assert not request('liveFinish', sessionId='silence')['segments']
        assert finals, 'Expected a final speech transcript.'
        if model not in {'parakeet-tdt', 'sensevoice-small', 'qwen3-asr', 'whisper-turbo'}: assert partials, 'Expected progressive partials.'
        print('PASS packaged', model, provider, len(partials), 'partials;', finals, flush=True)
    finally:
        if child.poll() is None:
            child.stdin.write('{"type":"shutdown"}\n'); child.stdin.flush(); child.stdin.close()
            try: child.wait(timeout=30)
            except subprocess.TimeoutExpired: child.kill(); child.wait()
