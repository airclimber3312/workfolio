"""Stateful online transducer recognition: PCM is consumed once, never window retranscribed."""
import base64
import threading
import re
from pathlib import Path
from huggingface_hub import snapshot_download

MODELS = {
    'zipformer-en': 'sherpa-onnx-streaming-zipformer-en-2023-06-26',
    'zipformer-en-small': 'sherpa-onnx-streaming-zipformer-en-20M-2023-02-17',
    'zipformer-zh-en': 'sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20',
}
_guard = threading.RLock()
_loading = threading.Lock()
_recognizers = {}
_gpu_unavailable = set()
_streams = {}

def readable_text(text):
    if not text.isupper():return text
    text=text.lower()
    text=re.sub(r'(^|[.!?]\s+)([a-z])',lambda m:m[1]+m[2].upper(),text)
    return re.sub(r'\bi\b','I',text)

def model_path(root, name):
    model = MODELS[name]
    return Path(snapshot_download('csukuangfj/' + model, local_dir=str(Path(root) / 'streaming-models' / model), allow_patterns=['*.onnx', 'tokens.txt', '*LICENSE*', 'README*'], ignore_patterns=['*.int8.onnx']))

def start(message, root):
    from backend.environment import configure_libraries
    configure_libraries(message['settings'])
    import sherpa_onnx
    settings = message['settings']
    name = settings.get('liveModel', 'zipformer-en')
    if name not in MODELS:
        raise ValueError('Select a supported streaming model.')
    requested = settings.get('liveDevice', 'auto')
    provider = requested
    warning = None
    if provider == 'auto':
        provider = 'cpu'
        if 'cuda' in sherpa_onnx.__version__:
            import torch
            if torch.cuda.is_available():
                provider = 'cuda'
    if provider == 'cuda' and 'cuda' not in sherpa_onnx.__version__:
        raise ValueError('Live GPU recognition needs the CUDA-enabled sherpa-onnx wheel. Choose CPU or install the CUDA streaming runtime; Whisper CUDA support is separate.')
    key = (name, provider)
    with _loading:
        if requested == 'auto' and name in _gpu_unavailable:
            provider = 'cpu'
            key = (name, provider)
            warning = 'GPU streaming could not initialize. Using CPU for live transcription.'
        if key not in _recognizers:
            try:
                folder = model_path(root, name)
            except Exception as error:
                raise ValueError('Could not download the streaming model. Check internet access and available disk space, then retry; downloaded files will be reused.') from error
            def part(prefix):
                matches = sorted(p for p in folder.glob(prefix + '*.onnx') if '.int8.' not in p.name)
                if not matches:
                    raise ValueError('Streaming model is missing ' + prefix + '. Re-download the model.')
                return str(matches[0])
            def initialize(device):
                return sherpa_onnx.OnlineRecognizer.from_transducer(
                    tokens=str(folder / 'tokens.txt'), encoder=part('encoder'), decoder=part('decoder'), joiner=part('joiner'),
                    num_threads=2, sample_rate=16000, feature_dim=80, decoding_method='modified_beam_search', max_active_paths=4,
                    enable_endpoint_detection=True, rule1_min_trailing_silence=2.4, rule2_min_trailing_silence=1.2,
                    rule3_min_utterance_length=20, provider=device)
            try:
                _recognizers[key] = initialize(provider)
            except RuntimeError as error:
                if provider != 'cuda' or requested != 'auto':
                    raise ValueError('Could not initialize live transcription on ' + provider.upper() + '. The model is downloaded. Check Diagnostics; for a GPU runtime error, choose CPU or Auto in recording settings.') from error
                from backend.protocol import emit
                emit({'type':'debug','message':'Streaming GPU initialization failed; falling back to CPU: ' + str(error)})
                provider = 'cpu'
                key = (name, provider)
                warning = 'GPU streaming could not initialize. Using CPU for live transcription.'
                try:
                    if key not in _recognizers:
                        _recognizers[key] = initialize(provider)
                except RuntimeError as cpu_error:
                    raise ValueError('Could not initialize live transcription on GPU or CPU. The model is downloaded. See Diagnostics for runtime details.') from cpu_error
                _gpu_unavailable.add(name)
        recognizer = _recognizers[key]
        with _guard:
            _streams[message['sessionId']] = {'recognizer':recognizer, 'stream':recognizer.create_stream(), 'samples':0, 'start':0, 'provider':provider, 'has_voice':False}
    return {'provider':provider, 'warning':warning}

def feed(message, final=False):
    import numpy as np
    with _guard:
        state = _streams.get(message['sessionId'])
        if state is None:
            raise ValueError('Streaming session is unavailable. Restart recording.')
        r, stream = state['recognizer'], state['stream']
        audio = np.frombuffer(base64.b64decode(message.get('audio', ''), validate=True), dtype='<f4')
        if len(audio) > 16000 * 2 or not np.isfinite(audio).all():
            raise ValueError('Invalid streaming PCM frame.')
        if len(audio):
            stream.accept_waveform(16000, audio)
            state['samples'] += len(audio)
            # Prevent decoder bias from presenting words for an entirely silent utterance.
            state['has_voice'] = state.get('has_voice',False) or float(np.sqrt(np.mean(audio**2))) > .001
        if final:
            stream.accept_waveform(16000, np.zeros(8000, dtype=np.float32))
            stream.input_finished()
        while r.is_ready(stream):
            r.decode_stream(stream)
        text = readable_text(r.get_result(stream).strip()) if state.get('has_voice',False) else ''
        segments = []
        if final or r.is_endpoint(stream):
            if text:
                segments.append({'start':state['start'], 'end':state['samples']/16000, 'text':text})
            if not final:
                r.reset(stream)
                state['start'] = state['samples']/16000
                state['has_voice'] = False
            text = ''
        if final:
            del _streams[message['sessionId']]
        return {'segments':segments, 'partial':text, 'provider':state['provider']}

def abort(session_id):
    with _guard:
        _streams.pop(session_id, None)
