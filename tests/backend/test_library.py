import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.storage.library import inventory,prepare,live_complete

class ModelLibraryTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
    def test_inventory_never_downloads_and_partial_weights_are_disabled(self):
        target=self.root/'notes-model/local/Qwen2.5-0.5B-Instruct';target.mkdir(parents=True)
        (target/'model.safetensors').write_bytes(b'partial')
        with patch('huggingface_hub.snapshot_download',side_effect=AssertionError('No network')):
            models=inventory(self.root)
        self.assertFalse(next(m for m in models if m['id']=='notes:qwen-0.5b')['installed'])
    def test_reuses_complete_qwen_without_download(self):
        target=self.root/'notes-model/local/Qwen2.5-0.5B-Instruct';target.mkdir(parents=True)
        for name in ['model.safetensors','config.json','tokenizer.json','tokenizer_config.json']:(target/name).write_bytes(b'fixture')
        with patch('backend.storage.library.model_directory',side_effect=AssertionError('Already downloaded')):
            self.assertTrue(prepare(self.root,'notes:qwen-0.5b')['installed'])
    def test_explicit_download_does_not_enable_incomplete_model(self):
        with patch('backend.storage.library.model_directory') as download:
            with self.assertRaisesRegex(ValueError,'incomplete'):prepare(self.root,'notes:qwen-0.5b')
            download.assert_called_once()
    def test_unknown_model_rejected_before_downloading(self):
        with patch('backend.storage.library.model_directory') as download:
            with self.assertRaisesRegex(ValueError,'Unknown model'):prepare(self.root,'notes:arbitrary/model')
            download.assert_not_called()
    def test_live_requires_every_component(self):
        from backend.streaming.service import MODELS
        folder=self.root/'streaming-models'/MODELS['zipformer-en'];folder.mkdir(parents=True)
        for name in ['tokens.txt','encoder.onnx','decoder.onnx']:(folder/name).write_bytes(b'fixture')
        self.assertFalse(live_complete(self.root,'zipformer-en'))
        (folder/'joiner.onnx').write_bytes(b'fixture');self.assertTrue(live_complete(self.root,'zipformer-en'))
