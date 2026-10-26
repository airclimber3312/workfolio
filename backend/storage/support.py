"""Explicit preparation of transcription dependencies; inference never downloads them."""
import json
import os
from pathlib import Path


def alignment_directory(root, language):
    if not language or not language.replace('-', '').isalnum() or len(language) > 10:
        raise ValueError('Select a supported alignment language.')
    return Path(root)/'alignment-models'/language


def alignment_ready(root, language):
    directory=alignment_directory(root, language)
    try:
        files=json.loads((directory/'ready.json').read_text())
        return bool(files) and all((directory/name).is_file() and (directory/name).stat().st_size==size for name,size in files.items())
    except (OSError,ValueError,TypeError):
        return False


def silero_directory(root):
    return Path(os.environ.get('TORCH_HOME', str(Path(root)/'torch')))/'hub'/'snakers4_silero-vad_master'


def silero_ready(root):
    directory=silero_directory(root)
    return all((directory/name).is_file() and (directory/name).stat().st_size>0 for name in ('hubconf.py','src/silero_vad/utils_vad.py','src/silero_vad/data/silero_vad.jit'))


def prepare_alignment(root, language):
    import whisperx
    from backend.transcription.service import release
    directory=alignment_directory(root,language)
    directory.mkdir(parents=True,exist_ok=True)
    model,_=whisperx.load_align_model(language_code=language,device='cpu',model_dir=str(directory))
    del model
    release()
    files={str(p.relative_to(directory)):p.stat().st_size for p in directory.rglob('*') if p.is_file() and p.name!='ready.json' and '.locks' not in p.parts}
    if not files:raise ValueError('Alignment preparation produced no model files.')
    (directory/'ready.json').write_text(json.dumps(files))


def prepare_silero(root):
    import torch
    torch.hub.set_dir(str(Path(root)/'torch'/'hub'))
    model,_=torch.hub.load(repo_or_dir='snakers4/silero-vad:master',model='silero_vad',onnx=False,trust_repo=True,force_reload=True)
    del model
    if not silero_ready(root):raise ValueError('Voice detection download is incomplete. Retry from Models.')


def local_silero(root, settings, progress=None):
    if not silero_ready(root):raise ValueError('Download Voice detection support in Models before transcribing. No files were downloaded during transcription.')
    import torch
    from whisperx.vads import Silero
    class LocalSilero(Silero):
        def __init__(self):
            self.vad_onset=settings.get('vadOnset',.5)
            self.chunk_size=settings.get('chunkSize',30)
            self.vad_pipeline,utils=torch.hub.load(repo_or_dir=str(silero_directory(root)),source='local',model='silero_vad',onnx=False)
            self.get_speech_timestamps,_,self.read_audio,_,_=utils
        def __call__(self, *args, **kwargs):
            if progress:progress('voice detection',.2,'Detecting speech with cached Silero')
            result=super().__call__(*args, **kwargs)
            if progress:progress('transcription',.2,'Voice detection complete; detecting language and decoding speech')
            return result
    return LocalSilero()
