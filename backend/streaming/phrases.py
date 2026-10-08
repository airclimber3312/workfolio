"""Bounded utterance captioning for offline TDT; not cache-aware streaming."""
import numpy as np

class ParakeetSession:
    warning = 'Parakeet TDT captions complete phrases after a pause (up to 15 seconds). Use Moonshine, Zipformer or Nemotron for progressive streaming captions.'
    def __init__(self, recognizer, provider, name='parakeet-tdt'):
        self.warning = name+' captions complete phrases after a pause (up to 15 seconds). This is not stateful streaming. Use Moonshine, Zipformer or Nemotron for progressive captions.'
        self.recognizer, self.provider = recognizer, provider
        self.frames = []
        self.samples = self.start = self.quiet = 0
        self.voice = False
    def feed(self, audio, final):
        # Measure silence in 100ms pieces, independent of renderer frame sizes.
        for offset in range(0, len(audio), 1600):
            block = audio[offset:offset+1600]
            voiced = float(np.sqrt(np.mean(block**2))) > .003
            self.voice |= voiced
            self.quiet = 0 if voiced else self.quiet + len(block)
        self.frames.append(audio)
        self.samples += len(audio)
        segments = []
        duration = self.samples - self.start
        if final or (self.voice and self.quiet >= 12800) or duration >= 240000:
            if self.voice:
                stream = self.recognizer.create_stream()
                stream.accept_waveform(16000, np.concatenate(self.frames))
                self.recognizer.decode_stream(stream)
                text = stream.result.text.strip()
                from backend.core.text import readable_text
                text = readable_text(text)
                if text: segments.append({'start':self.start/16000,'end':self.samples/16000,'text':text})
            self.frames = []
            self.start = self.samples
            self.voice = False
            self.quiet = 0
        return {'segments':segments,'partial':'','provider':self.provider}
    def close(self):
        self.frames = []

class WhisperRecognizer:
    def __init__(self, folder, provider):
        from faster_whisper import WhisperModel
        self.model = WhisperModel('large-v3-turbo',device=provider,compute_type='int8' if provider=='cpu' else 'int8_float16',download_root=str(folder))
    def create_stream(self):
        from types import SimpleNamespace
        stream=SimpleNamespace(audio=None,result=None)
        stream.accept_waveform=lambda rate,audio:setattr(stream,'audio',audio)
        return stream
    def decode_stream(self,stream):
        from types import SimpleNamespace
        segments,_=self.model.transcribe(stream.audio,beam_size=1,vad_filter=True)
        stream.result=SimpleNamespace(text=' '.join(segment.text.strip() for segment in segments))
