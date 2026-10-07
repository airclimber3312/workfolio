# Workfolio


## Workfolio 1.1 workspace expansion

Workfolio adds a local SQLite workspace for Home, Meetings, Live, Recordings, Transcripts, Email, Calendar, Jobs, Profiles, Notes, and Accounts while preserving the original transcription/model/settings tools. The file queue is **Processing**. General is always available; profile assignment is optional. Jobs/companies/applications are a basic manual foundation.

- [Accounts and configurable OAuth client IDs](docs/ACCOUNTS.md)
- [Recording, Chrome extension, video/log locations](docs/RECORDING.md)

Adapters perform real API/IMAP/SMTP/CalDAV operations; normal profiles contain no seeded sample account data. Account sign-in/sync requires your registrations and has not been verified with your accounts. Desktop checks use isolated test profiles.

SQLite runs in a worker with WAL, foreign keys, parameterized operations, and FTS5. Existing settings, processing jobs, Hugging Face credentials, models and caches are preserved. Live inference uses one shared Python worker, finalization reuses WhisperX, and application capture uses an owned WASAPI helper without global fallback. Notifications are optional/configurable.

Workfolio is a personal workspace for career profiles, communications, meetings and notes. This release implements local transcription, alignment, speaker detection and transcript review. Planned expansion covers profile-specific job applications, resumes, job links and results; calendar management; email management; audio/video call recording with real-time transcription; and note taking.

An Electron desktop application for local audio/video transcription, word alignment and speaker diarization. The renderer is React + TypeScript + Vite; the Python backend calls WhisperX APIs directly. No transcription service or audio upload is used. Initial model downloads and the optional token-access test contact Hugging Face.

## Use the desktop app

1. Open **Workfolio** from the Windows shortcut or portable executable.
2. Select files or drop them into **Transcribe**. FFprobe checks their content rather than an extension whitelist.
3. Choose an output folder, model, device and language. Enable speaker detection if needed; paste your existing Hugging Face token in **Settings**, save it and test model access.
4. Choose one or more TXT, JSON, SRT, VTT, TSV or CSV formats, then click **Transcribe**.
5. Follow progress in **Processing**. Open a completed transcript, rename speakers, edit text and **Save edits**.
6. Choose formats in Transcribe/Settings and click **Export more formats** in the transcript, or **Export selected formats** in Processing. Re-export uses the saved final transcript, including edits.

There is no account-registration or license-acceptance wizard. The token test reports existing model access. A GPU job is run at a time by default; increasing concurrency can exhaust VRAM. Auto selects CUDA when both PyTorch and CTranslate2 report support, otherwise CPU. Models are never silently changed.

Source audio/video stays at its original selected path; the app does not copy or export a second video. Transcript files go to your chosen output directory. Reusable transcript results and model weights are stored in the application profile. Valid settings are saved immediately; the footer and Settings page show save confirmation or validation errors. Language, Whisper model and diarization model use selection-only dropdowns; Auto detect is available for language.

Transcript review offers **Cards** and **Conversation** views. Conversation displays `[time] Speaker: text`, omitting the speaker when unavailable. Only transcript text is editable within either view; timestamps and speaker labels are fixed. Use the separate Speaker Manager to rename detected speakers. View selection is saved, and switching views retains unsaved text edits. Video playback is larger by default and has an **Expand video** control. The original source path appears above the player and can be copied.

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

For a CPU-only build, use `https://download.pytorch.org/whl/cpu` for the first install. The declared release baseline is in `backend/requirements.txt`; a resolved platform lock is generated after installation. Capability detection is dynamic and is not tied to this baseline. Native CUDA DLL requirements depend on the CTranslate2 release. The backend adds PyTorch's `lib` directory to its process-local DLL search path, and System diagnostics show import/compute support problems.

Use a **shared FFmpeg 7.x build** for the pinned TorchCodec 0.7 / PyTorch 2.8 baseline. A static executable is enough for media probing/decoding, but TorchCodec additionally needs compatible libav DLLs. FFmpeg 9 executables alone do not satisfy that baseline. Put `ffmpeg.exe`, `ffprobe.exe` and all supplied DLLs in `resources/ffmpeg`, preserving distributor licenses. `scripts/prepare-ffmpeg.ps1` can copy an extracted archive and record provenance. A custom FFmpeg path is available in Settings; ffprobe must be alongside it.

