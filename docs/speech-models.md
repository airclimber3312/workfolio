# Local speech models

All bundled caption choices run locally, with weights downloaded on first use and visible progress. There are no paid APIs. GPU inference requires the CUDA-enabled sherpa-onnx wheel; CPU-only builds retain CPU recognition. INT8 reduces storage and memory, but performance depends on the actual CPU/GPU and simultaneous workload.

| Choice | Mode | Windows compute | Language |
| --- | --- | --- | --- |
| Zipformer | Stateful streaming | CPU / CUDA | English; separate Chinese+English choice |
| Moonshine Tiny/Small/Medium Streaming | Stateful streaming | CPU native runtime | English |
| Nemotron Speech 0.6B INT8 | Cache-aware streaming, 560ms chunks | CPU / CUDA | English |
| Nemotron 3.5 0.6B INT8 | Cache-aware streaming, 560ms chunks | CPU / CUDA | Multilingual |
| Parakeet Unified 0.6B INT8 | Buffered streaming export, 560ms latency; may fall behind | CPU / CUDA | English |
| Parakeet TDT 0.6B v3 INT8 | Bounded phrases; completes after silence or 15s | CPU / CUDA | 25 European languages |
| SenseVoice Small INT8 | Bounded phrases | CPU / CUDA | Chinese, English, Japanese, Korean, Cantonese |
| Qwen3-ASR 0.6B INT8 | Bounded phrases in this runtime | CPU / CUDA | Multilingual |
| Whisper Large V3 Turbo | Bounded phrases; not a streaming model | CPU / CUDA | Multilingual |
| Canary-Qwen 2.5B | Optional offline file transcription | Separate NeMo runtime | English only |

Select live models in Settings or directly in New recording. Phrase models intentionally do not produce speculative partial captions. Their processing delay comes after a pause and can be noticeable on CPU. Never describe their mode as cache-aware streaming. If live inference falls behind, media keeps recording and the app reports the caption failure; use file transcription afterward.

Parakeet Realtime EOU 120M is a real streaming model, but is not included as a selectable option: the shipped Windows runtime does not yet have a verified compatible exported artifact for it. Its official NeMo path requires a different integration. Do not substitute the TDT checkpoint or add a nonfunctional menu entry.

## Canary-Qwen optional setup

There is no official smaller Canary-Qwen checkpoint or verified 4-bit Windows runtime here. The full 2.5B model uses BF16 on supported NVIDIA GPUs, FP16 otherwise, and FP32 on CPU. CPU inference is slow. Do not confuse this model with Qwen3-ASR 0.6B or multilingual Canary-1B.

Use an independent Python 3.12 environment with NVIDIA NeMo SALM support. Do not install NeMo into Workfolio's `.venv`, because it can replace WhisperX's dependency pins. NVIDIA's documented installation is:

```powershell
python -m venv .venv-canary
.\.venv-canary\Scripts\python.exe -m pip install --upgrade pip
# Install a compatible PyTorch/torchaudio pair for your CPU or CUDA system first.
.\.venv-canary\Scripts\python.exe -m pip install "nemo_toolkit[asr,tts] @ git+https://github.com/NVIDIA/NeMo.git"
.\.venv-canary\Scripts\python.exe -c "from nemo.collections.speechlm2.models import SALM; import torch; print(torch.cuda.is_available())"
```

NeMo's full extras currently contain dependencies that may require platform-specific build tools on Windows. The integration is optional and is not bundled or claimed as a tested NeMo distribution. An import failure is a runtime setup failure, not a model download failure. Resolve those dependencies in the separate environment before selecting Canary-Qwen.

In Settings > Canary-Qwen runtime, enter the absolute Python executable path and click **Test Canary-Qwen runtime**. The test checks SALM imports and reports CUDA availability without downloading weights. Then choose `canary-qwen-2.5b` under file Transcription model, use English/Auto language, and transcribe a short English clip. Model downloads are cached separately and forwarded to the progress UI. File jobs retain normal alignment, diarization, editing, export and AI-note actions. Whisper decoding settings do not apply to SALM.

## Sources and licensing

- [Moonshine Voice](https://github.com/moonshine-ai/moonshine): streaming English models/runtime MIT.
- [Nemotron Speech Streaming](https://huggingface.co/nvidia/nemotron-speech-streaming-en-0.6b), [Nemotron 3.5](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b), [Parakeet Unified](https://huggingface.co/nvidia/parakeet-unified-en-0.6b), and [Realtime EOU](https://huggingface.co/nvidia/parakeet_realtime_eou_120m-v1): NVIDIA Open Model License; retain their terms/attribution.
- [Parakeet TDT v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) and [Canary-Qwen](https://huggingface.co/nvidia/canary-qwen-2.5b): CC BY 4.0; attribution required.
- [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) and [SenseVoice](https://github.com/FunAudioLLM/SenseVoice): see original model/repository licenses.
- [Whisper](https://github.com/openai/whisper): MIT.
- [sherpa-onnx Nemotron exports](https://k2-fsa.github.io/sherpa/onnx/nemo/nemotron-streaming.html) and [model releases](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models): the app downloads known exports, not untrusted model code.
