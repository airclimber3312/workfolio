# Workfolio

Workfolio brings recording, live transcription, and rich notes into a redesigned personal desktop workspace. File transcription is one feature within that workspace. On **Transcribe**, the action sits directly below your uploaded files. Model, speaker, and export options are collapsed under **Transcription settings** by default; expand them only when needed. Profiles & applications now manages career profiles, dated job logs, resume/cover-letter generation, match scores and native Google Sheets per profile.

The Electron app uses React + TypeScript + Vite. File transcription uses WhisperX; **live transcription uses stateful sherpa-onnx online Zipformer transducers**, with progressive partial hypotheses and endpoint finalization. It does not simulate streaming by rerunning Whisper on windows. Audio and AI notes are processed locally. Model downloads contact Hugging Face. Career document generation optionally uses your Poe API key and sends only professional profile/job data; profiles use native Google Sheets and Google Drive APIs with a shared service account.

## Profiles, applications and documents

Import your Google service-account JSON key and link each profile to its existing Google Sheet and a Drive for desktop synced local PDF folder plus its matching Google Drive folder URL. Select multiple profiles to paste links once, update the common blacklist together, manage jobs by date, and generate resume/cover-letter PDFs in the selected synced folder. Sheets receive verified Google Drive URLs after sync. Profile facts sync with Info; stack checkboxes sync with Blacklist. Overview displays the existing sheet's bidder-fee calculations. Links keeps the latest three calendar months; older rows move automatically into Links - old. Both tabs load in cached chunks with date/history filters.

Native Google Sheets are the source of truth. XLSX and Drive-for-desktop workbook connections have been removed. Existing sheet formatting, formulas, headers and custom Info fields are preserved. Import the service-account JSON key and share each Sheet with its address.

See [profile-workspace.md](docs/profile-workspace.md) for setup and the Links/archive workflow.
See [Job Links from ChatGPT](docs/job-links-mcp.md) to route source sheets to profiles and run daily imports.

## Recording, live transcription and notes

Open **Recording studio ? New recording**. Choose an entire screen, a window or a Chrome tab, with microphone and captured audio independently. Window selection has one **Choose window** picker, using a dedicated Chromium profile to enable application-scoped audio on supported Windows/Chrome or Edge versions. Enable **Share audio** to capture sound, or leave it unchecked for video only; the app accepts either. Application-scoped audio excludes unrelated apps but may include other windows belonging to the selected application. Chrome tab selection uses the regular browser profile and captures only the chosen tab's audio. Keep the sharing page open during recording. Sources transfer over authenticated loopback WebRTC; no extension is required. Unsupported scoped audio never falls back to desktop loopback. System audio is available for screens, windows and tabs and starts off for windows/tabs and on for entire-screen/audio-only recording. It captures playback from all applications while keeping video limited to the selected source. System audio and tab/window audio are mutually exclusive; microphone audio remains independent. Captions and AI notes turn off automatically when neither captured audio nor microphone is enabled. Renaming a completed recording also renames its media and live-transcript sidecar. During recording the name changes immediately; filenames update safely after the writer closes when recording stops. Select one or several history entries to delete, optionally including saved media and transcript sidecars; notebook notes remain. Active/saving recordings cannot be removed.

Choose defaults and a save folder under **Settings → Recording & streaming**. The default is the Windows Videos folder's `Workfolio` subfolder. Up to eight independent recording sessions can run at once, subject to available compute. Each has its own MediaRecorder and online decoder stream. Encoded WebM chunks are written incrementally, avoiding whole-recording RAM buffering. Completed sessions produce a timestamped `.transcript.txt` sidecar and optional AI notes. Interrupted captures remain on disk. Saved media can also be queued for full file transcription.

