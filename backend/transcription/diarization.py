import inspect
from backend.transcription.service import callback_kwargs, release

def diarize(audio, settings, token, device, progress):
    import os
    from pathlib import Path
    from backend.storage.speaker_models import pipeline_files
    root=Path(os.environ['TRANSCRIBER_DATA'])
    if not pipeline_files(root/'models',settings['diarizationModel']):
        raise ValueError('Download Speaker detection in Models on this computer first. If prompted, re-enter your Hugging Face token in Settings and approve model access. Credentials from another Windows account cannot be reused.')
    from whisperx.diarize import DiarizationPipeline
    params = inspect.signature(DiarizationPipeline).parameters
    auth_key = 'token' if 'token' in params else 'use_auth_token'
    extra={}
    if 'cache_dir' in params:
        import os
        from pathlib import Path
        extra['cache_dir']=str(Path(os.environ['TRANSCRIBER_DATA'])/'models')
    options = {key: settings.get(source) for key, source in [('min_speakers', 'minSpeakers'), ('max_speakers', 'maxSpeakers'), ('num_speakers', 'exactSpeakers')] if settings.get(source) is not None}
    if settings.get('exactSpeakers') is not None:options={'num_speakers':settings['exactSpeakers']}
    def run(target):
        pipeline = DiarizationPipeline(model_name=settings['diarizationModel'], device=target, **{auth_key: token}, **extra)
        try:
            frame = pipeline(audio, **options, **callback_kwargs(pipeline.__call__, lambda p: progress('diarization', .73 + .15 * p, 'Detecting speakers on '+target.upper())))
            return [{'start': float(row.start), 'end': float(row.end), 'speaker': str(row.speaker)} for row in frame.itertuples()]
        finally:
            del pipeline
            release()
    try:
        return run(device)
    except (RuntimeError,OSError) as error:
        if device!='cuda' or settings.get('device','auto')!='auto':raise
        from backend.core.protocol import emit
        emit({'type':'debug','message':'Speaker detection GPU initialization failed; retrying on CPU: '+str(error)})
        progress('diarization',.73,'GPU speaker detection unavailable; using CPU')
        return run('cpu')

def assign(result, turns):
    import pandas as pd
    import whisperx
    if not turns:
        return result
    frame = pd.DataFrame(turns)
    return whisperx.assign_word_speakers(frame, result, fill_nearest=True)
