"""Known local ASR artifacts. Never extract arbitrary paths from a model archive."""
from pathlib import Path
import tarfile
from huggingface_hub import snapshot_download

NEMOTRON = 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25'
PARAKEET = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8'
ARTIFACTS = {
    'nemotron-streaming': NEMOTRON,
    'nemotron-3.5': 'sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11',
    'parakeet-unified': 'sherpa-onnx-nemo-parakeet-unified-en-0.6b-int8-streaming-560ms',
    'sensevoice-small': 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09',
    'qwen3-asr': 'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25',
}
ONLINE = {'nemotron-streaming','nemotron-3.5','parakeet-unified'}
PHRASES = {'parakeet-tdt','sensevoice-small','qwen3-asr','whisper-turbo'}

def folder(root, name):
    base = Path(root)/'streaming-models'
    if name == 'parakeet-tdt':
        target=base/PARAKEET
        if (target/'tokens.txt').is_file() and all(any(target.glob(prefix+'*.onnx')) for prefix in ('encoder','decoder','joiner')):return target
        return Path(snapshot_download('csukuangfj/'+PARAKEET, local_dir=str(base/PARAKEET), allow_patterns=['*.onnx','tokens.txt','*LICENSE*','README*']))
    artifact = ARTIFACTS[name]
    target = base/artifact
    if (target/'.complete').is_file(): return target
    from backend.runtime.downloads import download
    archive = base/(artifact+'.tar.bz2')
    download('https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/'+archive.name, archive)
    target.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive) as bundle:
        for member in bundle.getmembers():
            if member.isdir(): continue
            if not member.isfile(): raise ValueError('Invalid model archive member.')
            parts = Path(member.name).parts
            if not parts or parts[0]!=artifact or '..' in parts: raise ValueError('Invalid model archive path.')
            destination = target.joinpath(*parts[1:]).resolve()
            if target.resolve() not in destination.parents: raise ValueError('Invalid model archive path.')
            destination.parent.mkdir(parents=True,exist_ok=True)
            temporary = destination.with_name(destination.name+'.partial')
            import shutil
            with bundle.extractfile(member) as source, temporary.open('wb') as handle:
                shutil.copyfileobj(source, handle)
            temporary.replace(destination)
    (target/'.complete').write_text('ready',encoding='utf-8')
    archive.unlink(missing_ok=True)
    return target
