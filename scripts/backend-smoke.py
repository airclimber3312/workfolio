"""Real WhisperX smoke test using a short supplied speech recording; no mock mode."""
import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

parser=argparse.ArgumentParser()
parser.add_argument('--device',choices=['cpu','cuda'],default='cpu')
parser.add_argument('--input',default='test-results/sample.wav')
parser.add_argument('--executable',default='')
parser.add_argument('--fresh',action='store_true')
args=parser.parse_args()
root=Path('test-results/live-backend').resolve()
output=root/args.device
output.mkdir(parents=True,exist_ok=True)
settings={'model':'tiny','device':args.device,'computeType':'auto','language':'en','batchSize':2,'beamSize':5,'temperature':0,'vadMethod':'silero','vadOnset':.5,'vadOffset':.363,'chunkSize':30,'initialPrompt':'Dan, Ameet, project timeline.','align':True,'wordTimestamps':True,'diarize':False,'minSpeakers':None,'maxSpeakers':None,'exactSpeakers':None,'diarizationModel':'pyannote/speaker-diarization-community-1','outputFormats':['txt','json','srt','vtt','tsv','csv'],'outputDirectory':str(output),'keepIntermediate':True,'overwrite':True,'namingTemplate':'{filename}','txt':{'timestamps':True,'speakers':True,'precision':3},'subtitles':{'maxChars':42,'maxDuration':7,'behavior':'split','speakers':True,'precision':3},'json':{},'columns':['start','end','speakerName','text','confidence','language']}
environment={**os.environ,'TRANSCRIBER_DATA':str(root),'TRANSCRIBER_FFMPEG_DIR':str(Path('resources/ffmpeg').resolve()),'PYTHONIOENCODING':'utf-8'}
if args.fresh:settings['initialPrompt']='Bundled runtime verification. Dan, Ameet, project timeline.'
message={'type':'start','jobId':args.device+'-smoke','inputFile':str(Path(args.input).resolve()),'settings':settings}
start=time.monotonic()
with (output/'debug.log').open('w',encoding='utf-8') as diagnostics:
    command=[args.executable,'--worker'] if args.executable else [sys.executable,'-u','backend/main.py','--worker']
    child=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=diagnostics,text=True,encoding='utf-8',env=environment)
    child.stdin.write(json.dumps(message)+'\n');child.stdin.close()
    terminal=None
    for line in child.stdout:
        event=json.loads(line)
        print(event.get('stage',event['type']),event.get('message',''),flush=True)
        if event['type'] in ('error','complete'):
            terminal=event
            if event['type']=='error':print(event.get('details',''),flush=True)
    code=child.wait(timeout=1200)
    if code or not terminal or terminal['type']!='complete':raise SystemExit('Real transcription failed; inspect '+str(output/'debug.log'))
    transcript=json.loads((root/'cache'/terminal['cacheKey']/'final.json').read_text(encoding='utf-8'))
    assert transcript['segments'],'Expected real speech transcript'
    assert any(segment.get('words') for segment in transcript['segments']),'Expected aligned words'
    assert len(terminal['outputs'])==6
    print('REAL '+args.device.upper()+' SUCCESS:',round(time.monotonic()-start,1),'seconds',flush=True)
    print(' '.join(segment['text'] for segment in transcript['segments']),flush=True)
