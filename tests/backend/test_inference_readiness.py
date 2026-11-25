import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from backend.runtime.inference_watchdog import InferenceWatchdog
from backend.storage.library import inventory, prepare

class InferenceReadinessTests(unittest.TestCase):
    def test_inventory_finds_turbo_cache_without_importing_the_inference_runtime(self):
        import builtins
        original_import = builtins.__import__

        def local_import(name, *args, **kwargs):
            if name.split('.')[0] in {'faster_whisper', 'numpy', 'ctranslate2', 'torch'}:
                self.fail(f'Inventory tried to load inference library {name}')
            return original_import(name, *args, **kwargs)

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            cache = root / 'models' / 'models--mobiuslabsgmbh--faster-whisper-large-v3-turbo' / 'snapshots' / 'fixture'
            cache.mkdir(parents=True)
            for file in ('model.bin', 'config.json', 'tokenizer.json'):
                (cache / file).write_bytes(b'fixture')
            with patch('builtins.__import__', side_effect=local_import), patch('backend.storage.support.silero_ready', return_value=True):
                catalog = {model['id']: model for model in inventory(root, {'align': False})}
            self.assertTrue(catalog['transcription:large-v3-turbo']['installed'])
            self.assertTrue(catalog['transcription:turbo']['installed'])
            self.assertFalse(catalog['transcription:large-v3']['installed'])

    def test_heartbeat_is_not_a_progress_checkpoint_and_auto_gpu_stall_retries_cpu(self):
        clock=[0]
        watch=InferenceWatchdog({'device':'auto'},now=lambda:clock[0])
        watch.update({'type':'progress','stage':'transcription','device':'cuda','cacheKey':'original','progress':.2,'message':'Decoding'})
        clock[0]=11
        heartbeat=watch.poll()
        self.assertTrue(heartbeat['event']['heartbeat'])
        watch.update(heartbeat['event'])
        clock[0]=301
        action=watch.poll()
        self.assertEqual(action['action'],'cpu')
        self.assertEqual(action['event']['cacheKey'],'original')
    def test_real_progress_resets_watchdog_and_terminal_event_disarms_it(self):
        clock=[0];watch=InferenceWatchdog({},now=lambda:clock[0])
        event={'type':'progress','stage':'transcription','device':'cuda','progress':.2}
        watch.update(event);clock[0]=290;watch.update({**event,'progress':.3});clock[0]=301
        self.assertEqual(watch.poll()['action'],'heartbeat')
        watch.update({'type':'complete'});clock[0]=10000
        self.assertIsNone(watch.poll())
    def test_explicit_cuda_stall_reports_error_and_cpu_is_not_restarted(self):
        clock=[0];watch=InferenceWatchdog({'device':'cuda'},now=lambda:clock[0])
        event={'type':'progress','stage':'voice detection','device':'cuda'}
        watch.update(event);clock[0]=301
        self.assertEqual(watch.poll()['action'],'error')
        watch.update({**event,'device':'cpu'});clock[0]=10000
        self.assertEqual(watch.poll()['action'],'heartbeat')
    def test_cached_weights_with_missing_support_are_repaired_without_redownloading_weights(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);ready={'vad':False,'align':False}
            models=[{'name':'large-v3','cached':True,'approximateSize':'3.1 GB'}]
            download=Mock(side_effect=AssertionError('Weights are already cached'))
            def vad(*args):ready['vad']=True
            def align(*args):ready['align']=True
            with patch('backend.storage.library.model_info',return_value=models),patch('backend.storage.support.silero_ready',side_effect=lambda *_:ready['vad']),patch('backend.storage.support.alignment_ready',side_effect=lambda *_:ready['align']),patch('backend.storage.support.prepare_silero',side_effect=vad) as get_vad,patch('backend.storage.support.prepare_alignment',side_effect=align) as get_align,patch.dict('sys.modules',{'faster_whisper.utils':SimpleNamespace(download_model=download)}):
                settings={'align':True,'language':'en'}
                item=next(x for x in inventory(root,settings) if x['id']=='transcription:large-v3')
                self.assertFalse(item['installed']);self.assertIn('missing',item['detail'])
                self.assertTrue(prepare(root,'transcription:large-v3',settings=settings)['installed'])
                get_vad.assert_called_once();get_align.assert_called_once_with(root,'en');download.assert_not_called()
                self.assertTrue(prepare(root,'transcription:large-v3',settings=settings)['installed'])
                get_vad.assert_called_once();get_align.assert_called_once()
    def test_speaker_dependency_is_required_only_when_speaker_detection_is_enabled(self):
        with tempfile.TemporaryDirectory() as temporary,patch('backend.storage.library.model_info',return_value=[{'name':'large-v3','cached':True,'approximateSize':'3.1 GB'}]),patch('backend.storage.support.silero_ready',return_value=True),patch('backend.storage.support.alignment_ready',return_value=True),patch('backend.storage.library.pipeline_files',return_value=[]):
            self.assertFalse(next(x for x in inventory(Path(temporary),{'diarize':True}) if x['id']=='transcription:large-v3')['installed'])
            self.assertTrue(next(x for x in inventory(Path(temporary),{'diarize':False}) if x['id']=='transcription:large-v3')['installed'])

    def test_unneeded_alignment_does_not_block_transcription_readiness(self):
        with tempfile.TemporaryDirectory() as temporary,patch('backend.storage.library.model_info',return_value=[{'name':'large-v3','cached':True,'approximateSize':'3.1 GB'}]),patch('backend.storage.support.silero_ready',return_value=True),patch('backend.storage.support.alignment_ready',return_value=False):
            self.assertTrue(next(x for x in inventory(Path(temporary),{'align':False}) if x['id']=='transcription:large-v3')['installed'])
            self.assertFalse(next(x for x in inventory(Path(temporary),{'align':True}) if x['id']=='transcription:large-v3')['installed'])

