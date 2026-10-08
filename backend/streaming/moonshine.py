"""Moonshine's native stateful streaming API, with independent recording streams."""
from pathlib import Path

MODELS = {'moonshine-tiny': 'TINY_STREAMING', 'moonshine-small': 'SMALL_STREAMING', 'moonshine-medium': 'MEDIUM_STREAMING'}
_recognizers = {}

def create(name, requested, root):
    from moonshine_voice import Transcriber, ModelArch
    from moonshine_voice.download import get_model_for_language
    from backend.runtime.download_progress import report_direct
    if requested == 'cuda':
        raise ValueError('Moonshine uses the optimized CPU runtime on Windows. Select CPU or Auto, or choose Zipformer/Nemotron for CUDA.')
    key = (str(Path(root).resolve()), name)
    if key not in _recognizers:
        label = 'Moonshine model download'
        last = [-1]
        def progress(fraction, file):
            percent = int(fraction * 100)
            if percent != last[0] or fraction >= 1:
                last[0] = percent
                report_direct(label, percent, 100, 'completed' if fraction >= 1 else 'downloading', unit='percent')
        try:
            folder, arch = get_model_for_language('en', ModelArch[MODELS[name]], cache_root=Path(root)/'streaming-models'/'moonshine', on_progress=progress)
        except Exception:
            report_direct(label, 0, 100, 'interrupted', unit='percent')
            raise
        _recognizers[key] = Transcriber(folder, arch, update_interval=.25)
    state = MoonshineSession(_recognizers[key])
    return state

class MoonshineSession:
    provider = 'cpu'
    warning = None
    def __init__(self, recognizer):
        from moonshine_voice import LineCompleted, LineTextChanged, Error
        self.stream = recognizer.create_stream(update_interval=.25)
        self.segments = []
        self.partial = ''
        self.error = None
        def listener(event):
            if isinstance(event, Error):
                self.error = event.error
            elif isinstance(event, LineCompleted):
                line = event.line
                if line.text.strip():
                    self.segments.append({'start':max(0,line.start_time), 'end':max(0,line.start_time+line.duration), 'text':line.text.strip()})
                self.partial = ''
            elif isinstance(event, LineTextChanged):
                self.partial = event.line.text.strip()
        self.stream.add_listener(listener)
        self.stream.start()
    def feed(self, audio, final):
        try:
            if len(audio): self.stream.add_audio(audio.tolist(), 16000)
            if final: self.stream.stop()
            if self.error: raise self.error
            segments, self.segments = self.segments, []
            return {'segments':segments, 'partial':self.partial, 'provider':self.provider}
        finally:
            if final: self.close()
    def close(self):
        self.stream.close()
