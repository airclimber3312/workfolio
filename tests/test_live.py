import tempfile
import unittest
import base64
from backend.live import LiveEngine, RATE

class LiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.engine = LiveEngine(self.temp.name, output=lambda e: None)
        for session in ['one', 'two']:
            self.engine.start({'sessionId': session, 'model': 'tiny', 'device': 'cpu', 'latency': 'low'})
    def tearDown(self):
        self.temp.cleanup()
    def add(self, session, track='remote', seconds=2):
        for _ in range(seconds):
            self.engine.audio({'sessionId': session, 'track': track, 'pcm': base64.b64encode(b'\0\0' * RATE).decode(), 'offset': 0})
    def test_round_robin_preserves_sessions_and_tracks(self):
        self.add('one', seconds=4);self.add('two');self.add('one', 'mic')
        first=self.engine.pick();second=self.engine.pick();third=self.engine.pick();fourth=self.engine.pick()
        self.assertEqual([w[0] for w in [first,second,third,fourth]], [('one','remote'),('two','remote'),('one','mic'),('one','remote')])
        self.assertEqual(fourth[2],2)
    def test_flush_short_tail(self):
        self.add('one',seconds=1)
        self.assertTrue(self.engine.pick()[4])
        self.engine.stop('one')
        self.assertEqual(len(self.engine.pick()[1]),RATE)
    def test_model_configuration_is_shared(self):
        with self.assertRaisesRegex(ValueError,'share one model'):
            self.engine.start({'sessionId':'three','model':'large-v3','device':'cpu','latency':'balanced'})
    def test_invalid_pcm_and_source_are_rejected(self):
        with self.assertRaises(ValueError):
            self.engine.audio({'sessionId':'one','track':'remote','pcm':base64.b64encode(b'\0').decode(),'offset':0})
        with self.assertRaises(ValueError):
            self.engine.audio({'sessionId':'one','track':'other','pcm':'','offset':0})
