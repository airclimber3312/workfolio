import importlib
import importlib.metadata
import os
import subprocess
import sys
import threading
from backend.media.ffmpeg import executable, CREATE_NO_WINDOW
from backend.core.errors import friendly_error

_check_lock = threading.Lock()


def gpu_fixes(result):
    if not result['nvidiaDetected']:
        return ['No usable NVIDIA driver was detected. Install the NVIDIA display driver if this computer has an NVIDIA GPU.']
    fixes = []
    runtimes = result['cudaRuntimes']
    if not runtimes['torch'] and result['packages']['torch']['working']:
        if result.get('cudaVersion') is None:
            fixes.append('PyTorch is a CPU-only build. Install the matching CUDA-enabled PyTorch wheel and rebuild the packaged backend to use the GPU for speaker detection, alignment and local AI. A newer NVIDIA driver alone cannot add CUDA to a CPU-only wheel.')
        else:
            fixes.append('PyTorch includes CUDA but cannot initialize this GPU. Check its reported error and the NVIDIA driver compatibility for the bundled CUDA runtime.')
    if not runtimes['transcription']:
        fixes.append('File transcription cannot initialize CTranslate2 CUDA. Check its package error and CUDA/cuDNN libraries; Auto will use CPU for file transcription.')
    if not runtimes['live'] and result['packages']['sherpa-onnx']['working']:
        fixes.append('Live captions use a CPU-only sherpa-onnx wheel. Install its CUDA-enabled wheel and rebuild the packaged backend to enable GPU live captions.')
    return fixes

def check(settings):
    # Concurrent imports of Torch/WhisperX native libraries can deadlock.
    with _check_lock:
        return _check(settings)

def _check(settings):
    from backend.runtime.environment import configure_libraries
    configure_libraries(settings)
    result = {'python': sys.version.split()[0], 'ffmpeg': {'path': None}, 'packages': {}, 'cuda': False, 'computeTypes': {}, 'models': [], 'languages': {}, 'fixes': []}
    from backend.runtime.gpu import driver_available,hardware_info
    hardware=hardware_info()
    result['nvidiaDetected']=bool(hardware) or driver_available()
    if hardware:
        result['gpu']={key:hardware[key] for key in ('name','total','free')}
        result['nvidiaDriver']=hardware['driver']
    result['cudaRuntimes']={'torch':False,'transcription':False,'live':False}
    try:
        path = executable('ffmpeg', settings.get('ffmpegPath', ''))
        version = subprocess.run([path, '-version'], capture_output=True, timeout=10, creationflags=CREATE_NO_WINDOW).stdout.decode(errors='replace').splitlines()[0]
        executable('ffprobe', settings.get('ffmpegPath', ''))
        result['ffmpeg'] = {'path': path, 'version': version}
    except Exception as error:
        result['fixes'].append(friendly_error(error))
    for package, module in [('torch', 'torch'), ('whisperx', 'whisperx'), ('torchcodec', 'torchcodec'), ('pyannote.audio', 'pyannote.audio'), ('ctranslate2', 'ctranslate2'), ('sherpa-onnx', 'sherpa_onnx')]:
        item = {'version': None, 'working': False}
        try:
            item['version'] = importlib.metadata.version(package)
            imported = importlib.import_module(module)
            if package == 'whisperx':
                for service in ('whisperx.asr','whisperx.alignment','whisperx.diarize'):
                    importlib.import_module(service)
            item['working'] = True
            if package == 'torch':
                result['cuda'] = imported.cuda.is_available()
                result['cudaRuntimes']['torch']=result['cuda']
                result['cudaVersion'] = imported.version.cuda
                if result['cuda']:
                    try:
                        free, total = imported.cuda.mem_get_info()
                        result['gpu'] = {'name': imported.cuda.get_device_name(0), 'total': total, 'free': free}
                    except (RuntimeError, OSError):
                        pass
            if package == 'ctranslate2':
                result['computeTypes']['cpu'] = sorted(imported.get_supported_compute_types('cpu'))
                if imported.get_cuda_device_count():
                    result['computeTypes']['cuda'] = sorted(imported.get_supported_compute_types('cuda'))
                    result['cudaRuntimes']['transcription']=True
            if package=='sherpa-onnx':
                result['cudaRuntimes']['live']='cuda' in imported.__version__ and result['nvidiaDetected']
        except Exception as error:
            if package=='torch':
                result['cuda']=False
                result['cudaRuntimes']['torch']=False
            item['error'] = friendly_error(error)
            result['fixes'].append(f'{package}: {item["error"]}')
        result['packages'][package] = item
    result['fixes'].extend(gpu_fixes(result))
    try:
        from faster_whisper.utils import available_models
        from faster_whisper.tokenizer import _LANGUAGE_CODES
        result['models'] = available_models()
        result['languages'] = {code: code for code in _LANGUAGE_CODES}
        try:
            from transformers.models.whisper.tokenization_whisper import LANGUAGES
            result['languages'] = dict(LANGUAGES)
        except ImportError:
            pass
    except ImportError:
        result['models'] = ['tiny', 'base', 'small', 'medium', 'large-v2', 'large-v3', 'large-v3-turbo']
    if settings.get('canaryPythonPath'):
        from backend.transcription.canary import check as check_canary
        result['packages']['Canary-Qwen runtime'] = check_canary(settings)
    return result

def test_token(token, model):
    if not token:
        raise ValueError('Save a Hugging Face token first.')
    from huggingface_hub import HfApi, hf_hub_url, get_hf_file_metadata
    HfApi(token=token).whoami()
    get_hf_file_metadata(hf_hub_url(model, 'config.yaml'), token=token)
    return {'configured': True, 'message': 'Token is valid and the selected diarization model is accessible.'}
