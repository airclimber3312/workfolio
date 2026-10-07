"""Run real faster-whisper inference for two sessions using one shared worker/model."""
import base64,json,os,subprocess,sys,time
from pathlib import Path
root=Path('test-results/live-backend').resolve()
environment={**os.environ,'TRANSCRIBER_DATA':str(root),'PYTHONIOENCODING':'utf-8','TRANSCRIBER_FFMPEG_DIR':str(Path('resources/ffmpeg').resolve())}
pcm=subprocess.check_output([str(Path('resources/ffmpeg/ffmpeg.exe').resolve()),'-v','error','-i','test-results/sample.wav','-ar','16000','-ac','1','-f','s16le','-'])
command=[str(Path(sys.argv[1]).resolve()),'--live'] if len(sys.argv)>1 else [sys.executable,'-u','backend/main.py','--live']
with (root/'live-debug.log').open('w',encoding='utf-8') as diagnostics:
 child=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=diagnostics,text=True,encoding='utf-8',env=environment)
 for session in ['call-one','call-two']:
  child.stdin.write(json.dumps({'type':'startSession','sessionId':session,'model':'tiny','device':'cpu','latency':'balanced','language':'en','transcribe':True})+'\n')
 for offset in range(0,len(pcm),32000):
  for session in ['call-one','call-two']:
   child.stdin.write(json.dumps({'type':'audio','sessionId':session,'track':'remote' if session=='call-one' else 'mic','offset':offset/32000,'pcm':base64.b64encode(pcm[offset:offset+32000]).decode()})+'\n')
 for session in ['call-one','call-two']:
  child.stdin.write(json.dumps({'type':'stopSession','sessionId':session})+'\n')
 child.stdin.flush()
 segments={'call-one':[],'call-two':[]};stopped=set();loads=0;started=time.monotonic()
 try:
  for line in child.stdout:
   event=json.loads(line)
   if event['type']=='liveError':raise RuntimeError(event['message'])
   if event['type']=='liveStatus' and event.get('state')=='loading':loads+=1
   if event['type']=='liveSegment':segments[event['sessionId']].append(event['segment'])
   if event['type']=='liveStopped':stopped.add(event['sessionId'])
   if len(stopped)==2:break
  assert loads==1,loads
  assert all(segments.values()),segments
  assert all(s['speaker']=='REMOTE' for s in segments['call-one'])
  assert all(s['speaker']=='ME' for s in segments['call-two'])
  child.stdin.write('{"type":"shutdown"}\n');child.stdin.close();assert child.wait(timeout=30)==0
  print('Real live inference passed: one model load, isolated remote/Me segments for two sessions, %.1f sec.'%(time.monotonic()-started))
 finally:
  if child.poll() is None:child.kill()