```powershell
npm run dev        # Vite + Electron, with hot reload in the renderer
npm run build      # Type checking, renderer build and Electron build
npm start          # Launch the built desktop application
npm test           # Settings/IPC and queue tests
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py" -v
node scripts/ui-smoke.cjs # Electron integration checks; requires test-results/sample.wav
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

The Electron process owns the queue, native dialogs and trusted filesystem paths. A sandboxed renderer uses a narrow preload bridge; Node integration is disabled, context isolation is enabled, IPC senders/inputs are checked and no arbitrary shell API is exposed. Local media URLs resolve only known job IDs. New output directories require the native picker. Hugging Face tokens use Electron safeStorage (Windows DPAPI), are stored as encrypted bytes, passed to Python over stdin and redacted from both ordinary and debug logs. Tokens are never included in exported settings.

Electron launches a persistent Python supervisor and communicates with newline-delimited JSON on stdin/stdout. Third-party Python prints go to stderr. Heavy jobs run in isolated subprocesses, so cancellation can terminate inference and active FFmpeg children. The supervisor handles lightweight requests asynchronously. Closing the app shuts down its worker tree. Jobs/settings survive relaunch; interrupted jobs can be retried.

```json
{"type":"start","jobId":"UUID","inputFile":"F:\\meeting.mp4","settings":{"model":"large-v3","device":"auto","outputFormats":["txt","srt"],"outputDirectory":"F:\\transcripts"}}
{"type":"progress","jobId":"UUID","stage":"transcription","progress":0.34,"message":"Transcribing audio"}
{"type":"complete","jobId":"UUID","cacheKey":"SHA256","outputs":["F:\\transcripts\\meeting_transcript.txt"]}
```

Actual commands include all validated settings. RPC requests carry `requestId`; replies are `{type:"response",requestId,data}` or a friendly `error`. Commands include probe/system/models/testToken/transcript/saveTranscript, start/cancel, retryDiarization/export and shutdown. Progress callbacks are used when supported by the installed WhisperX version; older versions report stage transitions. Overall percentages are stage-weighted estimates, not a time-to-completion promise. Download time is indeterminate. Jobs show elapsed time; no unreliable ETA is displayed.

## Recovery, editing and export

Cache keys include file path, size, nanosecond mtime, sampled content and transcription-relevant settings. Output formats and speaker counts do **not** invalidate transcription. Each cache directory contains atomic JSON files: metadata, transcription, aligned, diarization (with a separate settings signature) and final. A full retry recalculates the identity; **Retry diarization** preserves transcription/alignment while applying the currently selected speaker counts/model. Changed transcription settings never get mislabelled as the provenance of a diarization retry. **Retry export** and new formats read final.json without inference.

Disabling Keep intermediate results removes intermediate files only after successful export. The final transcript remains. After clearing intermediate results, retrying diarization requires another transcription; the GUI explains this. Clearing the entire transcript cache requires confirmation, is blocked during queued/running work and leaves exported files intact. Deleting a model requires confirmation and forces download next use.

Edits stay in memory until Save edits; export saves pending edits first. Speaker names apply globally through the Speaker Manager. Segment timestamps and speaker assignments are read-only in the transcript views. Editing segment text clears its old word timing/confidence to prevent stale timing in exports. Long transcripts are paginated in groups of 100 to keep editing responsive. Search applies to the entire transcript. The optional Chromium player cannot decode every format FFmpeg can transcribe; unsupported playback is reported without blocking editing or export.

TXT supports conversation/timestamped layouts and same-speaker merging. SRT uses standard millisecond/comma timestamps. VTT precision controls rounding while preserving the required three fractional digits. Subtitle splitting uses aligned word times, or proportional timing for unaligned/edited text; preserve mode intentionally ignores the maximum cue duration. JSON exports a speaker array with IDs/names; flags control words, speaker IDs/names, confidence and provenance. CSV/TSV columns are selectable, quoting is handled by Python's csv module and formula-like text is prefixed to prevent spreadsheet formula execution. Missing confidence stays blank. Filename templates are sanitized for Windows reserved names/characters. Existing outputs get a numeric suffix unless overwrite is enabled; writes are committed from temporary files.

## Windows release build

Build on Windows x64 with the intended CPU/CUDA wheel set. The Python runtime is bundled using PyInstaller onedir; there is no target-machine Python requirement. ML models are downloaded to the user's cache after installation.

```powershell
.\scripts\build-backend.ps1
npm run build:capture
node scripts/collect-js-licenses.cjs
# resources/ffmpeg must contain the compatible shared build and its licenses.
npm run package:dir  # Portable release/workfolio/win-unpacked/Workfolio.exe
npm run package:win  # Offline NSIS installer + adjacent .7z payload in release/workfolio/nsis-web/
npm run package:win:embedded # Optional single-file NSIS for smaller CPU builds
```

The packager refuses to proceed without the real backend executable, ffmpeg, ffprobe and FFmpeg notice. Preserve the `_internal` folder produced by PyInstaller. CUDA builds are large and exceed embedded NSIS payload limits. The default uses NSIS's local sidecar-package support: distribute **both Setup.exe and its .7z file in the same folder**. Users double-click Setup.exe; it verifies and extracts the local package. A missing package is reported before installation; it does not need a web host. `package:win:embedded` is available for a smaller CPU runtime.

Sign the application and installer using your organization’s electron-builder certificate configuration before public distribution. Build and test the exact packaged runtime on a clean Windows 10/11 machine without Python, including CPU fallback and NVIDIA CUDA inference. Do not claim a source build alone is a tested release.

Preserve FFmpeg LGPL notices/source availability and replaceable DLLs, plus the separate licenses of Electron, Python, PyTorch, CTranslate2, pyannote, WhisperX and their dependencies. The app's own source is MIT; third-party libraries retain their licenses. Secure token decryption is tied to the OS user profile; copying token.enc to another machine is not a supported migration path.

API references: [WhisperX](https://github.com/m-bain/whisperX), [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [TorchCodec compatibility](https://github.com/pytorch/torchcodec#compatibility-with-torch-versions). This implementation does not expose a mock transcription mode.
