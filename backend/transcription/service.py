import gc
import inspect

def device_settings(settings):
    import torch
    import ctranslate2
    cuda = torch.cuda.is_available() and ctranslate2.get_cuda_device_count() > 0
    device = settings.get('device', 'auto')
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
        raise ValueError(f'{compute} is not supported on {device}. Available: {", ".join(sorted(supported))}.')
    return device, compute

def callback_kwargs(function, callback):
    return {'progress_callback': lambda percent, *args, **kwargs: callback(max(0, min(1, float(percent) / 100)))} if 'progress_callback' in inspect.signature(function).parameters else {}

def release():
    gc.collect()
    import torch
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

def transcribe(audio, settings, model_root, progress):
    from backend.storage.library import inventory
    if not any(m['id']=='transcription:'+settings['model'] and m['installed'] for m in inventory(model_root.parent)):raise ValueError('Download the transcription model in Models first.')
    if settings['model']=='canary-qwen-2.5b':
        from backend.transcription.canary import transcribe as canary
        if settings.get('language') not in (None,'en'):
            raise ValueError('Canary-Qwen supports English only. Select English or Auto, or use a multilingual model.')
        return canary(audio,settings,model_root,progress)
    import whisperx
    device, compute = device_settings(settings)
    progress('loading model', 0.12, f'Loading {settings["model"]} on {device} ({compute}); uncached models will download')
    from backend.runtime.downloads import torch_downloads
    with torch_downloads(lambda p: progress('loading model', .12, f'Downloading model file ? {p:.0%}')):
        model = whisperx.load_model(settings['model'], device, compute_type=compute, language=settings.get('language'), download_root=str(model_root), vad_method=settings.get('vadMethod', 'silero'), vad_options={'vad_onset': settings.get('vadOnset', .5), 'vad_offset': settings.get('vadOffset', .363), 'chunk_size': settings.get('chunkSize', 30)}, asr_options={'beam_size': settings.get('beamSize', 5), 'temperatures': [settings.get('temperature', 0)], 'initial_prompt': settings.get('initialPrompt') or None})
    try:
        progress('transcription', .2, 'Transcribing audio')
        result = model.transcribe(audio, batch_size=settings.get('batchSize', 8), language=settings.get('language'), chunk_size=settings.get('chunkSize', 30), **callback_kwargs(model.transcribe, lambda p: progress('transcription', .2 + .35 * p, 'Transcribing audio')))
        result['runtime'] = {'device': device, 'computeType': compute}
        return result
    finally:
        del model
        release()
