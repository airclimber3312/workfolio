import base64
import unittest
from unittest.mock import patch, Mock
from types import SimpleNamespace
from pathlib import Path
import numpy as np
from backend.streaming import service as live

class Stream:
    def __init__(self):
        self.audio = []
        self.text = ''
        self.finished = False
    def accept_waveform(self, rate, audio):
        assert rate == 16000
        self.audio.extend(audio.tolist())
    def input_finished(self):
        self.finished = True

class Recognizer:
    def is_ready(self, stream):
        return False
    def get_result(self, stream):
        return stream.text
    def is_endpoint(self, stream):
        return stream.text.endswith('.')
    def reset(self, stream):
        stream.text = ''

class StreamingStateTest(unittest.TestCase):
    def test_sentence_case_for_uppercase_streaming_tokens(self):
        self.assertEqual(live.readable_text("I CAN HEAR YOU. I AM READY"),"I can hear you. I am ready")
        self.assertEqual(live.readable_text("Keep Qwen and Alice unchanged"),"Keep Qwen and Alice unchanged")

    def setUp(self):
        live._streams.clear()
        for sid in ('a', 'b'):
            live._streams[sid] = {'recognizer':Recognizer(),'stream':Stream(),'samples':0,'start':0,'provider':'cpu'}
    def message(self, sid, samples):
        return {'sessionId':sid,'audio':base64.b64encode(np.asarray(samples,dtype='<f4').tobytes()).decode()}
    def test_partial_and_final_are_isolated_and_pcm_is_consumed_once(self):
        a = live._streams['a']['stream']
        a.text = 'hello'
        partial = live.feed(self.message('a',[.1,.2]))
        self.assertEqual(partial['partial'],'hello')
        self.assertEqual(partial['segments'],[])
        self.assertEqual(len(a.audio),2)
        self.assertEqual(live._streams['b']['samples'],0)
        a.text = 'hello.'
        final = live.feed(self.message('a',[.3]))
        self.assertEqual(final['segments'][0]['text'],'hello.')
        self.assertEqual(final['segments'][0]['end'],3/16000)
        self.assertEqual(len(a.audio),3)
        a.text = 'last words'
        live.feed(self.message('a',[.4]))
        flushed = live.feed(self.message('a',[]), final=True)
        self.assertEqual(flushed['segments'][0]['text'],'last words')
        self.assertTrue(a.finished)
        self.assertNotIn('a',live._streams)
        self.assertIn('b',live._streams)
    def test_decoder_bias_is_not_shown_for_silence(self):
        live._streams['b']['stream'].text = 'invented speech'
        result = live.feed(self.message('b',np.zeros(4096)))
        self.assertEqual(result['partial'],'')
        self.assertEqual(live.feed(self.message('b',[]),final=True)['segments'],[])
    def test_invalid_frames_do_not_advance_stream(self):
        for samples in ([float('nan')],np.zeros(32001)):
            with self.assertRaises(ValueError):
                live.feed(self.message('a',samples))
        self.assertEqual(live._streams['a']['samples'],0)

class StreamingStartupTest(unittest.TestCase):
    def setUp(self):
        driver=patch('backend.runtime.gpu.driver_available',return_value=True);driver.start();self.addCleanup(driver.stop)
        availability=patch('backend.storage.library.live_complete',return_value=True);availability.start();self.addCleanup(availability.stop)
        live._recognizers.clear()
        live._gpu_unavailable.clear()
        live._streams.clear()
        self.recognizer = Mock()
        self.factory = Mock(return_value=self.recognizer)
        self.sherpa = SimpleNamespace(__version__='1.13.8+cuda12', OnlineRecognizer=SimpleNamespace(from_transducer=self.factory))
        self.torch = SimpleNamespace(cuda=SimpleNamespace(is_available=lambda:True))
        self.folder = Mock()
        self.folder.glob.side_effect = lambda pattern:[Path(pattern.replace('*','-model'))]
        self.folder.__truediv__ = Mock(return_value=Path('tokens.txt'))
    def start(self, device='auto', sid='first'):
        with patch.dict('sys.modules',{'sherpa_onnx':self.sherpa,'torch':self.torch}), patch('backend.runtime.environment.configure_libraries'), patch.object(live,'model_path',return_value=self.folder), patch('backend.core.protocol.emit'):
            return live.start({'sessionId':sid,'settings':{'liveDevice':device}},Path('.'))
    def test_auto_gpu_failure_reuses_model_on_cpu_and_remembers_fallback(self):
        self.factory.side_effect = [RuntimeError('CUDA DLL failed'),self.recognizer]
        result = self.start()
        self.assertEqual(result['provider'],'cpu')
        self.assertIn('Using CPU',result['warning'])
        self.assertEqual([c.kwargs['provider'] for c in self.factory.call_args_list],['cuda','cpu'])
        self.assertEqual(self.start(sid='second')['provider'],'cpu')
        self.assertEqual(self.factory.call_count,2)
        self.assertIsNot(live._streams['first']['stream'],None)
    def test_explicit_gpu_failure_is_actionable_and_does_not_fallback(self):
        self.factory.side_effect = RuntimeError('CUDA DLL failed')
        with self.assertRaisesRegex(ValueError,'model is downloaded'):
            self.start('cuda')
        self.assertEqual(self.factory.call_count,1)
        self.assertNotIn('first',live._streams)
    def test_auto_gpu_success_reports_gpu(self):
        self.assertEqual(self.start(),{'provider':'cuda','warning':None})
    def test_download_failure_has_streaming_specific_error(self):
        with patch.dict('sys.modules',{'sherpa_onnx':self.sherpa,'torch':self.torch}), patch('backend.runtime.environment.configure_libraries'), patch.object(live,'model_path',side_effect=OSError('network failed')):
            with self.assertRaisesRegex(ValueError,'download the streaming model'):
                live.start({'sessionId':'first','settings':{}},Path('.'))
        self.factory.assert_not_called()

if __name__ == '__main__':
    unittest.main()
