# Meeting assistant models

Notes and Transcript share six actions: meeting minutes, action items, decisions and open questions, follow-up email drafts, questions, and custom instructions. The assistant includes current transcript edits without saving the transcript. Only **Save edits** persists those edits. Review drafts before saving them to Notes or copying them.

## Local model

The local selector offers **Phi-4 Mini**. In **Models > AI notes**, download the model explicitly. If necessary, Workfolio first installs a verified local Ollama runtime, then downloads the model weights. The engine binds to `127.0.0.1:11434`; a running local Ollama service can be reused. These are separate downloads with progress. After preparation, local generation works offline.

App-managed files live under `note-runtime` and `notes-ollama-models` in the app profile. Workfolio stops only the engine it started. Existing legacy model files are preserved, but their variants are no longer offered in the selectors.

## Cloud providers

In Settings, save API keys for **Poe**, **OpenAI**, **OpenRouter**, or **Claude / Anthropic**. Poe uses the same encrypted credential as career document generation. Credentials remain in the main process, use OS encryption, and are excluded from backups. Re-enter keys on a different Windows account/computer.

Select the provider and a text model from its model dropdown. Model lists are loaded from the provider; model names cannot be typed into an editable box. Choose a model before generating. Transcript or note text is sent to the selected provider only when generating, including when cloud AI notes were explicitly enabled for a recording. Compute settings apply to the local model.

OpenAI uses its [Chat Completions API](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create); Poe uses its [compatible API](https://creator.poe.com/api-reference/overview); Claude uses its [Messages API](https://platform.claude.com/docs/en/api/messages/create); OpenRouter exposes its [model catalog](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties).

## Live captions and file transcription

The caption selector offers **NVIDIA Nemotron Streaming 0.6B INT8**. Speaker detection offers **pyannote speaker-diarization-community-1**. File transcription retains the Whisper speech-model selection.

Speech recognition, voice detection, word alignment, and speaker detection have separate weights. New file-speech downloads also prepare Silero voice detection and alignment for the selected language (English when language is Auto). Existing speech downloads may need the explicitly labeled **Voice detection support** and **Word alignment support** items in Models.

Prepare dependencies before transcribing. Transcription workers use offline caches and never silently download missing support. For Auto language, a newly detected language may require its alignment support: select that language in Settings, refresh Models, download the support, then retry. The completed speech stage remains cached. Disabling alignment also disables word timestamps.

Speaker-detection download requires Hugging Face access approval and a token on each new computer. A fully cached pipeline can run offline without a token. Temporary speaker detection/count controls above Transcribe affect only that batch. Leaving the count empty selects Auto.

System diagnostics distinguish NVIDIA driver detection from file, live-caption, and PyTorch GPU runtimes. Auto uses CPU when GPU initialization or inference fails. Explicit CUDA reports an error instead of silently changing the requested device. Driver and hardware compatibility remain necessary; installing a different CUDA toolkit does not replace the app's bundled runtime.
