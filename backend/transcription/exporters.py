import copy
import csv
import io
import json
import math
import os
import re
import tempfile
import textwrap
from datetime import datetime
from pathlib import Path
from backend.core.settings import FORMATS

def timestamp(seconds, precision=3, separator='.'):
    scale = 10 ** precision
    ticks = round(max(0, float(seconds)) * scale)
    hours, rem = divmod(ticks, 3600 * scale)
    minutes, rem = divmod(rem, 60 * scale)
    sec, frac = divmod(rem, scale)
    return f'{hours:02d}:{minutes:02d}:{sec:02d}' + (f'{separator}{frac:0{precision}d}' if precision else '')

def filename(template, transcript):
    replacements = {'filename': Path(transcript['file']).stem, 'date': datetime.now().strftime('%Y-%m-%d'), 'language': transcript.get('language') or 'unknown', 'model': transcript.get('model', 'unknown')}
    name = re.sub(r'\{([^{}]+)\}', lambda m: str(replacements.get(m[1], m[1])), template)
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip(' .')[:180].rstrip(' .') or 'transcript'
    if re.match(r'^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)', name, re.I):
        name = '_' + name
    return name

def speaker_name(segment, transcript):
    raw = segment.get('speaker', '')
    return transcript.get('speakers', {}).get(raw, raw)

def merge_segments(segments):
    output = []
    for segment in segments:
        if output and segment.get('speaker') == output[-1].get('speaker'):
            output[-1]['text'] += ' ' + segment['text'].strip()
            output[-1]['end'] = segment['end']
            output[-1]['words'] = output[-1].get('words', []) + segment.get('words', [])
        else:
            output.append(copy.deepcopy(segment))
    return output

def text_export(transcript, settings):
    opts = settings.get('txt', {})
    segments = merge_segments(transcript['segments']) if opts.get('merge') else transcript['segments']
    blocks = []
    for segment in segments:
        parts = []
        if opts.get('timestamps', True) and opts.get('style', 'timestamped') == 'timestamped':
            parts.append('[' + timestamp(segment['start'], opts.get('precision', 3)) + ']')
        if opts.get('speakers', True) and speaker_name(segment, transcript):
            parts.append(speaker_name(segment, transcript) + ':')
        prefix = ' '.join(parts)
        if opts.get('style') == 'conversation':
            blocks.append((prefix + ' ' + segment['text'].strip()).strip())
        else:
            blocks.append((prefix + '\n' if prefix else '') + segment['text'].strip())
    return '\n\n'.join(blocks) + '\n'

def subtitle_cues(transcript, settings):
    opts = settings.get('subtitles', {})
    limit, duration = opts.get('maxChars', 42), opts.get('maxDuration', 7)
    segments = merge_segments(transcript['segments']) if opts.get('behavior') == 'merge' else transcript['segments']
    for segment in segments:
        start, end = segment['start'], segment['end']
        if not segment['text'].strip():
            continue
        prefix = speaker_name(segment, transcript) + ': ' if opts.get('speakers', True) and speaker_name(segment, transcript) else ''
        if opts.get('behavior') == 'preserve':
            yield start, end, '\n'.join(textwrap.wrap(prefix + segment['text'].strip(), limit))
            continue
        # Prefer real aligned word boundaries. Edited/non-aligned segments use proportional cue timing.
        words = segment.get('words', [])
        usable = bool(words) and all('start' in w and 'end' in w for w in words)
        if usable:
            group = []
            for word in words:
                candidate = ' '.join(str(w.get('word', '')).strip() for w in group + [word])
                if group and (len(prefix + candidate) > limit * 2 or word['end'] - group[0]['start'] > duration):
                    yield group[0]['start'], group[-1]['end'], '\n'.join(textwrap.wrap(prefix + ' '.join(w.get('word', '').strip() for w in group), limit))
                    group = []
                group.append(word)
            if group:
                yield group[0]['start'], group[-1]['end'], '\n'.join(textwrap.wrap(prefix + ' '.join(w.get('word', '').strip() for w in group), limit))
        else:
            text = segment['text'].strip()
            count = max(1, math.ceil((end - start) / duration), math.ceil((len(text) + len(prefix)) / (limit * 2)))
            tokens = text.split()
            count = min(count, len(tokens))
            for i in range(count):
                a, b = round(i * len(tokens) / count), round((i + 1) * len(tokens) / count)
                yield start + (end - start) * a / len(tokens), start + (end - start) * b / len(tokens), '\n'.join(textwrap.wrap(prefix + ' '.join(tokens[a:b]), limit))

