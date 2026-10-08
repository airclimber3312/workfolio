"""Forward real Hugging Face file transfer progress to the desktop UI."""
import hashlib
import importlib
import os
import time
from backend.core.protocol import emit
_job_id=None

def enable(job_id=None):
    global _job_id
    _job_id=job_id
    module=importlib.import_module('huggingface_hub.utils.tqdm')
    original=module.tqdm
    if getattr(original,'_workfolio_progress',False):return
    class Progress(original):
        _workfolio_progress=True
        def __init__(self,*args,**kwargs):
            self._bytes=kwargs.get('unit')=='B'
            self._received=kwargs.get('initial',0) or 0
            self._size=kwargs.get('total')
            self._name=str(kwargs.get('desc') or 'Model file')[:180]
            self._id=hashlib.sha256((str(os.getpid())+self._name).encode()).hexdigest()[:24]
            self._last=0
            super().__init__(*args,**kwargs)
            if self._bytes:self.report('downloading')
        def report(self,status):
            emit({'type':'download','jobId':_job_id,'data':{'id':self._id,'name':self._name,'received':self._received,'total':self._size,'status':status}})
        def update(self,n=1):
            result=super().update(n)
            self._received+=n
            if self._bytes and time.monotonic()-self._last>.25:
                self._last=time.monotonic();self.report('downloading')
            return result
        def __exit__(self,exc_type,exc_value,traceback):
            self._failed=exc_type is not None
            return super().__exit__(exc_type,exc_value,traceback)
        def close(self):
            if getattr(self,'_bytes',False):
                self.report('completed' if not getattr(self,'_failed',False) and (self._size is None or self._received>=self._size) else 'interrupted')
                self._bytes=False
            super().close()
    module.tqdm=Progress

def report_direct(name,received,total,status='downloading',unit='bytes'):
    ident=hashlib.sha256((str(os.getpid())+str(name)).encode()).hexdigest()[:24]
    emit({'type':'download','jobId':_job_id,'data':{'id':ident,'name':str(name),'received':received,'total':total,'status':status,'unit':unit}})
