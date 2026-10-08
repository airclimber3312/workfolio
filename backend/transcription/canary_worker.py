"""Optional NeMo worker, launched with a user-configured Python (not bundled)."""
import json
import os
import sys
from pathlib import Path

output = sys.stdout
sys.stdout = sys.stderr
def emit(event):
    output.write(json.dumps(event,ensure_ascii=False)+'\n');output.flush()

def run(message):
    os.environ['HF_HOME']=message['cache']
    os.environ['HF_HUB_DISABLE_TELEMETRY']='1'
    # This script is shipped standalone; use the Hub's public download hook.
    from huggingface_hub.utils import tqdm as original
    class Progress(original):
        def __init__(self,*args,**kwargs):
            self.bytes=kwargs.get('unit')=='B';self.name=str(kwargs.get('desc') or 'Canary model file');self.received=kwargs.get('initial',0) or 0;self.total=kwargs.get('total');self.last=0
            super().__init__(*args,**kwargs)
        def update(self,n=1):
            import time
            result=super().update(n);self.received+=n
            if self.bytes and time.monotonic()-self.last>.5:
                self.last=time.monotonic();emit({'type':'download','data':{'name':self.name,'received':self.received,'total':self.total,'status':'downloading'}})
            return result
        def close(self):
            if getattr(self,'bytes',False):
                emit({'type':'download','data':{'name':self.name,'received':self.received,'total':self.total,'status':'completed' if self.total is not None and self.received>=self.total else 'interrupted'}});self.bytes=False
            super().close()
    import importlib
    importlib.import_module('huggingface_hub.utils.tqdm').tqdm=Progress
    import torch
    import numpy as np
    import soundfile as sf
    from nemo.collections.speechlm2.models import SALM
    device=message['device']
    if device=='auto': device='cuda' if torch.cuda.is_available() else 'cpu'
    if device=='cuda' and not torch.cuda.is_available(): raise ValueError('CUDA is not available in the Canary-Qwen runtime. Choose CPU or install CUDA PyTorch in that runtime.')
    model=SALM.from_pretrained('nvidia/canary-qwen-2.5b')
    dtype=torch.bfloat16 if device=='cuda' and torch.cuda.is_bf16_supported() else torch.float16 if device=='cuda' else torch.float32
    model=model.to(device=device,dtype=dtype).eval()
    audio=np.load(message['audio'],allow_pickle=False)
    segments=[]
    size=30*16000
    wav=Path(message['audio']).with_suffix('.wav')
    for offset in range(0,len(audio),size):
        chunk=audio[offset:offset+size]
        if float(np.sqrt(np.mean(chunk**2)))>.001:
            sf.write(wav,chunk,16000)
            with torch.inference_mode():
                answer=model.generate(prompts=[[{'role':'user','content':f'Transcribe the following: {model.audio_locator_tag}','audio':[str(wav)]}]],max_new_tokens=512)
            text=model.tokenizer.ids_to_text(answer[0].cpu()).strip()
            if text: segments.append({'start':offset/16000,'end':(offset+len(chunk))/16000,'text':text})
        emit({'type':'progress','fraction':min(1,(offset+len(chunk))/max(1,len(audio)))})
    emit({'type':'result','data':{'segments':segments,'language':'en','runtime':{'device':device,'computeType':str(dtype).replace('torch.','')}}})

if __name__=='__main__':
    try: run(json.loads(sys.stdin.readline()))
    except Exception as error:
        import traceback
        traceback.print_exc();emit({'type':'error','message':str(error)});sys.exit(1)
