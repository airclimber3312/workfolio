"""Local model inventory and explicit downloads. Inventory never accesses the network."""
from pathlib import Path
import json
import shutil
from backend.storage.speaker_models import pipeline_files,pipeline_repositories,repo_path
from backend.storage.models import repositories, model_info
from backend.streaming.service import MODELS as ZIPFORMER, model_path
from backend.streaming.models import ARTIFACTS, PARAKEET, folder
from backend.notes.assistant import MODELS as NOTES, model_directory
MOONSHINE = ('moonshine-tiny','moonshine-small','moonshine-medium')
DIARIZATION = ('pyannote/speaker-diarization-community-1','pyannote/speaker-diarization-3.1')
CANARY = 'nvidia/canary-qwen-2.5b'


def complete_files(path, names):
    return all((path/name).is_file() and (path/name).stat().st_size>0 for name in names)


def snapshots(cache, repo):
    return (cache/('models--'+repo.replace('/','--'))/'snapshots').glob('*')


def hf_complete(cache, repo):
    for path in snapshots(cache,repo):
        if not complete_files(path,['config.json']):continue
        weights=list(path.glob('*.safetensors'))
        index=path/'model.safetensors.index.json'
        if index.is_file():
            try:weights=[path/name for name in set(json.loads(index.read_text())['weight_map'].values())]
            except (ValueError,KeyError):continue
        if weights and all(p.is_file() and p.stat().st_size>0 for p in weights):return True
    return False


def live_complete(root,name):
    if name=='whisper-turbo':return any(m['name']=='large-v3-turbo' and m['cached'] for m in model_info(root/'models'))
    if name in MOONSHINE:
        from moonshine_voice import ModelArch
        from moonshine_voice.download import find_model_info
        from backend.streaming.moonshine import MODELS
        info=find_model_info('en',ModelArch[MODELS[name]])
        target=root/'streaming-models'/'moonshine'/info['download_url'].removeprefix('https://')
        return complete_files(target,['adapter.ort','cross_kv.ort','decoder_kv.ort','encoder.ort','frontend.model.ort','frontend.weights.ort','streaming_config.json','tokenizer.bin'])
    target=root/'streaming-models'/(ZIPFORMER.get(name) or ARTIFACTS.get(name) or PARAKEET)
    if name=='qwen3-asr':
        return all(any(p.stat().st_size>0 for p in target.glob(prefix+'*.onnx')) for prefix in ('conv_frontend','encoder','decoder')) and any(p.stat().st_size>0 for p in target.rglob('vocab.json'))
    prefixes=('model',) if name=='sensevoice-small' else ('encoder','decoder','joiner')
    return complete_files(target,['tokens.txt']) and all(any(p.is_file() and p.stat().st_size>0 for p in target.glob(prefix+'*.onnx')) for prefix in prefixes)


def transcription_dependencies(root, settings=None):
    from backend.storage.support import alignment_ready, silero_ready
    settings=settings or {}; missing=[]
    if settings.get('model')!='canary-qwen-2.5b' and not silero_ready(root):missing.append('Voice detection support')
    if settings.get('align',True) and not alignment_ready(root,settings.get('language') or 'en'):
        missing.append('Alignment support: '+(settings.get('language') or 'en'))
    if settings.get('diarize') and not pipeline_files(Path(root)/'models',settings.get('diarizationModel') or DIARIZATION[0]):
        missing.append('Speaker detection support')
    return missing


def inventory(root,settings=None):
    root=Path(root);result=[]
    def add(category,name,installed,detail=''):
        result.append({'id':category+':'+name,'category':category,'name':name,'installed':installed,'detail':detail})
    from backend.storage.support import alignment_ready,silero_ready
    language=(settings or {}).get('language') or 'en'
    add('support','silero',silero_ready(root),'Voice detection support; download before first file transcription')
    add('support','alignment:'+language,alignment_ready(root,language),'Word alignment for '+language+'; Auto language may need another language after detection')
    whisper_missing=transcription_dependencies(root,{**(settings or {}),'model':'whisper'})
    for model in model_info(root/'models'):add('transcription',model['name'],model['cached'] and not whisper_missing,model['approximateSize']+('; missing '+', '.join(whisper_missing) if whisper_missing else ''))
    canary_missing=transcription_dependencies(root,{**(settings or {}),'model':'canary-qwen-2.5b'})
    add('transcription','canary-qwen-2.5b',hf_complete(root/'models'/'canary'/'hub',CANARY) and not canary_missing,'Requires separate NeMo runtime; see Settings'+('; missing '+', '.join(canary_missing) if canary_missing else ''))
    for name in ['nemotron-streaming']:add('live',name,live_complete(root,name))
    for name,repo in NOTES.items():
        target=root/'notes-model'/'local'/repo.split('/')[-1]
        installed=complete_files(target,['model.safetensors','config.json','tokenizer.json','tokenizer_config.json']) or any(complete_files(p,['model.safetensors','config.json','tokenizer.json','tokenizer_config.json']) for p in snapshots(root/'notes-model',repo))
        add('notes',name,installed)
    for name in DIARIZATION:
        installed=bool(pipeline_files(root/'models',name))
        add('diarization',name,installed,'Hugging Face access approval and token required')
    return result


