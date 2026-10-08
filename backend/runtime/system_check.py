import importlib
import importlib.metadata
import os
import subprocess
import sys
import threading
from backend.media.ffmpeg import executable, CREATE_NO_WINDOW
from backend.core.errors import friendly_error

_check_lock = threading.Lock()

def check(settings):
    # Concurrent imports of Torch/WhisperX native libraries can deadlock.
    with _check_lock:
        return _check(settings)

def _check(settings):
    from backend.runtime.environment import configure_libraries
    configure_libraries(settings)
    result = {'python': sys.version.split()[0], 'ffmpeg': {'path': None}, 'packages': {}, 'cuda': False, 'computeTypes': {}, 'models': [], 'languages': {}, 'fixes': []}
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
                result['cudaVersion'] = imported.version.cuda
                if result['cuda']:
                    free, total = imported.cuda.mem_get_info()
                    result['gpu'] = {'name': imported.cuda.get_device_name(0), 'total': total, 'free': free}
            if package == 'ctranslate2':
                result['computeTypes']['cpu'] = sorted(imported.get_supported_compute_types('cpu'))
                if imported.get_cuda_device_count():
                    result['computeTypes']['cuda'] = sorted(imported.get_supported_compute_types('cuda'))
        except Exception as error:
            item['error'] = friendly_error(error)
            result['fixes'].append(f'{package}: {item["error"]}')
        result['packages'][package] = item
    if not result['cuda']:
        result['fixes'].append('CUDA is not available. Auto will use CPU. For NVIDIA acceleration, install a compatible CUDA-enabled PyTorch build and the required CTranslate2 CUDA libraries; see README.')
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