Three free streaming choices are included: full English Zipformer (default), lightweight English Zipformer 20M, and bilingual Chinese/English Zipformer. Model language is fixed by the selected model; Whisper's file-language setting does not change it. Models download before audio capture begins. A visible download panel shows transferred bytes and percentage when the server supplies a total, including streaming, file-transcription, and notes models. Streaming captions use sentence case and follow incoming speech; following pauses automatically when you scroll up to read earlier speech and resumes when you return to the bottom. PCM is sent in approximately 256 ms frames, consumed once with retained decoder state. Partial hypotheses update in place; utterances finalize on detected endpoints or stop. Recognition that falls behind halts explicitly while media recording continues; retranscribe the saved file afterward. Model downloads and AI-note generation have separate request executors so they do not block existing streams.

The standard requirements install CPU sherpa-onnx. For a Windows NVIDIA build supporting both CPU and GPU, install the official CUDA 12.8/cuDNN 9 wheel **after** the requirements:

```powershell
.\.venv\Scripts\python.exe -m pip install --force-reinstall "sherpa-onnx==1.13.8+cuda12.cudnn9" -f https://k2-fsa.github.io/sherpa/onnx/cuda.html
```

Streaming GPU support is distinct from Whisper/PyTorch CUDA support. Auto uses CUDA only with a CUDA streaming wheel and available NVIDIA GPU; CPU otherwise. If GPU initialization fails in Auto mode, live transcription falls back to CPU and shows a notice. Explicit CUDA reports an actionable error. Streaming runs in a separate Python process so diagnostics, file transcription, and AI notes cannot load conflicting ONNX Runtime DLLs into it. Torch's bundled CUDA/cuDNN DLLs are added to the process-local library search path. The streaming implementation and available models follow the [sherpa-onnx online-transducer documentation](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/index.html).

The NVIDIA display driver version does not need to match the PyTorch CUDA wheel version. System diagnostics checks the GPU, PyTorch, CTranslate2, and sherpa-onnx separately. If the GPU is detected but PyTorch shows `CPU-only build`, install the CUDA wheels in the build environment and rebuild the backend; changing the driver alone cannot enable a CPU-only wheel. A packaged app uses its bundled Python environment, not `.venv`, so rebuilding is required after changing wheels.

AI meeting notes use free local [Qwen 2.5 instruction models](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct): 1.5B by default, with a lighter 0.5B option. Choose model and CPU/GPU compute under **Settings → Recording & streaming**. A separate notes process avoids native-runtime conflicts and does not block live recognition. After a recording stops, automatic meeting minutes include topics, decisions, action items, and open questions from its timestamped transcript.

**Transcript** has **Create AI meeting notes** for imported audio/video. The saved note stays linked to the original transcript, which is available as a source for all meeting-assistant actions. Transcript playback follows the current passage across pages in a bounded scrolling panel. Manual page navigation pauses following; seeking or enabling Follow playback resumes it. Recording and transcript AI previews render Markdown formatting.

**Notes** includes a rich editor with headings, bold/italic, links, lists, checklists, quotes, and undo/redo. Add images and audio using **Add image or audio**; attachments are copied into the app's `note-assets` folder and remain available if the originals move. Images appear inline and audio has playback controls. Existing plain-text notes remain editable.

The **Meeting assistant** can use current note text or a recording transcript—including screen recordings—to create minutes, extract tasks and decisions, draft follow-up emails, answer questions, or follow custom instructions. Results appear as drafts; add them to your notebook or copy them. Source transcripts remain available for review. Attached image pixels and audio files are not analyzed by this text model; recording actions use the spoken transcript. Review AI output, especially from the smaller model, against the source.

## Use the desktop app

1. Open **Workfolio** from the Windows shortcut or portable executable.
2. Select files or drop them into **Transcribe**. FFprobe checks their content rather than an extension whitelist.
3. Choose an output folder, model, device and language. Enable speaker detection if needed; paste your existing Hugging Face token in **Settings**, save it and test model access.
4. Choose one or more TXT, JSON, SRT, VTT, TSV or CSV formats, then click **Transcribe**.
5. Follow progress in **Jobs**. Open a completed transcript, rename speakers, edit text and **Save edits**.
6. Choose formats in Transcribe/Settings and click **Export more formats** in the transcript, or **Export selected formats** in Jobs. Re-export uses the saved final transcript, including edits.

