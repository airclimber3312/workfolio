import copy
import os
import traceback
from pathlib import Path
from backend.storage.cache import Cache, cache_key, digest
from backend.core.errors import friendly_error, redact
from backend.core.protocol import emit, add_secret
from backend.core.settings import validate

def run(message):
    action = message['type']
    settings = validate(message['settings'])
    job_id = message['jobId']
    token = message.get('token')
    add_secret(token)
    root = Path(os.environ['TRANSCRIBER_DATA'])
    model_root = root / 'models'
    key = message.get('cacheKey') or cache_key(message['inputFile'], settings)
    cache = Cache(root / 'cache', key)

    def progress(stage, value, text):
        emit({'type': 'progress', 'jobId': job_id, 'stage': stage, 'progress': value, 'message': text, 'cacheKey': key, 'device': getattr(progress,'runtime_device',None)})

    def detect_speakers(result, audio, action, device):
        from backend.transcription.diarization import diarize, assign
        progress('diarization', .73, 'Detecting speakers')
        signature = digest({k: settings.get(k) for k in ('diarizationModel', 'minSpeakers', 'maxSpeakers', 'exactSpeakers')})
        cached = cache.read('diarization')
        turns = cached['turns'] if action != 'retryDiarization' and cached and cached.get('signature') == signature else diarize(audio, settings, token, device, progress)
        cache.write('diarization', {'signature': signature, 'turns': turns})
        progress('assigning speakers', .89, 'Assigning speakers to transcript')
        return assign(result, turns)

    def speaker_labels(segments):
        speakers = sorted({segment['speaker'] for segment in segments if segment.get('speaker')})
        return {speaker: f'Speaker {index + 1}' for index, speaker in enumerate(speakers)}

    try:
        progress('preparing', .01, 'Preparing job')
        if action != 'export':
            # Workers never download implicitly. Explicit downloads run in the supervisor.
            os.environ['HF_HUB_OFFLINE'] = '1'
            os.environ['TRANSFORMERS_OFFLINE'] = '1'
            from huggingface_hub import constants
            constants.HF_HUB_OFFLINE = True
            from backend.runtime.download_progress import enable
            enable(job_id)
            if settings.get('device') == 'cpu':
                os.environ['CUDA_VISIBLE_DEVICES'] = '-1'
            from backend.runtime.environment import configure_libraries
            configure_libraries(settings)
            model_root.mkdir(parents=True, exist_ok=True)
        if action == 'export':
            final = cache.read('final')
            if not final:
                raise FileNotFoundError('No saved transcript is available to export.')
        elif action == 'retryDiarization' and (final := cache.read('final')):
            from backend.media.ffmpeg import load_audio
            from backend.runtime.gpu import torch_device
            progress('extracting/loading audio', .05, 'Decoding audio with FFmpeg')
            audio = load_audio(message['inputFile'], settings.get('ffmpegPath', ''))
            candidate = copy.deepcopy(final)
            for segment in candidate['segments']:
                segment.pop('speaker', None)
                for word in segment.get('words', []):
                    word.pop('speaker', None)
            device = torch_device(settings.get('device', 'auto'))
            updated = detect_speakers(candidate, audio, action, device)
            final = {**updated, 'speakers': speaker_labels(updated['segments']), 'settings': settings}
            cache.write('final', final)
        else:
            from backend.media.ffmpeg import probe, load_audio
            from backend.transcription.service import transcribe, device_settings
            from backend.transcription.alignment import align
            progress('probing media', .02, 'Inspecting media')
            media = probe(message['inputFile'], settings.get('ffmpegPath', ''))
            cache.write('metadata', {'media': media, 'settings': settings})
            transcription = cache.read('transcription')
            aligned = cache.read('aligned')
            if action == 'retryDiarization' and not (transcription or aligned):
                raise FileNotFoundError('Intermediate results were cleared. Enable Keep intermediate results before retrying diarization.')
            audio = None
            if not transcription or settings.get('align') and not aligned or settings.get('diarize'):
                progress('extracting/loading audio', .05, 'Decoding audio with FFmpeg')
                audio = load_audio(message['inputFile'], settings.get('ffmpegPath', ''))
            if not transcription:
                transcription = transcribe(audio, settings, model_root, progress)
                cache.write('transcription', transcription)
            else:
                progress('transcription', .55, 'Reusing cached transcription')
            from backend.runtime.gpu import torch_device
            device = torch_device(settings.get('device', 'auto')) if settings.get('align') or settings.get('diarize') else 'cpu'
            if settings.get('align'):
                if not aligned:
                    progress('alignment', .55, 'Aligning words')
                    try:
                        aligned = align(transcription, audio, device, model_root, progress)
                    except (RuntimeError,OSError):
                        if device!='cuda' or settings.get('device','auto')!='auto':raise
                        device='cpu'
                        progress('alignment',.55,'GPU alignment unavailable; retrying on CPU')
                        aligned = align(transcription, audio, device, model_root, progress)
                    cache.write('aligned', aligned)
                result = copy.deepcopy(aligned)
            else:
                result = copy.deepcopy(transcription)
            if settings.get('diarize'):
                result = detect_speakers(result, audio, action, device)
            if not settings.get('wordTimestamps'):
                for segment in result['segments']:
                    segment.pop('words', None)
            for segment in result['segments']:
                scores = [word['score'] for word in segment.get('words', []) if 'score' in word]
                if scores:
                    segment['confidence'] = sum(scores) / len(scores)
            final = {'file': media['path'], 'duration': media['duration'], 'language': result.get('language', transcription.get('language')), 'model': settings['model'], 'runtime': transcription.get('runtime', {}), 'segments': result['segments'], 'speakers': speaker_labels(result['segments']), 'settings': settings}
            cache.write('final', final)
        files = []
        if action == 'export' or settings.get('exportAfterTranscription', False):
            if not settings.get('outputFormats'):
                raise ValueError('Select at least one supported output format.')
            progress('exporting', .94, 'Writing selected output formats')
            from backend.transcription.exporters import export_all
            files = export_all(final, settings, settings['outputDirectory'])
        if action != 'export' and not settings.get('keepIntermediate', True):
            cache.prune_intermediates()
        emit({'type': 'complete', 'jobId': job_id, 'progress': 1, 'stage': 'complete', 'message': 'Transcript ready', 'outputs': files, 'cacheKey': key})
    except Exception as error:
        emit({'type': 'error', 'jobId': job_id, 'message': friendly_error(error), 'details': redact(traceback.format_exc(), [token]), 'cacheKey': key})
