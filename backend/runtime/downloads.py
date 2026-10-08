"""Bounded, resumable TorchHub downloads with GUI progress callbacks."""
import hashlib
import os
import time
from contextlib import contextmanager
from pathlib import Path

def download(url, destination, hash_prefix=None, report=lambda fraction: None):
    from filelock import FileLock
    target=Path(destination)
    target.parent.mkdir(parents=True,exist_ok=True)
    with FileLock(str(target)+'.download.lock',timeout=300):
        if target.is_file():
            report(1)
            return
        _download(url,target,hash_prefix,report)

def _download(url, target, hash_prefix, report):
    import requests
    partial=target.with_name(target.name+'.download.partial')
    last_error=None
    for attempt in range(5):
        offset=partial.stat().st_size if partial.exists() else 0
        try:
            with requests.get(url,headers={'Range':f'bytes={offset}-'} if offset else {},stream=True,timeout=(15,30)) as response:
                if response.status_code==416:
                    partial.unlink(missing_ok=True)
                    continue
                response.raise_for_status()
                if offset and response.status_code==206 and not response.headers.get('Content-Range','').startswith(f'bytes {offset}-'):
                    partial.unlink(missing_ok=True)
                    raise IOError('Model download returned an invalid resume range.')
                if offset and response.status_code!=206:
                    offset=0
                total=offset+int(response.headers.get('Content-Length',0))
                received=offset
                from backend.runtime.download_progress import report_direct
                report_direct(target.name,received,total)
                last_report=0
                with partial.open('ab' if offset else 'wb') as handle:
                    for block in response.iter_content(1024*256):
                        if not block:continue
                        handle.write(block);received+=len(block)
                        if total and time.monotonic()-last_report>.5:
                            report(min(1,received/total));report_direct(target.name,received,total);last_report=time.monotonic()
                    handle.flush();os.fsync(handle.fileno())
                if total and received!=total:
                    raise IOError('Model download was incomplete.')
            if hash_prefix:
                digest=hashlib.sha256()
                with partial.open('rb') as handle:
                    for block in iter(lambda:handle.read(1024*1024),b''):digest.update(block)
                if not digest.hexdigest().startswith(hash_prefix):
                    partial.unlink(missing_ok=True)
                    raise IOError('Model download checksum did not match.')
            os.replace(partial,target);report(1);report_direct(target.name,received,total,'completed')
            return
        except (requests.RequestException,IOError) as error:
            last_error=error
            if attempt<4:time.sleep(min(2**attempt,8))
    from backend.runtime.download_progress import report_direct
    report_direct(target.name,partial.stat().st_size if partial.exists() else 0,None,'interrupted')
    raise IOError('Model download failed after retries. Check your network and retry; earlier transcription stages remain cached.') from last_error

@contextmanager
def torch_downloads(report):
    import torch.hub
    original=torch.hub.download_url_to_file
    torch.hub.download_url_to_file=lambda url,dst,hash_prefix=None,progress=True:download(url,dst,hash_prefix,report)
    try:yield
    finally:torch.hub.download_url_to_file=original
