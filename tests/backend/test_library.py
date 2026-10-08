import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.storage.library import inventory,prepare,live_complete,remove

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

    def community(self,root=None):
        root=root or self.root
        folder=root/'models/models--pyannote--speaker-diarization-community-1/snapshots/legacy'
        folder.mkdir(parents=True,exist_ok=True)
        (folder/'config.yaml').write_text('pipeline:\n  params:\n    segmentation: $model/segmentation\n    embedding: $model/embedding\n    plda: $model/plda\n')
        for name in ['segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']:
            path=folder/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b'fixture weights')
        return folder
    def test_legacy_speaker_cache_is_available_without_marker_or_network(self):
        self.community()
        with patch('huggingface_hub.snapshot_download',side_effect=AssertionError('No download')):
            self.assertTrue(next(m for m in inventory(self.root) if m['id']=='diarization:pyannote/speaker-diarization-community-1')['installed'])
        self.assertFalse((self.root/'model-library').exists())
    def test_partial_speaker_pipeline_is_not_available(self):
        folder=self.community();(folder/'embedding/pytorch_model.bin').unlink()
        self.assertFalse(next(m for m in inventory(self.root) if m['id']=='diarization:pyannote/speaker-diarization-community-1')['installed'])
    def test_delete_speaker_model_preserves_transcripts_and_other_models(self):
        folder=self.community();keep=self.root/'cache/transcript.json';keep.parent.mkdir();keep.write_text('keep')
        models=remove(self.root,'diarization:pyannote/speaker-diarization-community-1')
        self.assertFalse(folder.exists());self.assertEqual(keep.read_text(),'keep')
        self.assertFalse(next(m for m in models if m['id']=='diarization:pyannote/speaker-diarization-community-1')['installed'])
    def test_note_delete_and_download_again(self):
        target=self.root/'notes-model/local/Qwen2.5-0.5B-Instruct'
        def download(*args):
            target.mkdir(parents=True,exist_ok=True)
            for name in ['model.safetensors','config.json','tokenizer.json','tokenizer_config.json']:(target/name).write_bytes(b'fixture')
        download();self.assertFalse(next(m for m in remove(self.root,'notes:qwen-0.5b') if m['id']=='notes:qwen-0.5b')['installed'])
        with patch('backend.storage.library.model_directory',side_effect=download):self.assertTrue(prepare(self.root,'notes:qwen-0.5b')['installed'])
    def test_deletion_rejects_unknown_paths(self):
        with self.assertRaisesRegex(ValueError,'Unknown model'):remove(self.root,'notes:../../outside')
    def test_shared_speaker_components_are_preserved(self):
        for name in ['pyannote/segmentation-3.0','pyannote/wespeaker-voxceleb-resnet34-LM']:
            folder=self.root/'models'/('models--'+name.replace('/','--'))/'snapshots/main';folder.mkdir(parents=True);(folder/'pytorch_model.bin').write_bytes(b'fixture')
        for name in ['speaker-diarization-3.1','speaker-diarization-community-1']:
            folder=self.root/'models'/('models--pyannote--'+name)/'snapshots/main';folder.mkdir(parents=True);(folder/'config.yaml').write_text('pipeline:\n  params:\n    segmentation: pyannote/segmentation-3.0\n    embedding: pyannote/wespeaker-voxceleb-resnet34-LM\n')
        result=remove(self.root,'diarization:pyannote/speaker-diarization-3.1')
        self.assertTrue(next(m for m in result if m['id']=='diarization:pyannote/speaker-diarization-community-1')['installed'])
