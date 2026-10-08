"""Run optional NeMo in a separate interpreter so its dependencies cannot replace WhisperX."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from backend.media.ffmpeg import CREATE_NO_WINDOW

def interpreter(settings):
    configured = settings.get('canaryPythonPath','')
    if configured:
        path = Path(configured).expanduser()
    else:
        path = Path(__file__).resolve().parent.parent.parent/'.venv-canary'/('Scripts/python.exe' if os.name=='nt' else 'bin/python')
    if not path.is_file():
        raise ValueError('Canary-Qwen needs a separate NeMo runtime. Install the optional runtime using docs/speech-models.md, then set its Python executable under Settings > Canary-Qwen runtime and test it.')
    return str(path.resolve())

def check(settings):
    try:
        python = interpreter(settings)
        child = subprocess.run([python,'-c','from nemo.collections.speechlm2.models import SALM; import torch; print("NeMo SALM ready; CUDA="+str(torch.cuda.is_available()))'],capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=60,creationflags=CREATE_NO_WINDOW)
        if child.returncode:
            return {'version':None,'working':False,'error':'NeMo SALM import failed: '+child.stderr[-1500:]}
        return {'version':child.stdout.strip().splitlines()[-1],'working':True}
    except Exception as error:
        return {'version':None,'working':False,'error':str(error)}

def transcribe(audio, settings, model_root, progress):
    import numpy as np
    from backend.core.protocol import emit
    python = interpreter(settings)
    script = Path(__file__).with_name('canary_worker.py')
    if getattr(sys,'frozen',False):
        script = Path(sys._MEIPASS)/'backend'/'transcription'/'canary_worker.py'
    progress('loading model',.12,'Loading Canary-Qwen 2.5B in the separate NeMo runtime; first use downloads model weights')
    with tempfile.TemporaryDirectory(prefix='canary-',dir=model_root) as directory:
        pcm = Path(directory)/'audio.npy'
        np.save(pcm,audio)
        payload = {'audio':str(pcm),'device':settings.get('device','auto'),'cache':str(model_root/'canary'),'jobId':None}
        child = subprocess.Popen([python,'-u',str(script)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',errors='replace',creationflags=CREATE_NO_WINDOW)
        import threading
        errors = []
        def stderr():
            for line in child.stderr:
                errors.append(line)
                if len(errors)>30: errors.pop(0)
                emit({'type':'debug','message':line.strip()})
        thread = threading.Thread(target=stderr,daemon=True)
        thread.start()
        result = None
        try:
            child.stdin.write(json.dumps(payload)+'\n');child.stdin.close()
            for line in child.stdout:
                try: event = json.loads(line)
                except ValueError: continue
                if event.get('type')=='result': result = event['data']
                elif event.get('type')=='download':
                    from backend.runtime.download_progress import report_direct
                    data=event['data'];report_direct(data['name'],data['received'],data.get('total'),data['status'])
                elif event.get('type')=='progress':
                    progress('transcription',.2+.35*event['fraction'],'Transcribing with Canary-Qwen')
                elif event.get('type')=='error': raise ValueError(event['message'])
            code=child.wait();thread.join(timeout=2)
            if code or result is None:
                raise ValueError('Canary-Qwen runtime failed. Test the NeMo runtime in Settings. '+''.join(errors)[-1500:])
            return result
        finally:
            if child.poll() is None: child.kill();child.wait()