There is no account-registration or license-acceptance wizard. The token test reports existing model access. A GPU job is run at a time by default; increasing concurrency can exhaust VRAM. Auto selects CUDA independently for each task when its runtime reports support, otherwise CPU. Models are never silently changed.

Source audio/video stays at its original selected path; the app does not copy or export a second video. File export is off by default: transcripts stay in the app database. Enable Export files after transcription to select formats and write files to your chosen output directory, or use Export files in Transcript afterward. Reusable transcript results and model weights are stored in the application profile. Valid settings are saved immediately; the footer and Settings page show save confirmation or validation errors. Language, Whisper model and diarization model use selection-only dropdowns; Auto detect is available for language.

Transcript review defaults to **Flowing paragraphs**, placing clickable timestamps inline and grouping consecutive segments until a speaker change, natural pause or paragraph length break. Each segment's text remains editable without forcing a new row. Cards and Conversation rows remain optional. Only text is editable; timestamps and speaker labels are fixed. The Speaker Manager renames speakers globally. Switching layouts retains edits. Copy uses flowing paragraphs. Video playback supports expansion, seeking and copying the original source path. Existing profiles receive the new light appearance and paragraph layout on their first workspace upgrade while retaining their media/jobs/model settings.

The application retains its previous storage folder, `%APPDATA%\meeting-transcriber`, and installer ID so upgrading to Workfolio preserves settings, jobs, model caches and the encrypted Hugging Face token. The GitHub repository is `airclimber3312/workfolio`; the existing local workspace folder can keep its original name.

## Development setup (Windows x64)

Use Node.js 22.12+ (or a newer supported even-numbered release), Python **3.10–3.13**, and FFmpeg. WhisperX 3.8.6 does not currently support Python 3.14. These commands are for developers/builders; packaged users need no Python or PowerShell.

```powershell
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
# NVIDIA baseline. Install these first so requirements do not select CPU wheels.
.\.venv\Scripts\python.exe -m pip install --upgrade torch==2.8.0+cu128 torchaudio==2.8.0+cu128 torchvision==0.23.0+cu128 --index-url https://download.pytorch.org/whl/cu128 --timeout 120
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

For a CPU-only build, use `https://download.pytorch.org/whl/cpu` for the first install. The declared release baseline is in `backend/requirements.txt`; the resolved Windows CUDA environment is in `backend/requirements-windows-cu128.lock.txt` and can be installed with `pip install -r` without machine-specific wheel paths. Capability detection is dynamic and is not tied to this baseline. Native CUDA DLL requirements depend on the CTranslate2 release. The backend adds PyTorch's `lib` directory to its process-local DLL search path, and System diagnostics show import/compute support problems.

Use a **shared FFmpeg 7.x build** for the pinned TorchCodec 0.7 / PyTorch 2.8 baseline. A static executable is enough for media probing/decoding, but TorchCodec additionally needs compatible libav DLLs. FFmpeg 9 executables alone do not satisfy that baseline. Put `ffmpeg.exe`, `ffprobe.exe` and all supplied DLLs in `resources/ffmpeg`, preserving distributor licenses. `scripts/prepare-ffmpeg.ps1` can copy an extracted archive and record provenance. A custom FFmpeg path is available in Settings; ffprobe must be alongside it.

```powershell
npm run dev        # Vite + Electron, with hot reload in the renderer
npm run build      # Type checking, renderer build and Electron build
npm start          # Build current source, then launch/focus Workfolio
npm test           # Settings/IPC and queue tests
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py" -v
node scripts/ui-smoke.cjs # Electron integration checks; requires test-results/sample.wav
.\.venv\Scripts\python.exe scripts/streaming-smoke.py cpu # Real speech + independent online streams; downloads a free test model
.\.venv\Scripts\python.exe scripts/streaming-smoke.py cuda zipformer-en # Full model + NVIDIA runtime
node scripts/workspace-smoke.cjs # Concurrent recording UI check with fake microphone; run streaming smoke first
node scripts/capture-smoke.cjs # Real Chrome tab audio/video, isolation from another audible tab, rename and save
node scripts/follow-smoke.cjs # Bounded scrolling, seek following and manual page navigation
node scripts/notes-smoke.cjs # Rich notes, copied image/audio, playback, persistence and real meeting assistant
$env:WORKFOLIO_COLD_START='1'; node scripts/workspace-smoke.cjs # Empty model cache, default English model, Auto device, diagnostics completed first
$env:WORKFOLIO_MEETING_NOTES='1'; node scripts/workspace-smoke.cjs # Automatic notebooks from real mic and screen recordings
```

