from PyInstaller.utils.hooks import collect_all, collect_submodules, copy_metadata
from pathlib import Path
ROOT=Path(SPECPATH).parent
datas, binaries, hiddenimports = [], [], ['backend.transcription.worker', 'backend.runtime.system_check', 'backend.storage.models']
for package in ['whisperx', 'faster_whisper', 'sherpa_onnx', 'moonshine_voice', 'ctranslate2', 'pyannote.audio', 'torchcodec', 'transformers', 'huggingface_hub', 'lightning']:
    d, b, h = collect_all(package)
    datas += d
    binaries += b
    hiddenimports += h
for package in ['whisperx', 'torch', 'torchaudio', 'pyannote.audio', 'torchcodec', 'ctranslate2']:
    datas += copy_metadata(package, recursive=True)
hiddenimports += collect_submodules('backend')
datas += [(str(ROOT/'backend'/'transcription'/'canary_worker.py'), 'backend/transcription')]
# SciPy generates vendored Array API imports at runtime, including numpy.fft.
hiddenimports += collect_submodules('scipy._external', filter=lambda name: '.tests' not in name)
a = Analysis([str(ROOT/'backend'/'main.py')], pathex=[str(ROOT)], binaries=binaries, datas=datas, hiddenimports=hiddenimports, excludes=['tensorflow', 'tensorboard', 'pytest', 'IPython', 'notebook'])
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name='transcriber-backend', console=True)
coll = COLLECT(exe, a.binaries, a.datas, name='transcriber-backend')
