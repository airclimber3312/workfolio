import gc
import inspect

def device_settings(settings):
    import ctranslate2
    device = settings.get('device', 'auto')
    cuda = False
    if device != 'cpu':
        try:
            cuda = ctranslate2.get_cuda_device_count() > 0
            if cuda:
                ctranslate2.get_supported_compute_types('cuda')
        except (RuntimeError, ValueError):
            cuda = False
    if device == 'auto':
        device = 'cuda' if cuda else 'cpu'
    if device == 'cuda' and not cuda:
        raise ValueError('CUDA is not available.')
    supported = ctranslate2.get_supported_compute_types(device)
    compute = settings.get('computeType', 'auto')
    if compute == 'auto':
        preferred = 'float16' if device == 'cuda' else 'int8'
        compute = preferred if preferred in supported else 'float32'
    if compute not in supported:
        if settings.get('device','auto')=='auto':
            preferred='float16' if device=='cuda' else 'int8'
            compute=preferred if preferred in supported else 'float32'
    if compute not in supported:
        raise ValueError(f'{compute} is not supported on {device}. Available: {", ".join(sorted(supported))}.')
    return device, compute

def callback_kwargs(function, callback):
    return {'progress_callback': lambda percent, *args, **kwargs: callback(max(0, min(1, float(percent) / 100)))} if 'progress_callback' in inspect.signature(function).parameters else {}

def release():
    gc.collect()
    import torch
    try:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except RuntimeError:
        pass

def transcribe(audio, settings, model_root, progress):
    from backend.storage.library import inventory
    if not any(m['id']=='transcription:'+settings['model'] and m['installed'] for m in inventory(model_root.parent,settings)):raise ValueError('Download or repair the transcription model in Models first; required voice detection, alignment and speaker support must be complete before inference.')
    if settings['model']=='canary-qwen-2.5b':
        from backend.transcription.canary import transcribe as canary
        if settings.get('language') not in (None,'en'):
            raise ValueError('Canary-Qwen supports English only. Select English or Auto, or use a multilingual model.')
        return canary(audio,settings,model_root,progress)
    import whisperx
    device, compute = device_settings(settings)
    progress.runtime_device=device
    progress('loading model', 0.12, f'Loading cached {settings["model"]} on {device} ({compute})')
    from backend.runtime.downloads import torch_downloads
    from backend.storage.support import local_silero
    vad = local_silero(model_root.parent,settings,progress) if settings.get('vadMethod','silero')=='silero' else None
    if vad is None:raise ValueError('Select Silero voice detection in Settings and download Voice detection support in Models.')
    from huggingface_hub import snapshot_download
    from backend.storage.models import repositories
    local_model=snapshot_download(repositories()[settings['model']],cache_dir=str(model_root),local_files_only=True)
    with torch_downloads(lambda p: progress('loading model', .12, f'Downloading model file ? {p:.0%}')):
        def load(target,precision):
            return whisperx.load_model(local_model, target, vad_model=vad, compute_type=precision, local_files_only=True, language=settings.get('language'), download_root=str(model_root), vad_method=settings.get('vadMethod', 'silero'), vad_options={'vad_onset': settings.get('vadOnset', .5), 'vad_offset': settings.get('vadOffset', .363), 'chunk_size': settings.get('chunkSize', 30)}, asr_options={'beam_size': settings.get('beamSize', 5), 'temperatures': [settings.get('temperature', 0)], 'initial_prompt': settings.get('initialPrompt') or None})
        try:
            model=load(device,compute)
        except (RuntimeError,OSError):
            if device!='cuda' or settings.get('device','auto')!='auto':raise
            device,compute=device_settings({**settings,'device':'cpu','computeType':'auto'})
            progress.runtime_device=device
            progress('loading model',.12,'GPU runtime unavailable; loading cached model on CPU')
            model=load(device,compute)
    try:
        progress('transcription', .2, 'Transcribing audio')
        def decode(engine):
            progress('transcription',.2,f'Decoding on {device} ({compute}), batch size {settings.get("batchSize",8)}; first result includes voice/language detection')
            return engine.transcribe(audio, batch_size=settings.get('batchSize', 8), language=settings.get('language'), chunk_size=settings.get('chunkSize', 30), **callback_kwargs(engine.transcribe, lambda p: progress('transcription', .2 + .35 * p, 'Transcribing audio')))
        try:
            result=decode(model)
        except (RuntimeError,OSError):
            if device!='cuda' or settings.get('device','auto')!='auto':raise
            previous=model
            model=None
            del previous
            release()
            device,compute=device_settings({**settings,'device':'cpu','computeType':'auto'})
            progress.runtime_device=device
            progress('transcription',.2,'GPU decoding unavailable; retrying cached model on CPU')
            model=load(device,compute)
            result=decode(model)
        result['runtime'] = {'device': device, 'computeType': compute}
        return result
    finally:
        if model is not None:del model
        release()