Electron first searches `.venv`, then installed per-user Python interpreters, then PATH. Override with `TRANSCRIBER_PYTHON` or the advanced Python setting. `TRANSCRIBER_PROFILE` selects a separate development profile; it is ignored by packaged builds. Vite listens on loopback only. Electron main-process changes require restarting dev mode.

## Architecture and protocol

```text
electron/           Main process, secure persistence, queue, backend client, preload
shared/             Validated settings, transcript schemas and typed desktop bridge
renderer/src/       Pages, controls, configuration UI and state hook
backend/            NDJSON supervisor, isolated workers, ML stages and exporters
tests/              Unit tests and real FFprobe protocol integration
scripts/            Development launch, UI checks and release preparation
resources/          Bundled backend, shared FFmpeg and license notices
```

The Electron process owns the queue, native dialogs and trusted filesystem paths. A sandboxed renderer uses a narrow preload bridge; Node integration is disabled, context isolation is enabled, IPC senders/inputs are checked and no arbitrary shell API is exposed. Local media URLs resolve only known job IDs. Transcripts default to Documents/Workfolio/Transcripts; other output directories require the native picker. Hugging Face tokens use Electron safeStorage (Windows DPAPI), are stored as encrypted bytes, passed to Python over stdin and redacted from both ordinary and debug logs. Tokens are never included in exported settings.

Electron launches a persistent Python supervisor and communicates with newline-delimited JSON on stdin/stdout. Third-party Python prints go to stderr. Heavy jobs run in isolated subprocesses, so cancellation can terminate inference and active FFmpeg children. The supervisor handles lightweight requests asynchronously. Closing the app shuts down its worker tree. Jobs/settings survive relaunch; interrupted jobs can be retried.

```json
{"type":"start","jobId":"UUID","inputFile":"F:\\meeting.mp4","settings":{"model":"large-v3","device":"auto","outputFormats":["txt","srt"],"outputDirectory":"F:\\transcripts"}}
{"type":"progress","jobId":"UUID","stage":"transcription","progress":0.34,"message":"Transcribing audio"}
{"type":"complete","jobId":"UUID","cacheKey":"SHA256","outputs":["F:\\transcripts\\meeting_transcript.txt"]}
```

Actual commands include all validated settings. RPC requests carry `requestId`; replies are `{type:"response",requestId,data}` or a friendly `error`. Commands include probe/system/models/testToken/transcript/saveTranscript, start/cancel, retryDiarization/export and shutdown. Progress callbacks are used when supported by the installed WhisperX version; older versions report stage transitions. Overall percentages are stage-weighted estimates, not a time-to-completion promise. Download time is indeterminate. Jobs show elapsed time; no unreliable ETA is displayed.

## Recovery, editing and export

Cache keys include file path, size, nanosecond mtime, sampled content and transcription-relevant settings. Output formats and speaker counts do **not** invalidate transcription. Processing cache directories contain intermediate JSON files: metadata, transcription, aligned and diarization (with a separate settings signature). Final editable transcripts live in workspace.sqlite. A full retry recalculates the identity; **Retry diarization** preserves transcription/alignment while applying the currently selected speaker counts/model. Changed transcription settings never get mislabelled as the provenance of a diarization retry. **Retry export** and new formats read the final transcript from SQLite without inference.

