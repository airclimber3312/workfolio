"""Probe the NVIDIA driver independently from each inference runtime."""
import ctypes
import os
import shutil
import subprocess
from pathlib import Path


def _nvidia_smi():
    found = shutil.which('nvidia-smi')
    if found:
        return found
    if os.name == 'nt':
        path = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32' / 'nvidia-smi.exe'
        if path.is_file():
            return str(path)
    return 'nvidia-smi'


def hardware_info():
    try:
        from backend.media.ffmpeg import CREATE_NO_WINDOW
        result=subprocess.run([_nvidia_smi(),'--query-gpu=name,driver_version,memory.total,memory.free','--format=csv,noheader,nounits'],capture_output=True,text=True,timeout=5,creationflags=CREATE_NO_WINDOW)
        if result.returncode:return None
        name,driver,total,free=[part.strip() for part in result.stdout.splitlines()[0].split(',',3)]
        return {'name':name,'driver':driver,'total':int(total)*1024**2,'free':int(free)*1024**2}
    except (OSError,ValueError,IndexError,subprocess.TimeoutExpired):
        return None


def driver_available():
    try:
        library = ctypes.WinDLL('nvcuda.dll') if os.name == 'nt' else ctypes.CDLL('libcuda.so.1')
        count = ctypes.c_int()
        return library.cuInit(0) == 0 and library.cuDeviceGetCount(ctypes.byref(count)) == 0 and count.value > 0
    except (OSError, AttributeError):
        return False


def torch_device(requested='auto'):
    import torch
    if requested == 'cpu':
        return 'cpu'
    if torch.cuda.is_available():
        return 'cuda'
    if requested == 'cuda':
        raise ValueError('CUDA is not available to PyTorch. Use Auto for CPU fallback; check whether this build includes CUDA-enabled PyTorch and whether the NVIDIA driver supports it.')
    return 'cpu'