def subtitle_export(transcript, settings, vtt=False):
    opts = settings.get('subtitles', {})
    # VTT syntax requires three fractional digits. Precision controls rounding,
    # while serialized timestamps remain compliant with the caption format.
    precision = 3
    separator = '.' if vtt else ','
    blocks = ['WEBVTT\n'] if vtt else []
    for index, (start, end, text) in enumerate(subtitle_cues(transcript, settings), 1):
        if vtt:
            start,end=round(start,opts.get('precision',3)),round(end,opts.get('precision',3))
            end=max(end,start+.001)
        # Escape markup and arrow text rather than allowing subtitle tag injection.
        text = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
        blocks.append(f'{index}\n{timestamp(start, precision, separator)} --> {timestamp(end, precision, separator)}\n{text}')
    return '\n\n'.join(blocks) + '\n'

def json_export(transcript, settings):
    data = copy.deepcopy(transcript)
    opts = settings.get('json', {})
    for segment in data['segments']:
        if opts.get('names', True):
            segment['speakerName'] = speaker_name(segment, transcript)
        if not opts.get('words', True):
            segment.pop('words', None)
        if not opts.get('rawSpeakers', True):
            segment.pop('speaker', None)
        if not opts.get('confidence', True):
            for key in ('confidence', 'avg_logprob'):
                segment.pop(key, None)
        for word in segment.get('words', []):
            if opts.get('names', True):
                word['speakerName'] = speaker_name(word, transcript)
            if not opts.get('rawSpeakers', True):
                word.pop('speaker', None)
            if not opts.get('confidence', True):
                word.pop('score', None)
    data['speakers'] = [
        {**({'id':raw} if opts.get('rawSpeakers',True) else {}), **({'name':name} if opts.get('names',True) else {})}
        for raw,name in data.get('speakers',{}).items()
    ] if opts.get('rawSpeakers',True) or opts.get('names',True) else []
    if not opts.get('language', True):
        data.pop('language', None)
    if not opts.get('model', True):
        data.pop('model', None)
        data.pop('runtime', None)
    if not opts.get('settings', True):
        data.pop('settings', None)
    return json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n'

def table_export(transcript, settings, delimiter):
    columns = settings.get('columns', ['start', 'end', 'speakerName', 'text'])
    allowed = {'start', 'end', 'speaker', 'speakerName', 'text', 'confidence', 'language'}
    if not columns or any(column not in allowed for column in columns):
        raise ValueError('Select supported table columns.')
    stream = io.StringIO(newline='')
    writer = csv.writer(stream, delimiter=delimiter)
    writer.writerow(columns)
    for segment in transcript['segments']:
        values = {**segment, 'speakerName': speaker_name(segment, transcript), 'language': transcript.get('language', '')}
        row = [values.get(column, '') for column in columns]
        # Prevent formula execution when text is opened in spreadsheet software.
        writer.writerow(["'" + value if isinstance(value, str) and value.lstrip().startswith(('=', '+', '-', '@')) else value for value in row])
    return stream.getvalue()

def export_all(transcript, settings, directory):
    formats = list(dict.fromkeys(settings['outputFormats']))
    if not formats or any(fmt not in FORMATS for fmt in formats):
        raise ValueError('Select at least one supported output format.')
    output = Path(directory).resolve()
    output.mkdir(parents=True, exist_ok=True)
    base = filename(settings.get('namingTemplate', '{filename}_transcript'), transcript)
    generators = {'txt': text_export, 'json': json_export, 'srt': lambda t, s: subtitle_export(t, s), 'vtt': lambda t, s: subtitle_export(t, s, True), 'csv': lambda t, s: table_export(t, s, ','), 'tsv': lambda t, s: table_export(t, s, '\t')}
    staged = {}
    try:
        for fmt in formats:
            fd, temporary = tempfile.mkstemp(dir=output, suffix='.tmp')
            staged[fmt] = temporary
            with os.fdopen(fd, 'w', encoding='utf-8', newline='') as handle:
                handle.write(generators[fmt](transcript, settings))
                handle.flush()
                os.fsync(handle.fileno())
        overwrite = settings.get('overwrite')
        suffix = 0
        while True:
            stem = f'{base}_{suffix}' if suffix else base
            targets = {fmt: output / f'{stem}.{fmt}' for fmt in formats}
            published = []
            try:
                for fmt, target in targets.items():
                    if overwrite:
                        os.replace(staged[fmt], target)
                    else:
                        os.link(staged[fmt], target)
                    published.append(target)
                return [str(target) for target in published]
            except OSError as error:
                if overwrite:
                    raise
                for target in published:
                    target.unlink(missing_ok=True)
                if not isinstance(error, FileExistsError):
                    raise
                suffix += 1
    finally:
        for temporary in staged.values():
            Path(temporary).unlink(missing_ok=True)
