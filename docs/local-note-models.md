# Local meeting-assistant models

The Notes and Transcript workspaces share the same six actions: meeting minutes, action items, decisions and open questions, follow-up email drafts, questions, and custom instructions. Transcript edits are saved before generation. Review the formatted draft, then save it to Notes or copy it. Notes sources contain the current note and recorded/uploaded media with an actual, nonempty final transcript. Repeated media paths appear once.

## Built-in Qwen

Qwen 2.5 0.5B and 1.5B continue to run through the bundled Python backend on CPU or CUDA. Download them in Models before selecting them. No separate model server is required.

## Ollama models

Open **Models**, filter **AI notes**, and click **Download model**. On Windows x64, Workfolio downloads the official local Ollama runtime if it is missing, verifies its SHA256 digest, unpacks it into the app profile, starts it hidden on `127.0.0.1:11434` with cloud features disabled, then downloads the selected model. You do not need a separate installation for the smaller listed models. The first engine download is about 1.5 GB; model weights are additional. Both transfers show actual byte progress. Interrupted engine downloads resume on retry.

An existing running local Ollama service is reused. Workfolio can also start a standard Windows Ollama installation. **Refresh** checks availability and starts an already installed engine if necessary, but never downloads executable code. Model selection alone does not download anything. After setup and weight downloads, generation works locally/offline. If using a separately installed Ollama service, its own model directory is retained.

App-managed files are stored under the Workfolio profile in `note-runtime` (engine) and `notes-ollama-models` (weights). Workfolio stops only the engine process it launched, including its inference children; it does not terminate an existing user-managed service.

| Choice | Equivalent download command |
| --- | --- |
| Llama 3.2 1B | `ollama pull llama3.2:1b` |
| Llama 3.2 3B | `ollama pull llama3.2:3b` |
| Llama 3.1 8B | `ollama pull llama3.1:8b` |
| DeepSeek R1 distilled 1.5B | `ollama pull deepseek-r1:1.5b` |
| DeepSeek R1 distilled 7B | `ollama pull deepseek-r1:7b` |
| Phi-3 Mini | `ollama pull phi3:mini` |
| Phi-4 Mini | `ollama pull phi4-mini` |
| Phi-4 14B | `ollama pull phi4:14b` |
| Llama 4 Scout, manual download only | `ollama pull llama4:scout` |

The model families and tags are documented in the official [Llama 3.2](https://ollama.com/library/llama3.2), [Llama 3.1](https://ollama.com/library/llama3.1), [DeepSeek R1](https://ollama.com/library/deepseek-r1), [Phi-3](https://ollama.com/library/phi3), [Phi-4 Mini](https://ollama.com/library/phi4-mini), and [Phi-4](https://ollama.com/library/phi4) catalogs. Each model retains its own license; Llama uses Meta's community license.

For an 8 GB GPU, start with a small quantized model such as Phi-4 Mini or Llama 3.2 3B, and use Auto compute. CPU forces CPU execution; GPU requests GPU offload from Ollama, whose available hardware and memory determine actual placement. The adapter releases models after each generation call to avoid keeping their VRAM allocated alongside the recording/transcription engines. Very large meetings take several source-grounded reduction calls rather than silently dropping the end of a transcript.

[Llama 4 Scout](https://ollama.com/library/llama4) is approximately **67 GB** in Ollama's default distribution. It is not an 8 GB model. It requires substantial memory and disk space, so Workfolio displays the manual command instead of offering a one-click download. Phi-4 14B is also a larger option with higher memory requirements. Whisper and Parakeet remain speech recognition choices; they do not generate meeting notes.

Workfolio's Ollama adapter uses only `127.0.0.1:11434`, bypasses HTTP proxies, does not follow redirects, and accepts only the fixed local model catalog. Source text is sent to that local service, not to a cloud endpoint. Model download requests contact the model registry; they do not include note/transcript content. Keep Ollama configured as a local runtime. This integration does not support remote/cloud models or LM Studio endpoints.

## Recording filenames

New captures use `Meeting.webm` and `Meeting.transcript.txt`. If either name already exists, the new capture gets `Meeting (2).webm` and the matching sidecar. UUIDs remain internal recording IDs. Renaming during capture updates the displayed title immediately and defers the media/sidecar move until Stop. Completed renames refuse existing destination files. Old recordings remain compatible; their filenames change only when explicitly renamed.

## Validation and packaging

The production build, 19 TypeScript tests, 27 backend tests, packaged model-controls smoke check, and packaged recording rename checks pass. The official runtime was installed through the manager and its SHA256 was verified. Llama 3.2 1B, DeepSeek R1 distilled 1.5B, and Phi-4 Mini were downloaded and generated actual drafts using the local adapter with CPU requested. These generation checks verify local execution, not note accuracy.

Automatic runtime setup is added in source version 1.2.4. The existing 1.2.2 and 1.2.3 packaged applications predate automatic setup. A local unpacked 1.2.4 build includes it; no GitHub upload is performed. To package 1.2.4 later, rebuild the Python backend with `scripts/build-backend.ps1`, then follow [the manual release guide](manual-release.md). Nothing is automatically pushed or uploaded. To try the source, close the running packaged Workfolio instance and run `npm start` in the project.
