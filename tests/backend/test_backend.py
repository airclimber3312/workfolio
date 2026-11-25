import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import wave
import types
import hashlib
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch
from backend.storage.cache import Cache, cache_key
from backend.core.errors import friendly_error, redact
from backend.transcription.exporters import export_all, filename, json_export, subtitle_export, table_export, text_export, timestamp
from backend.core.protocol import decode
from backend.core.settings import validate

SETTINGS = {'model':'tiny','device':'cpu','computeType':'int8','language':'en','batchSize':1,'beamSize':5,'temperature':0,'align':True,'wordTimestamps':True,'diarize':False,'exportAfterTranscription':True,'outputFormats':['txt'],'outputDirectory':'','keepIntermediate':True}
TRANSCRIPT = {'file':'meeting.wav','duration':4,'language':'en','model':'tiny','speakers':{'SPEAKER_00':'Dan'},'settings':{},'segments':[{'start':0.125,'end':2,'speaker':'SPEAKER_00','text':'Hello, everyone.','confidence':.9,'words':[{'word':'Hello,','start':.125,'end':1,'speaker':'SPEAKER_00','score':.9},{'word':'everyone.','start':1,'end':2}]},{'start':2,'end':4,'speaker':'SPEAKER_00','text':'Second line.'}]}

class ExportTests(unittest.TestCase):
    def test_timestamp_rounding_carries(self):
        self.assertEqual(timestamp(59.9996), '00:01:00.000')
        self.assertEqual(timestamp(3600, 0), '01:00:00')

    def test_all_formats_and_no_clobber(self):
        with tempfile.TemporaryDirectory() as temporary:
            settings={**SETTINGS,'outputFormats':['txt','json','srt','vtt','csv','tsv']}
            outputs=export_all(TRANSCRIPT,settings,temporary)
            self.assertEqual(len(outputs),6)
            self.assertIn('[00:00:00.125] Dan:',Path(outputs[0]).read_text())
            self.assertIn('00:00:00,125 --> 00:00:02,000',Path(outputs[2]).read_text())
            self.assertTrue(Path(outputs[3]).read_text().startswith('WEBVTT'))
            self.assertEqual(json.loads(Path(outputs[1]).read_text())['speakers'],[{'id':'SPEAKER_00','name':'Dan'}])
            second=export_all(TRANSCRIPT,{**settings,'outputFormats':['txt']},temporary)
            self.assertNotEqual(second[0],outputs[0])
            self.assertEqual(len(list(Path(temporary).glob('*.txt'))),2)
            self.assertFalse(list(Path(temporary).glob('*.tmp')))

    def test_selected_formats_only_and_json_flags(self):
        with tempfile.TemporaryDirectory() as temporary:
            outputs=export_all(TRANSCRIPT,{**SETTINGS,'outputFormats':['srt']},temporary)
            self.assertEqual([p.suffix for p in Path(temporary).iterdir()],['.srt'])
        result=json.loads(json_export(TRANSCRIPT,{'json':{'words':False,'names':False,'rawSpeakers':False,'confidence':False,'model':False,'language':False,'settings':False}}))
        self.assertNotIn('model',result)
        self.assertNotIn('words',result['segments'][0])
        self.assertNotIn('speaker',result['segments'][0])
        self.assertNotIn('confidence',result['segments'][0])
        self.assertEqual(result['speakers'],[])

    def test_conversation_merge_rename_and_csv_escaping(self):
        text=text_export(TRANSCRIPT,{'txt':{'style':'conversation','merge':True}})
        self.assertEqual(text,'Dan: Hello, everyone. Second line.\n')
        data=copy.deepcopy(TRANSCRIPT);data['segments'][0]['text']='=HYPERLINK("x")'
        self.assertIn("'=HYPERLINK",table_export(data,{'columns':['text']},','))
        self.assertNotIn('words',TRANSCRIPT['segments'][1])

    def test_filename_sanitization(self):
        self.assertEqual(filename('../{filename}:bad',TRANSCRIPT),'_meeting_bad')
        self.assertEqual(filename('CON',TRANSCRIPT),'_CON')

    def test_subtitle_splitting(self):
        data=copy.deepcopy(TRANSCRIPT);data['segments'][1]['text']='A longer sentence that should split into many readable subtitle cues.'
        result=subtitle_export(data,{'subtitles':{'maxChars':12,'maxDuration':1,'speakers':False,'behavior':'split'}})
        self.assertGreater(result.count('-->'),2)

    def test_vtt_precision_preserves_standard_timestamp_syntax(self):
        result=subtitle_export(TRANSCRIPT,{'subtitles':{'precision':0,'behavior':'preserve'}},vtt=True)
        self.assertIn('00:00:00.000 --> 00:00:02.000',result)