class SupervisorRecoveryTests(unittest.TestCase):
    def test_completed_worker_id_is_ready_for_immediate_export(self):
        import subprocess, sys
        worker = """import json,sys,time
message=json.loads(sys.stdin.readline())
print(json.dumps({'type':'complete','jobId':message['jobId']}),flush=True)
time.sleep(.3)
"""
        harness = f"""import queue,sys
from backend.app import supervisor as s
events=queue.Queue()
s.emit=events.put
s.command=lambda:[sys.executable,'-u','-c',{worker!r}]
job={{'type':'start','jobId':'reused','settings':{{}}}}
s.start(job)
assert events.get(timeout=5)['type']=='complete'
s.start({{**job,'type':'export'}})
assert events.get(timeout=5)['type']=='complete'
"""
        result = subprocess.run([sys.executable, '-u', '-c', harness], capture_output=True, text=True, timeout=12)
        self.assertEqual(result.returncode, 0, result.stderr)

    def exercise(self, cancel=False):
        import json, subprocess, sys
        worker = """import json,sys,time
m=json.loads(sys.stdin.readline())
if m['settings'].get('device')=='cpu':
 print(json.dumps({'type':'complete','jobId':m['jobId'],'cacheKey':m.get('cacheKey'),'data':m['settings']}),flush=True)
else:
 print(json.dumps({'type':'progress','jobId':m['jobId'],'stage':'transcription','device':'cuda','progress':.2,'cacheKey':'original-cache','message':'Fake native inference'}),flush=True)
 time.sleep(20)
"""
        harness = f"""import sys,time
from backend.app import supervisor as s
from backend.runtime import inference_watchdog as w
original=w.InferenceWatchdog
w.InferenceWatchdog=lambda settings:original(settings,timeout=.01,heartbeat=.01)
s.command=lambda:[sys.executable,'-u','-c',{worker!r}]
s.start({{'type':'start','jobId':'watch-test','inputFile':'fixture.wav','settings':{{'device':'auto'}},'cacheKey':'original-cache'}})
if {cancel!r}:
 time.sleep(.1)
 with s._guard:child=s._children.pop('watch-test',None)
 if child:s.terminate(child)
 time.sleep(1.1)
else:
 end=time.monotonic()+12
 while time.monotonic()<end:
  with s._guard:active=bool(s._children)
  if not active:break
  time.sleep(.02)
 if s._children:raise RuntimeError('Worker did not recover')
"""
        result=subprocess.run([sys.executable,'-u','-c',harness],capture_output=True,text=True,timeout=18)
        self.assertEqual(result.returncode,0,result.stderr)
        return [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    def test_supervisor_restarts_stalled_gpu_worker_on_cpu_with_original_cache(self):
        events=self.exercise()
        self.assertTrue(any('restarting isolated worker on CPU' in e.get('message','') for e in events))
        complete=next(e for e in events if e['type']=='complete')
        self.assertEqual(complete['cacheKey'],'original-cache')
        self.assertEqual(complete['data']['device'],'cpu')
        self.assertFalse(any(e['type']=='error' for e in events))
    def test_cancelled_worker_is_not_restarted_by_watchdog(self):
        events=self.exercise(cancel=True)
        self.assertFalse(any('restarting' in e.get('message','') for e in events))
        self.assertFalse(any(e['type']=='complete' for e in events))
