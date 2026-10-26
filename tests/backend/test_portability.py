import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock,patch
from backend.runtime.gpu import _nvidia_smi, torch_device
from backend.runtime.system_check import gpu_fixes
from backend.transcription.service import device_settings
from backend.storage.support import alignment_ready

class PortabilityTests(unittest.TestCase):
    @unittest.skipUnless(os.name == 'nt', 'Windows driver path')
    def test_nvidia_smi_uses_standard_windows_location_when_path_omits_it(self):
        with tempfile.TemporaryDirectory() as root:
            binary=Path(root)/'System32'/'nvidia-smi.exe'
            binary.parent.mkdir()
            binary.touch()
            with patch('backend.runtime.gpu.shutil.which',return_value=None),patch.dict('os.environ',{'SystemRoot':root}):
                self.assertEqual(_nvidia_smi(),str(binary))

    def test_gpu_diagnostics_distinguish_cpu_wheels_from_driver(self):
        result={'nvidiaDetected':True,'cudaVersion':None,'cudaRuntimes':{'torch':False,'transcription':True,'live':False},'packages':{'torch':{'working':True},'sherpa-onnx':{'working':True}}}
        fixes=gpu_fixes(result)
        self.assertTrue(any('CPU-only build' in fix for fix in fixes))
        self.assertTrue(any('CPU-only sherpa-onnx' in fix for fix in fixes))
        self.assertFalse(any('CTranslate2' in fix for fix in fixes))
        result['cudaRuntimes']={'torch':True,'transcription':True,'live':True}
        self.assertEqual(gpu_fixes(result),[])

    def test_transcription_cuda_does_not_depend_on_torch_cuda(self):
        ct=SimpleNamespace(get_cuda_device_count=lambda:1,get_supported_compute_types=lambda device:{'float16','int8','float32'})
        with patch.dict('sys.modules',{'ctranslate2':ct,'torch':SimpleNamespace(cuda=SimpleNamespace(is_available=lambda:False))}):
            self.assertEqual(device_settings({'device':'auto','computeType':'auto'}),('cuda','float16'))
            self.assertEqual(torch_device('auto'),'cpu')

    def test_broken_cuda_runtime_falls_back_to_cpu(self):
        ct=SimpleNamespace(get_cuda_device_count=Mock(side_effect=RuntimeError('Driver incompatible')),get_supported_compute_types=lambda device:{'int8','float32'})
        with patch.dict('sys.modules',{'ctranslate2':ct}):
            self.assertEqual(device_settings({'device':'auto'}),('cpu','int8'))
            with self.assertRaisesRegex(ValueError,'CUDA is not available'):device_settings({'device':'cuda'})

    def test_explicit_cpu_never_probes_a_broken_cuda_driver(self):
        ct=SimpleNamespace(get_cuda_device_count=Mock(side_effect=AssertionError('CPU must not probe CUDA')),get_supported_compute_types=lambda device:{'int8','float32'})
        with patch.dict('sys.modules',{'ctranslate2':ct}):
            self.assertEqual(device_settings({'device':'cpu'}),('cpu','int8'))
            ct.get_cuda_device_count.assert_not_called()

    def test_alignment_readiness_checks_actual_files_without_network(self):
        with tempfile.TemporaryDirectory() as root:
            folder=Path(root)/'alignment-models'/'en';folder.mkdir(parents=True)
            self.assertFalse(alignment_ready(root,'en'))
            (folder/'weights.bin').write_bytes(b'weights')
            (folder/'ready.json').write_text(json.dumps({'weights.bin':7}))
            self.assertTrue(alignment_ready(root,'en'))
            (folder/'weights.bin').write_bytes(b'broken')
            self.assertFalse(alignment_ready(root,'en'))

    def test_diarization_exact_count_and_gpu_fallback(self):
        from backend.transcription.diarization import diarize
        calls=[]
        class Pipeline:
            def __init__(self,model_name,device,token=None,cache_dir=None):
                calls.append(device)
                if device=='cuda':raise RuntimeError('CUDA library missing')
            def __call__(self,audio,**options):
                self.options=options
                self_outer.assertEqual(options,{'num_speakers':2})
                return SimpleNamespace(itertuples=lambda:[SimpleNamespace(start=0,end=1,speaker='A')])
        self_outer=self
        with patch.dict('os.environ',{'TRANSCRIBER_DATA':'.'}),patch('backend.storage.speaker_models.pipeline_files',return_value=[Path('cached')]),patch.dict('sys.modules',{'whisperx.diarize':SimpleNamespace(DiarizationPipeline=Pipeline)}),patch('backend.transcription.diarization.release'),patch('backend.core.protocol.emit'):
            result=diarize([0],{'diarizationModel':'pyannote/example','exactSpeakers':2,'minSpeakers':3,'maxSpeakers':4,'device':'auto'},None,'cuda',Mock())
        self.assertEqual(calls,['cuda','cpu']);self.assertEqual(result[0]['speaker'],'A')