class UtilityTests(unittest.TestCase):
    def test_model_download_resumes_after_interruption(self):
        from backend.runtime.downloads import download
        content=b'first-halfsecond-half'
        calls=[]
        class Response:
            def __init__(self,offset):
                self.status_code=206 if offset else 200
                self.headers={'Content-Length':str(len(content)-offset),'Content-Range':f'bytes {offset}-{len(content)-1}/{len(content)}'}
                self.offset=offset
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def raise_for_status(self):pass
            def iter_content(self,size):
                if self.offset==0:
                    yield content[:10]
                    raise IOError('Interrupted download')
                yield content[self.offset:]
        def get(url,headers,**kwargs):
            offset=int(headers['Range'].split('=')[1].split('-')[0]) if headers else 0
            calls.append(offset)
            return Response(offset)
        requests=types.SimpleNamespace(get=get,RequestException=RuntimeError)
        filelock=types.SimpleNamespace(FileLock=lambda *args,**kwargs:nullcontext())
        with tempfile.TemporaryDirectory() as temporary, patch.dict(sys.modules,{'requests':requests,'filelock':filelock}), patch('backend.runtime.downloads.time.sleep'):
            target=Path(temporary)/'model.bin'
            download('https://example.test/model',target,hashlib.sha256(content).hexdigest()[:8])
            self.assertEqual(target.read_bytes(),content)
            self.assertEqual(calls,[0,10])
            self.assertFalse(list(Path(temporary).glob('*.partial')))

    def test_protocol_and_settings(self):
        self.assertEqual(decode('{"type":"system","requestId":"one"}')['type'],'system')
        for invalid in ['[]','{}','{"type":1}','{"type":"start","value":NaN}']:
            with self.assertRaises(ValueError):decode(invalid)
        self.assertEqual(validate(SETTINGS),SETTINGS)
        for overrides in [{'outputFormats':[]},{'batchSize':0},{'minSpeakers':3,'maxSpeakers':2},{'align':False},{'temperature':float('nan')}]:
            with self.assertRaises(ValueError):validate({**SETTINGS,**overrides})

    def test_cache_identity_and_atomic_roundtrip(self):
        with tempfile.TemporaryDirectory() as temporary:
            media=Path(temporary)/'input.wav';media.write_bytes(b'content')
            key=cache_key(media,SETTINGS)
            self.assertEqual(key,cache_key(media,{**SETTINGS,'outputFormats':['json'],'diarize':True,'maxSpeakers':3}))
            self.assertNotEqual(key,cache_key(media,{**SETTINGS,'model':'base'}))
            cache=Cache(Path(temporary)/'cache',key);cache.write('final',TRANSCRIPT)
            self.assertEqual(cache.read('final'),TRANSCRIPT)
            self.assertFalse(list(cache.path.glob('*.tmp')))
            with self.assertRaises(ValueError):Cache(temporary,'../escape')

    def test_errors_and_secret_redaction(self):
        self.assertIn('GPU memory',friendly_error(RuntimeError('CUDA out of memory')))
        self.assertIn('authentication failed',friendly_error(RuntimeError('HTTP 401')))
        self.assertIn('does not have access',friendly_error(RuntimeError('HTTP 403')))
        self.assertEqual(redact('token hf_private and another-secret',['another-secret']),'token [REDACTED] and [REDACTED]')

    def test_retry_diarization_reuses_whisper_and_alignment(self):
        from backend.transcription.worker import run
        with tempfile.TemporaryDirectory() as temporary, patch.dict(os.environ,{'TRANSCRIBER_DATA':temporary}):
            source=Path(temporary)/'audio.wav';source.write_bytes(b'audio')
            settings={**SETTINGS,'diarize':True,'diarizationModel':'pyannote/example','outputDirectory':str(Path(temporary)/'out')}
            key=cache_key(source,settings);cache=Cache(Path(temporary)/'cache',key)
            cached={'language':'en','segments':TRANSCRIPT['segments']}
            cache.write('transcription',cached);cache.write('aligned',cached)
            with patch('backend.media.ffmpeg.probe',return_value={'path':str(source),'duration':4}), patch('backend.media.ffmpeg.load_audio',return_value=[0]), patch('backend.transcription.service.device_settings',return_value=('cpu','int8')), patch('backend.transcription.service.transcribe') as transcribe, patch('backend.transcription.alignment.align') as align, patch('backend.transcription.diarization.diarize',return_value=[]) as diarize, patch('backend.transcription.diarization.assign',side_effect=lambda result,turns:result), patch('backend.transcription.worker.emit') as events:
                run({'type':'retryDiarization','jobId':'test','inputFile':str(source),'settings':settings,'cacheKey':key,'token':'hf_private'})
                transcribe.assert_not_called();align.assert_not_called();diarize.assert_called_once()
                self.assertEqual(events.call_args.args[0]['type'],'complete')
                self.assertTrue(cache.read('final'))

    def test_diarization_retry_keeps_edited_transcript_without_intermediates(self):
        from backend.transcription.worker import run
        with tempfile.TemporaryDirectory() as temporary, patch.dict(os.environ, {'TRANSCRIBER_DATA': temporary}):
            source = Path(temporary) / 'source.wav'
            cache = Cache(Path(temporary) / 'cache', 'b' * 64)
            cache.write('final', {**TRANSCRIPT, 'segments': [{'start': 0, 'end': 1, 'text': 'User edits', 'speaker': 'old'}]})
            settings = {**SETTINGS, 'device': 'cpu', 'diarize': True, 'exactSpeakers': 2, 'exportAfterTranscription': False}
            def assign(result, turns):
                self.assertNotIn('speaker', result['segments'][0])
                result['segments'][0]['speaker'] = 'new'
                return result
            with patch('backend.media.ffmpeg.load_audio', return_value=[0]), patch('backend.runtime.gpu.torch_device', return_value='cpu'), patch('backend.transcription.service.transcribe') as transcribe, patch('backend.transcription.diarization.diarize', return_value=[]) as diarize, patch('backend.transcription.diarization.assign', side_effect=assign), patch('backend.transcription.worker.emit') as events:
                run({'type': 'retryDiarization', 'jobId': 'test', 'inputFile': str(source), 'settings': settings, 'cacheKey': 'b' * 64})
                transcribe.assert_not_called()
                self.assertEqual(diarize.call_args.args[1]['exactSpeakers'], 2)
                self.assertEqual(events.call_args.args[0]['type'], 'complete')
                self.assertEqual(cache.read('final')['segments'][0]['text'], 'User edits')
                self.assertEqual(cache.read('final')['speakers'], {'new': 'Speaker 1'})

    def test_in_app_transcription_does_not_export_files(self):
        from backend.transcription.worker import run
        with tempfile.TemporaryDirectory() as temporary, patch.dict(os.environ,{'TRANSCRIBER_DATA':temporary}):
            source=Path(temporary)/'media.wav';source.write_bytes(b'audio')
            settings={**SETTINGS,'exportAfterTranscription':False,'outputFormats':[],'outputDirectory':'','align':False,'wordTimestamps':False}
            key=cache_key(source,settings);cache=Cache(Path(temporary)/'cache',key)
            cache.write('transcription',{'language':'en','segments':[{'start':0,'end':1,'text':'Private transcript'}]})
            with patch('backend.media.ffmpeg.probe',return_value={'path':str(source),'duration':1}), patch('backend.transcription.service.device_settings',return_value=('cpu','int8')), patch('backend.transcription.exporters.export_all') as exports, patch('backend.transcription.worker.emit') as events:
                run({'type':'start','jobId':'test','inputFile':str(source),'settings':settings,'cacheKey':key})
                exports.assert_not_called();self.assertEqual(events.call_args.args[0]['outputs'],[])
                self.assertEqual(cache.read('final')['segments'][0]['text'],'Private transcript')
                self.assertFalse((cache.path/'final.json').exists())

    def test_export_failure_preserves_final_and_intermediates(self):
        from backend.transcription.worker import run
        with tempfile.TemporaryDirectory() as temporary, patch.dict(os.environ,{'TRANSCRIBER_DATA':temporary}):
            cache=Cache(Path(temporary)/'cache','a'*64);cache.write('final',TRANSCRIPT);cache.write('transcription',{})
            with patch('backend.transcription.exporters.export_all',side_effect=PermissionError('Access denied')), patch('backend.transcription.worker.emit') as events:
                run({'type':'export','jobId':'test','settings':{**SETTINGS,'keepIntermediate':False},'cacheKey':'a'*64})
                self.assertEqual(events.call_args.args[0]['type'],'error')
            self.assertIsNotNone(cache.read('final'));self.assertIsNotNone(cache.read('transcription'))

    def test_manual_export_uses_only_saved_transcript_and_preserves_retry_stages(self):
        from backend.transcription.worker import run
        with tempfile.TemporaryDirectory() as temporary, patch.dict(os.environ, {'TRANSCRIBER_DATA': temporary}):
            cache = Cache(Path(temporary) / 'cache', 'b' * 64)
            cache.write('final', TRANSCRIPT)
            cache.write('transcription', {'segments': []})
            with patch('backend.runtime.environment.configure_libraries') as setup, patch('backend.transcription.worker.emit') as events:
                run({'type': 'export', 'jobId': 'test', 'settings': {**SETTINGS, 'outputDirectory': temporary, 'keepIntermediate': False}, 'cacheKey': 'b' * 64})
                setup.assert_not_called()
                result = events.call_args.args[0]
                self.assertEqual(result['type'], 'complete')
                self.assertTrue(Path(result['outputs'][0]).is_file())
            self.assertEqual(cache.read('transcription'), {'segments': []})

class ProtocolIntegrationTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which('ffprobe'),'FFprobe unavailable')
    def test_supervisor_probes_real_wav_over_ndjson(self):
        with tempfile.TemporaryDirectory() as temporary:
            file=Path(temporary)/'test.custom_extension'
            with wave.open(str(file),'wb') as audio:
                audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(b'\x00\x00'*16000)
            child=subprocess.Popen([sys.executable,'-u','backend/main.py'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',env={**os.environ,'TRANSCRIBER_DATA':temporary})
            try:
                self.assertEqual(json.loads(child.stdout.readline())['type'],'ready')
                child.stdin.write(json.dumps({'type':'probe','requestId':'one','path':str(file),'settings':{}})+'\n');child.stdin.flush()
                response=json.loads(child.stdout.readline())
                self.assertEqual(response['requestId'],'one');self.assertEqual(response['data']['mediaType'],'audio');self.assertAlmostEqual(response['data']['duration'],1)
                child.stdin.write('{"type":"shutdown"}\n');child.stdin.flush();child.wait(timeout=15)
                self.assertEqual(child.returncode,0)
            finally:
                if child.poll() is None:child.kill()
                child.communicate(timeout=10)

if __name__=='__main__':unittest.main()