Disabling Keep intermediate results removes intermediate files only after successful transcription or export. The final transcript remains. After clearing intermediate results, retrying diarization requires another transcription; the GUI explains this. Clearing the entire transcript cache requires confirmation, is blocked during queued/running work and leaves exported files intact. Deleting a model requires confirmation and forces download next use.

Edits stay in memory until Save edits; export saves pending edits first. Speaker names apply globally through the Speaker Manager. Segment timestamps and speaker assignments are read-only in the transcript views. Editing segment text clears its old word timing/confidence to prevent stale timing in exports. Long transcripts are paginated in groups of 100 to keep editing responsive. Search applies to the entire transcript. The optional Chromium player cannot decode every format FFmpeg can transcribe; unsupported playback is reported without blocking editing or export.

TXT supports conversation/timestamped layouts and same-speaker merging. SRT uses standard millisecond/comma timestamps. VTT precision controls rounding while preserving the required three fractional digits. Subtitle splitting uses aligned word times, or proportional timing for unaligned/edited text; preserve mode intentionally ignores the maximum cue duration. JSON exports a speaker array with IDs/names; flags control words, speaker IDs/names, confidence and provenance. CSV/TSV columns are selectable, quoting is handled by Python's csv module and formula-like text is prefixed to prevent spreadsheet formula execution. Missing confidence stays blank. Filename templates are sanitized for Windows reserved names/characters. Existing outputs get a numeric suffix unless overwrite is enabled; writes are committed from temporary files.

## Windows release build

Build on Windows x64 with the intended CPU/CUDA wheel set. The Python runtime is bundled using PyInstaller onedir; there is no target-machine Python requirement. ML models are downloaded to the user's cache after installation.

```powershell
.\scripts\build-backend.ps1
# resources/ffmpeg must contain the compatible shared build and its licenses.
npm run package:dir  # Portable release/workfolio/workfolio-1.3.0/win-unpacked/Workfolio.exe
npm run package:win  # Offline NSIS installer + adjacent .7z payload in release/workfolio/workfolio-1.3.0/nsis-web/
npm run package:win:embedded # Optional single-file NSIS for smaller CPU builds
```

The packager refuses to proceed without the real backend executable, ffmpeg, ffprobe and FFmpeg notice. Preserve the `_internal` folder produced by PyInstaller. CUDA builds are large and exceed embedded NSIS payload limits. The default uses NSIS's local sidecar-package support: distribute **both Setup.exe and its .7z file in the same folder**. Users double-click Setup.exe; it verifies and extracts the local package. A missing package is reported before installation; it does not need a web host. `package:win:embedded` is available for a smaller CPU runtime.

Sign the application and installer using your organization’s electron-builder certificate configuration before public distribution. Build and test the exact packaged runtime on a clean Windows 10/11 machine without Python, including CPU fallback and NVIDIA CUDA inference. Do not claim a source build alone is a tested release.

Preserve FFmpeg LGPL notices/source availability and replaceable DLLs, plus the separate licenses of Electron, Python, PyTorch, CTranslate2, pyannote, WhisperX and their dependencies. The app's own source is MIT; third-party libraries retain their licenses. Secure token decryption is tied to the OS user profile; copying token.enc to another machine is not a supported migration path.

