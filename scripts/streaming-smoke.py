"""Real streaming-model smoke: interleaved independent sessions, partial output, final flush."""
import base64
import sys
import time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
import numpy as np
import wave
from huggingface_hub import hf_hub_download
from backend.streaming import service as live
root=Path('test-results/streaming').resolve()
root.mkdir(parents=True,exist_ok=True)
provider=sys.argv[1] if len(sys.argv)>1 else 'cpu'
settings={'liveModel':sys.argv[2] if len(sys.argv)>2 else 'zipformer-en-small','liveDevice':provider}
for sid in ('speech','silence'):
    print('Starting',sid,live.start({'sessionId':sid,'settings':settings},root),flush=True)
file=hf_hub_download('csukuangfj/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17','test_wavs/0.wav',local_dir=str(root/'fixture'))
with wave.open(file,'rb') as wav:
    rate=wav.getframerate()
    assert wav.getnchannels()==1 and wav.getsampwidth()==2
    audio=np.frombuffer(wav.readframes(wav.getnframes()),dtype='<i2').astype(np.float32)/32768
assert rate==16000
parts=[]
partials=[]
started=time.monotonic()
def feed(sid,frame):
    return live.feed({'sessionId':sid,'audio':base64.b64encode(frame.astype('<f4').tobytes()).decode()})
for offset in range(0,len(audio),4096):
    frame=audio[offset:offset+4096]
    output=feed('speech',frame)
    if output['partial']:
        partials.append(output['partial'])
    parts.extend(output['segments'])
    silence=feed('silence',np.zeros(len(frame),dtype=np.float32))
    assert not silence['segments'] and not silence['partial']
parts.extend(live.feed({'sessionId':'speech'},final=True)['segments'])
assert not live.feed({'sessionId':'silence'},final=True)['segments']
from backend.streaming.models import PHRASES
assert parts and (partials or settings['liveModel'] in PHRASES), (parts,partials)
print('Provider:',provider,'Audio seconds:',len(audio)/16000,'Decode seconds:',round(time.monotonic()-started,2))
print('Partial results:',len(partials),'Final:',parts)
print('PASS: independent sessions, silent input suppression, final flush; '+('phrase captions.' if settings['liveModel'] in PHRASES else 'progressive captions.'))