def prepare(root,key,token=None,settings=None):
    from backend.runtime.download_progress import enable,report_direct
    enable();root=Path(root)
    known={m['id']:m for m in inventory(root,settings)}
    if key not in known:raise ValueError('Unknown model.')
    if known[key]['installed']:return known[key]
    category,name=key.split(':',1)
    from huggingface_hub import snapshot_download
    if category=='support':
        from backend.storage.support import prepare_alignment,prepare_silero
        if name=='silero':prepare_silero(root)
        else:prepare_alignment(root,name.split(':',1)[1])
    elif category=='transcription':
        from backend.storage.support import prepare_silero, prepare_alignment, silero_ready, alignment_ready
        if name=='canary-qwen-2.5b':
            if not hf_complete(root/'models'/'canary'/'hub',CANARY):
                snapshot_download(CANARY,cache_dir=str(root/'models'/'canary'/'hub'))
        else:
            from faster_whisper.utils import download_model
            if not any(m['name']==name and m['cached'] for m in model_info(root/'models')):
                download_model(name,cache_dir=str(root/'models'))
            if not silero_ready(root):prepare_silero(root)
        language=(settings or {}).get('language') or 'en'
        if (settings or {}).get('align',True) and not alignment_ready(root,language):prepare_alignment(root,language)
        if (settings or {}).get('diarize'):
            prepare(root,'diarization:'+((settings or {}).get('diarizationModel') or DIARIZATION[0]),token,settings)
    elif category=='notes':model_directory(root,NOTES[name])
    elif category=='live':
        if name in ZIPFORMER:model_path(root,name)
        elif name in MOONSHINE:
            from moonshine_voice import ModelArch
            from moonshine_voice.download import get_model_for_language
            from backend.streaming.moonshine import MODELS
            get_model_for_language('en',ModelArch[MODELS[name]],cache_root=root/'streaming-models'/'moonshine',on_progress=lambda fraction,file:report_direct(name,round(fraction*100),100,'completed' if fraction>=1 else 'downloading',unit='percent'))
        elif name=='whisper-turbo':prepare(root,'transcription:large-v3-turbo')
        else:folder(root,name)
    elif category=='diarization':
        if not token:raise ValueError("Save a Hugging Face token in Settings and approve this model access on Hugging Face first.")
        from whisperx.diarize import DiarizationPipeline
        import inspect
        params=inspect.signature(DiarizationPipeline).parameters
        args={'token' if 'token' in params else 'use_auth_token':token}
        if 'cache_dir' in params:args['cache_dir']=str(root/'models')
        engine=DiarizationPipeline(model_name=name,device='cpu',**args)
        del engine

    result=next(m for m in inventory(root,settings) if m['id']==key)
    if not result['installed']:raise ValueError('Model files are incomplete. Retry the download from Models.')
    return result


def remove(root,key):
    root=Path(root).resolve()
    known={m['id']:m for m in inventory(root)}
    if key not in known:raise ValueError('Unknown model.')
    category,name=key.split(':',1)
    targets=[]
    if category=='transcription':
        targets=[repo_path(root/'models'/'canary'/'hub',CANARY)] if name=='canary-qwen-2.5b' else [repo_path(root/'models',repositories()[name])]
    elif category=='notes':
        repo=NOTES[name];targets=[root/'notes-model'/'local'/repo.split('/')[-1],repo_path(root/'notes-model',repo)]
    elif category=='live':
        if name=='whisper-turbo':return remove(root,'transcription:large-v3-turbo')
        if name in MOONSHINE:
            from moonshine_voice import ModelArch
            from moonshine_voice.download import find_model_info
            from backend.streaming.moonshine import MODELS
            info=find_model_info('en',ModelArch[MODELS[name]])
            targets=[root/'streaming-models'/'moonshine'/info['download_url'].removeprefix('https://')]
        else:
            artifact=ZIPFORMER.get(name) or ARTIFACTS.get(name) or PARAKEET
            targets=[root/'streaming-models'/artifact,root/'streaming-models'/(artifact+'.tar.bz2'),root/'streaming-models'/(artifact+'.tar.bz2.part')]
    elif category=='diarization':
        repositories_to_remove=pipeline_repositories(root/'models',name)
        shared=set().union(*(pipeline_repositories(root/'models',other) for other in DIARIZATION if other!=name and pipeline_files(root/'models',other)))
        targets=[repo_path(root/'models',repo) for repo in repositories_to_remove-shared]+[root/'model-library'/(name.replace('/','--')+'.json')]
    # Preflight every target before deleting any. HF leaf symlinks are allowed only
    # when their resolved destination remains inside this app-owned cache subtree.
    for target in targets:
        if target.is_symlink() or root not in target.resolve().parents:raise ValueError('Invalid model cache path.')
        if target.is_dir():
            for file in target.rglob('*'):
                if file.is_symlink() and target.resolve() not in file.resolve().parents:raise ValueError('Model cache contains an external link.')
    for target in targets:
        if target.is_dir():shutil.rmtree(target)
        else:target.unlink(missing_ok=True)
    return inventory(root)
