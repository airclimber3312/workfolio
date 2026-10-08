"""Copy installed Python distribution license texts for the bundled runtime."""
import importlib.metadata
import json
import re
import shutil
from pathlib import Path

root=Path('resources/licenses/python')
root.mkdir(parents=True,exist_ok=True)
catalog=[]
for distribution in importlib.metadata.distributions():
    name=distribution.metadata['Name']
    folder=root/re.sub(r'[^\w.-]','_',name)
    included=[]
    for file in distribution.files or []:
        if re.search(r'license|copying|copyright|notice',file.name,re.I) and not file.suffix.lower() in ('.py','.pyc','.dll','.so','.pyd'):
            source=Path(distribution.locate_file(file))
            if source.is_file() and source.stat().st_size<2*1024*1024:
                folder.mkdir(parents=True,exist_ok=True)
                destination=folder/str(file).replace('/','_').replace('\\','_')
                raw=source.read_bytes()
                equivalent=lambda data: b'\n'.join(line.rstrip() for line in data.splitlines())
                if not destination.exists() or equivalent(destination.read_bytes())!=equivalent(raw):
                    destination.write_bytes(raw)
                included.append(str(destination.relative_to(root)))
    catalog.append({'name':name,'version':distribution.version,'license':distribution.metadata.get('License-Expression') or distribution.metadata.get('License'),'home':distribution.metadata.get('Home-page'),'notices':included})
(root/'catalog.json').write_bytes(json.dumps(catalog,indent=2,ensure_ascii=False).encode('utf-8'))
print(f'Collected notices for {len(catalog)} installed Python distributions.')
