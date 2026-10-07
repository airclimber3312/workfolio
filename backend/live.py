"""One model and a fair work queue shared by every live audio source."""
import base64
import collections
import threading
import time
import uuid
from pathlib import Path
from backend.protocol import decode, emit
from backend.errors import friendly_error
RATE = 16000
PRESETS = {'low': 2, 'balanced': 3, 'accuracy': 6}

class LiveEngine:
    def __init__(self, root, model_factory=None, output=emit):
        self.root = Path(root)
        self.factory = model_factory
        self.output = output
        self.sources = {}
        self.order = collections.deque()
        self.sessions = {}
        self.condition = threading.Condition()
        self.model = None
        self.configuration = None
        self.closed = False
        self.busy = False
        self.thread = threading.Thread(target=self.work, daemon=True)

    def start(self, message):
        session = message['sessionId']
        settings = (message['model'], message['device'])
        if message['latency'] not in PRESETS:
            raise ValueError('Invalid live latency preset.')
        with self.condition:
            if self.sessions and settings != self.configuration:
                raise ValueError('Active live sessions must share one model and device.')
            self.configuration = settings
            self.sessions[session] = message
        self.output({'type': 'liveStatus', 'sessionId': session, 'state': 'queued'})

    def audio(self, message):
        import numpy as np
        raw = base64.b64decode(message['pcm'], validate=True)
        if len(raw) > RATE * 2 * 2 or len(raw) % 2:
            raise ValueError('Invalid live PCM chunk.')
        samples = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
        key = (message['sessionId'], message['track'])
        if key[1] not in ('mic', 'remote'):
            raise ValueError('Invalid live audio track.')
        with self.condition:
            if key[0] not in self.sessions:
                return
            source = self.sources.get(key)
            if source is None:
                source = self.sources[key] = {'parts': collections.deque(), 'size': 0, 'offset': float(message['offset']), 'flush': False, 'end': 0, 'partialSize': 0}
                self.order.append(key)
            if source['size'] + len(samples) > RATE * 120:
                self.output({'type': 'liveError', 'sessionId': key[0], 'message': 'Live transcription cannot keep up. Recording continues; finalize the recording after the call.'})
                self.sessions[key[0]]['transcribe'] = False
                return
            # Main-process WAV files preserve the complete timeline, including disabled tracks.
            if self.sessions[key[0]].get('transcribe', True):
                if source['size'] == 0:
                    source['offset'] = float(message['offset'])
                source['parts'].append(samples)
                source['size'] += len(samples)
            self.condition.notify_all()

    def stop(self, session):
        with self.condition:
            for key, source in self.sources.items():
                if key[0] == session:
                    source['flush'] = True
            self.sessions.get(session, {})['stopped'] = True
            self.condition.notify_all()

    def toggle(self, session, enabled):
        with self.condition:
            settings = self.sessions.get(session)
            if settings:
                settings['transcribe'] = bool(enabled)

    def pick(self):
        import numpy as np
        for _ in range(len(self.order)):
            key = self.order.popleft()
            source = self.sources[key]
            self.order.append(key)
            settings = self.sessions.get(key[0])
            if not settings:
                continue
            target = RATE * PRESETS[settings['latency']]
            if source['size'] >= target or source['flush'] and source['size']:
                count = min(target, source['size'])
                pieces = []
                remaining = count
                while remaining:
                    piece = source['parts'].popleft()
                    pieces.append(piece[:remaining])
                    consumed = min(remaining, len(piece))
                    if consumed < len(piece):
                        source['parts'].appendleft(piece[consumed:])
                    remaining -= consumed
                source['size'] -= count
                offset = source['offset']
                source['offset'] += count / RATE
                source['partialSize'] = 0
                return key, np.concatenate(pieces), offset, dict(settings), False
            if source['size'] >= RATE and source['size'] - source['partialSize'] >= RATE and not source['flush']:
                source['partialSize'] = source['size']
                return key, np.concatenate(list(source['parts'])), source['offset'], dict(settings), True
        return None

    def work(self):
        while True:
            with self.condition:
                work = self.pick()
                if not work:
                    for session, settings in list(self.sessions.items()):
                        keys = [k for k in self.sources if k[0] == session]
                        if settings.get('stopped') and all(not self.sources[k]['size'] for k in keys):
                            self.output({'type': 'liveStopped', 'sessionId': session})
                            self.sessions.pop(session)
                            for key in keys:
                                self.sources.pop(key)
                                self.order.remove(key)
                    if self.closed:
                        return
                    self.condition.wait(.2)
                    continue
                self.busy = True
            key, audio, offset, settings, partial = work
            try:
                import numpy as np
                if self.model is None or getattr(self, 'loaded_configuration', None) != (settings['model'], settings['device']):
                    self.model = None
                    if self.factory:
                        self.model = self.factory(settings)
                    else:
                        from backend.transcriber import device_settings
                        from faster_whisper import WhisperModel
                        device, compute = device_settings({'device': settings['device']})
                        self.output({'type': 'liveStatus', 'sessionId': key[0], 'state': 'loading', 'device': device, 'computeType': compute})
                        self.model = WhisperModel(settings['model'], device=device, compute_type=compute, download_root=str(self.root / 'models'))
                    self.loaded_configuration = (settings['model'], settings['device'])
                started = time.monotonic()
                # VAD prevents hallucinations over silence; RMS skips known digital silence cheaply.
                if len(audio) and float(np.sqrt(np.mean(audio ** 2))) > .0001:
                    segments, info = self.model.transcribe(audio, language=settings.get('language') or None,
                        vad_filter=True, vad_parameters={'min_silence_duration_ms': 350}, beam_size=1 if settings['latency'] == 'low' else 5,
                        condition_on_previous_text=False, word_timestamps=False)
                    for segment in segments:
                        if not segment.text.strip():
                            continue
                        value = {'id': str(uuid.uuid4()), 'start': offset + segment.start, 'end': offset + segment.end,
                                 'text': segment.text.strip(), 'speaker': 'ME' if key[1] == 'mic' else 'REMOTE',
                                 'track': key[1], 'final': not partial}
                        self.output({'type': 'livePartial' if partial else 'liveSegment', 'sessionId': key[0], 'segment': value})
                with self.condition:
                    queued = self.sources.get(key, {}).get('size', 0) / RATE
                self.output({'type': 'liveStatus', 'sessionId': key[0], 'state': 'listening', 'lag': queued,
                             'inferenceSeconds': time.monotonic() - started})
            except Exception as error:
                self.output({'type': 'liveError', 'sessionId': key[0], 'message': friendly_error(error)})
            finally:
                with self.condition:
                    self.busy = False
                    self.condition.notify_all()

    def close(self):
        with self.condition:
            self.closed = True
            for session in list(self.sessions):
                self.stop(session)
            self.condition.notify_all()
        self.thread.join(timeout=60)
        self.model = None

def run(root):
    engine = LiveEngine(root)
    engine.thread.start()
    emit({'type': 'ready', 'protocol': 1})
    try:
        for line in __import__('sys').stdin:
            try:
                message = decode(line)
                action = message['type']
                if action == 'startSession':
                    engine.start(message)
                elif action == 'audio':
                    engine.audio(message)
                elif action == 'stopSession':
                    engine.stop(message['sessionId'])
                elif action == 'toggle':
                    engine.toggle(message['sessionId'], message['enabled'])
                elif action == 'shutdown':
                    break
                else:
                    raise ValueError('Unknown live command.')
            except Exception as error:
                emit({'type': 'liveError', 'sessionId': message.get('sessionId') if 'message' in locals() else None, 'message': friendly_error(error)})
    finally:
        engine.close()
