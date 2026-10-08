import inspect
from backend.transcription.service import callback_kwargs, release

def diarize(audio, settings, token, device, progress):
    if not token:
        raise ValueError('A Hugging Face token is required for speaker detection. Save it in Settings.')
    from whisperx.diarize import DiarizationPipeline
    params = inspect.signature(DiarizationPipeline).parameters
    auth_key = 'token' if 'token' in params else 'use_auth_token'
    extra={}
    if 'cache_dir' in params:
        import os
        from pathlib import Path
        extra['cache_dir']=str(Path(os.environ['TRANSCRIBER_DATA'])/'models')
    pipeline = DiarizationPipeline(model_name=settings['diarizationModel'], device=device, **{auth_key: token}, **extra)
    options = {key: settings.get(source) for key, source in [('min_speakers', 'minSpeakers'), ('max_speakers', 'maxSpeakers'), ('num_speakers', 'exactSpeakers')] if settings.get(source) is not None}
    try:
        frame = pipeline(audio, **options, **callback_kwargs(pipeline.__call__, lambda p: progress('diarization', .73 + .15 * p, 'Detecting speakers')))
        return [{'start': float(row.start), 'end': float(row.end), 'speaker': str(row.speaker)} for row in frame.itertuples()]
    finally:
        del pipeline
        release()

def assign(result, turns):
    import pandas as pd
    import whisperx
    if not turns:
        return result
    frame = pd.DataFrame(turns)
    return whisperx.assign_word_speakers(frame, result, fill_nearest=True)
