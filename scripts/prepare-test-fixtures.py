"""Regenerate small deterministic UI fixtures; no persistent test-output folder is required."""
import math
import struct
import wave
from pathlib import Path

root=Path(__file__).resolve().parent.parent/'test-results'
root.mkdir(exist_ok=True)
with wave.open(str(root/'sample.wav'),'wb') as wav:
    wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(16000)
    wav.writeframes(b''.join(struct.pack('<h',round(1000*math.sin(2*math.pi*440*i/16000))) for i in range(32000)))
print('UI test WAV fixture ready.')
