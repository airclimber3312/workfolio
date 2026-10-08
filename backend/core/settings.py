import math

FORMATS = {'txt', 'json', 'srt', 'vtt', 'tsv', 'csv'}
TRANSCRIPTION_KEYS = ('model', 'device', 'computeType', 'language', 'batchSize', 'beamSize', 'temperature', 'vadMethod', 'vadOnset', 'vadOffset', 'chunkSize', 'initialPrompt')

def validate(settings):
    if not isinstance(settings, dict):
        raise ValueError('Settings must be an object.')
    formats = settings.get('outputFormats', [])
    if not isinstance(settings.get('exportAfterTranscription', False), bool):
        raise ValueError('Invalid file export option.')
    if not isinstance(formats, list) or (settings.get('exportAfterTranscription', False) and not formats) or any(f not in FORMATS for f in formats):
        raise ValueError('Select at least one supported output format.')
    for key, low, high in [('batchSize', 1, 128), ('beamSize', 1, 20), ('temperature', 0, 1), ('vadOnset', 0, 1), ('vadOffset', 0, 1), ('chunkSize', 5, 60)]:
        value = settings.get(key, {'batchSize': 8, 'beamSize': 5, 'chunkSize': 30}.get(key, 0))
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
            raise ValueError(f'Invalid {key}.')
    if settings.get('device', 'auto') not in ('auto', 'cpu', 'cuda'):
        raise ValueError('Invalid device.')
    if settings.get('wordTimestamps') and not settings.get('align'):
        raise ValueError('Word timestamps require alignment.')
    for key in ('minSpeakers', 'maxSpeakers', 'exactSpeakers'):
        value = settings.get(key)
        if value is not None and (type(value) is not int or not 1 <= value <= 100):
            raise ValueError('Speaker counts must be between 1 and 100.')
    if settings.get('minSpeakers') and settings.get('maxSpeakers') and settings['minSpeakers'] > settings['maxSpeakers']:
        raise ValueError('Minimum speakers cannot exceed maximum speakers.')
    return settings