API references: [WhisperX](https://github.com/m-bain/whisperX), [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [TorchCodec compatibility](https://github.com/pytorch/torchcodec#compatibility-with-torch-versions). This implementation does not expose a mock transcription mode.

## Personal workspace

The workspace includes true streaming recording captions, meeting AI notes, a rich notebook, file transcription with flowing synchronized text, and a collapsible sidebar. Email, calendar, and OAuth account connections have been removed; Workfolio focuses on recording, transcription, and local notes.

The 1.3.0 workspace and runtime-setup update is built locally as an unpacked app; no GitHub upload is performed. If a packaged version is published later, its assets include the Windows installer, numbered payload parts, a manifest, and a PowerShell preparation script. Download all assets into one folder, then run `powershell -NoProfile -ExecutionPolicy Bypass -File .\Prepare-Workfolio-1.3.0.ps1`. It verifies and joins the parts into the original adjacent `.7z` payload. Then run `Workfolio-1.3.0-Setup.exe`. For an extracted app, add `-Extract` to the preparation command; it verifies the included `7za.exe` and extracts a portable application folder. The payload is split only for GitHub asset size limits; installed code and dependencies are complete. The build is unsigned.

Packaged versions use separate `workfolio-<version>` folders, so building an update does not overwrite a running app. Release preparation after packaging: `node scripts/prepare-release-assets.cjs`. Test the preparation script and the packaged executable before publication.

## Architecture and speech models

See [architecture](docs/architecture.md) for source boundaries, IPC/process isolation, storage and deletion semantics. See [speech models](docs/speech-models.md) for streaming versus phrase captions, model licenses and optional Canary-Qwen setup.

The previous local 1.2.2 build includes an installer and an extracted app at `release/workfolio/workfolio-1.2.2/win-unpacked/Workfolio.exe`. Test results are disposable and excluded from distribution. Run `npm run test:fixtures` before UI smoke tests after cleanup. After packaging and verifying the current source version, `npm run clean:artifacts` removes test outputs, duplicated backend build intermediates and older local release versions, keeping the current release and extracted app. Installed-app data, recording folders and source code are unaffected.

For manual packaging and GitHub publication, see [the release guide](docs/manual-release.md). Packaging and uploading are separate steps.

Select a microphone, USB/line-in or virtual audio input in recording setup, or save a default input in Settings. Use **Detect devices** to reveal names. System audio uses the Windows default playback device; the studio includes a Windows Sound settings shortcut to change it before recording.

Local note models and the full transcript meeting assistant: [setup and usage](docs/local-note-models.md).

The meeting assistant offers Phi-4 Mini locally and Poe, OpenAI, OpenRouter or Claude through encrypted API credentials. Download Phi-4 Mini in Models; the local engine binds loopback. Prepare file-transcription voice detection and alignment support in Models before first use.

Recording history supports search and pagination. Add or remove tags in the selected recording or transcript. Search names and tags as ordinary words, or use `#work` / `tag:work` for an exact tag filter; combine tags and words to narrow results. Recording tags carry into new file-transcription jobs and can then be edited independently. Tags stay in local history metadata, including while recording; they do not change media filenames.

Tag editors use compact removable chips in a single input. Focus the input to preview tags already used in recordings and transcription jobs. Click a suggestion or use arrow keys and Enter; add new tags with Enter or comma.


## SQLite storage (1.3.0)

The canonical metadata database is `%APPDATA%/meeting-transcriber/workspace.sqlite`. It stores settings, notes, attachment metadata, recording history and finalized live-caption segments, transcription history, tags and editable final transcripts. Media and note attachment files remain in their existing folders; intermediate inference caches remain disposable files. Credentials remain in OS-encrypted storage.

The first 1.3.0 launch imports existing JSON metadata and final transcript caches in a transaction. The original JSON files are retained as migration backups and are no longer updated. Continue using 1.3.0 or newer: older versions read those stale JSON backups. Close the app before copying its database and attachment folders for backup; when backing up while it is running, include SQLite WAL files as well. See [storage details](docs/storage.md).

Delete transcript history directly from Transcript or Queue & history. The confirmation has separate unchecked options to delete original video/audio and to delete cached transcript data plus registered exports. History-only deletion retains those files/data. Notes and their attachments are retained and detached from deleted history. Active jobs, active recordings and files/cache shared with another job are protected.


Career batch automation (v1.7.0): paste jobs once into selected Google Sheets, update common blacklist cells together, generate salaries and tailored resume/cover documents, and write Drive links and status into Links. Configure the shared Poe key in Settings and per-profile models/prompts in AI & templates. The default document layouts retain the supplied HTML structure. See [the career workflow guide](docs/profile-workspace.md) and [AI JSON example](docs/templates/ai-response-example.json).

Settings / Recording includes Enable live captions for recordings. Disabling it skips streaming recognition and automatic meeting notes for new recordings; recording media and later file transcription remain available.
