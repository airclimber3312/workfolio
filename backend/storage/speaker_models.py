"""Inspect cached pipeline configuration and its exact local dependencies offline."""
from pathlib import Path
import yaml

def repo_path(cache, name):
    return Path(cache)/('models--'+name.replace('/','--'))

def cached_snapshots(cache, name):
    repository, _, revision=name.partition('@')
    base=repo_path(cache,repository)
    reference=base/'refs'/(revision or 'main')
    if reference.is_file():
        value=reference.read_text().strip()
        if '/' not in value and '\\' not in value:
            yield base/'snapshots'/value
        return
    if revision and (base/'snapshots'/revision).is_dir():
        yield base/'snapshots'/revision
    elif not revision:
        yield from (base/'snapshots').glob('*')

def component_files(cache, snapshot, value):
    if not isinstance(value,str):return []
    if value.startswith('$model/'):
        relative=Path(value.removeprefix('$model/'))
        if relative.is_absolute() or '..' in relative.parts:return []
        target=snapshot/relative
        files=[target/'plda.npz',target/'xvec_transform.npz'] if relative.name=='plda' else [target/'pytorch_model.bin']
        return files if all(p.is_file() and p.stat().st_size>0 for p in files) else []
    repository=value.split('@')[0]
    if not repository.startswith(('pyannote/','speechbrain/')) or '..' in repository:return []
    for target in cached_snapshots(cache,value):
        files=[target/'pytorch_model.bin']
        if all(p.is_file() and p.stat().st_size>0 for p in files):return files
    return []

def pipeline_files(cache,name):
    for snapshot in cached_snapshots(cache,name):
        config=snapshot/'config.yaml'
        try:
            if config.stat().st_size>128000:continue
            params=yaml.safe_load(config.read_text(encoding='utf-8'))['pipeline']['params']
            required=['segmentation','embedding']+(['plda'] if params.get('plda') else [])
            components=[component_files(cache,snapshot,params.get(key)) for key in required]
            if all(components):return [config]+[file for group in components for file in group]
        except (OSError,ValueError,KeyError,TypeError,yaml.YAMLError):continue
    return []

def pipeline_repositories(cache,name):
    """Own pipeline plus component repositories, including incomplete downloads."""
    result={name}
    for snapshot in cached_snapshots(cache,name):
        try:
            config=snapshot/'config.yaml'
            if config.stat().st_size>128000:continue
            params=yaml.safe_load(config.read_text(encoding='utf-8'))['pipeline']['params']
            for key in ('segmentation','embedding'):
                value=params.get(key,'').split('@')[0]
                if value.startswith(('pyannote/','speechbrain/')) and '..' not in value:result.add(value)
        except (OSError,ValueError,KeyError,TypeError,AttributeError,yaml.YAMLError):continue
    return result
