# Workfolio architecture

Workfolio is a personal Electron application. The renderer owns presentation and media mixing; the main process owns files, credentials, validated IPC and lifecycle; isolated Python processes own inference. Email and calendar are not part of this product. The career workspace uses native Google Sheets/Drive through a main-process service-account manager, and to Poe for document generation.

## Source boundaries

| Directory | Responsibility |
| --- | --- |
| `electron/app` | Startup, trusted IPC registration, preload and shutdown |
| `electron/infrastructure` | SQLite repositories, migration and Python process transport |
| `electron/features/capture` | Native desktop source enumeration and scoped browser capture |
| `electron/features/recordings` | Recording lifecycle, persistence and safe file deletion |
| `electron/features/notes` | Notes, attachments and assistant IPC |
| `electron/features/career` | Profile/application repositories, protected credentials, Google service-account/Sheets, Poe JSON generation and HTML/PDF documents |
| `electron/features/transcription` | File-job queue and retry/cancellation policy |
| `backend/app` | NDJSON supervisor and subprocess orchestration |
| `backend/core` | Protocol, error redaction and settings validation; no model imports |
| `backend/runtime` | DLL discovery, diagnostics and resumable download progress |
| `backend/storage` | SQLite final transcripts, stage cache and model-cache inspection |
| `backend/media` | FFmpeg media inspection and decoding |
| `backend/transcription` | File inference, alignment, diarization and export |
| `backend/streaming` | Per-recording recognizer state and model-specific adapters |
| `backend/notes` | Local Qwen meeting assistant |
| `renderer/src/app` | Shell and feature navigation |
| `renderer/src/features` | Recording, transcription, notes, settings and diagnostics UI |
| `renderer/src/components`, `hooks`, `styles`, `audio` | Shared presentation, app state, styles and PCM transport |
| `shared` | Renderer/main contracts, validation schemas and model capabilities |
| `tests/backend`, `electron`, `renderer`, `shared` | Tests organized by runtime boundary |
| `scripts` | Build, development, verification, release and cleanup entry points |

`backend/main.py` is a stable, small executable entry point. Keep startup usable without importing every ML library. Model imports are lazy, with native runtime initialization done in the owning process. `backend/app/supervisor.py` dispatches commands and owns cancellable workers; transcription, streaming and notes do not share GPU/DLL state.

## Rules for changes

- Put a feature's UI and hooks together. Shared UI must not import Electron or Python implementations.
- Keep renderer access behind the typed preload API. Validate values and check the sender in the main process; never accept renderer-supplied arbitrary filesystem paths for deletion.
- Infrastructure must not depend on renderer features. Backend core must not depend on ML packages.
- Add model implementations behind the streaming/file service. State, endpoints, timestamps, CPU/GPU capabilities, licensing and download behavior must be explicit. An offline model consuming bounded phrases is not true streaming.
- Keep recording decoder state separate for simultaneous sessions. Audio frames are ordered and never silently discarded to conceal an overloaded decoder.
- Preserve final transcripts and stage caches on failure. Write user metadata atomically. Do not change user-data locations during source refactors.
- Keep the build dependency lock and PyInstaller discovery in sync. Build and exercise the packaged runtime after moving modules.
- Generated files belong in ignored `build`, `dist`, `dist-electron`, `test-results` and `release` directories. They are not source or user data.

## Storage and deletion

Runtime settings, recording history, notes, attachment registry, credentials and model caches live in the application's user-data directory. Recorded media lives in the chosen recording folder. Neither directory belongs in project cleanup.

History-only deletion retains recordings/transcript sidecars and detaches linked notes. Optional file deletion removes only the exact recorder-created `.webm` and `.transcript.txt`; it preserves notes, imported originals and exported file-transcription results. Active/saving recordings cannot be deleted. Bulk note deletion also removes app-owned attachment copies, never the originally selected files.

## Verification

Run `npm run build`, `npm test`, and `npm run test:backend` using the project's Python environment. Electron smoke scripts exercise the actual preload/main/backend boundary. Streaming smoke tests use real audio and interleaved speech/silence sessions. Run packaged smoke tests against `release/workfolio/workfolio-<version>/win-unpacked/Workfolio.exe` before releasing.

Test output is disposable. Cleanup verifies the current installer and payload checksums and the extracted app version before deleting anything. `npm run clean:artifacts` removes test results and obsolete local release artifacts after verification, retains the current version and extracted app, and never touches installed-app data. Tests regenerate their fixtures/downloads as needed.

Window capture uses one browser share flow with optional application-scoped audio. Native capture enumerates desktops only. Window shares use a dedicated Chromium profile with application audio enabled; Chrome tab selection uses the regular browser profile. Scoped tab/window audio excludes whole-desktop audio. An explicit System audio option acquires a separate Electron loopback stream and discards its video track; only the chosen source supplies recorded video. Capture validation and the UI prevent selecting system and source audio together. Older settings migrate with system audio off, preserving their scoped-audio preference.

Note-model metadata and action labels are shared through `shared/noteModels.ts`. `backend/notes/assistant.py` routes built-in Qwen generation and `backend/notes/ollama.py` handles the fixed loopback-only local runtime, streamed downloads and bounded source reduction. `electron/features/notes/sources.ts` resolves eligible, deduplicated media sources from the recording registry and completed transcript cache; renderers never receive an arbitrary model-server URL. Notes and Transcript reuse `NoteModelPicker`; the transcript assistant explicitly saves reviewed drafts. New readable recording paths are stored as main-process-created `managedPath` registry entries, while legacy UUID filenames remain accepted for ownership checks.

`electron/features/notes/localRuntime.ts` manages optional Windows note-engine installation, official asset/SHA256 verification, download resumption, ZIP path validation, local-only process startup and ownership-based shutdown. `Backend.request` ensures that engine before Ollama-model operations, while built-in Qwen stays on its original Python path. Installation requires the explicit model download action; model availability checks never download executable code.

`TranscriptionWorkspace` keeps staged media and searchable queue/history in one persistent renderer workspace. `jobHistory.ts` handles immutable filtering, stable sorting and page clamping; only the selected page is rendered. Only one compact job detail expands at a time, and elapsed timers stop when the history view is hidden or no jobs are processing. Transcript assistant controls use nested native disclosure sections.

The Models feature owns all explicit model downloads. `backend/storage/library.py` checks local files and prepares supported ASR, streaming, built-in note and diarization models. `electron/features/models/register.ts` merges the local Ollama inventory and deduplicates pending downloads. `useDesktop` holds the shared inventory; `ModelAvailabilityProvider` gates every model picker and its start/generate action. Inventory reads never download model files. `TranscriptJobs` renders a searchable, paginated job list alongside the transcript editor and routes changes through the existing unsaved-edit guard.

`backend/storage/speaker_models.py` resolves cached pipeline configuration and all required components without network access. Model deletion preflights app-owned paths, preserves dependencies shared by another installed speaker pipeline, and uses the local engine API for Ollama models. Main-process deletion guards cover active jobs, recordings and preparing inference requests; a mutation lock blocks new model use until idle inference processes have reset. Audio-only recording mixes selected audio sources into an audio WebM stream and never adds screen video to its output.


## SQLite repositories

`electron/infrastructure/database.ts` owns `workspace.sqlite` in the existing user-data root. Its versioned migration imports legacy settings, notes, attachment metadata, histories, tag relations and final transcripts in one transaction. JSON originals remain untouched as migration backups; a committed schema version prevents deleted data from being reimported. Corrupt migration input fails with an explicit error rather than silently resetting notes/history. Prepared statements, foreign keys, indexed job/recording/note tag relations and WAL transactions provide persistence. Typed collection repositories preserve flexible rich document payloads while keeping IDs, ordering and tags in relational columns/tables. Schema version 2 adds note-tag associations to existing version 1 profiles without replacing note content or attachments.

Only the main process accesses metadata tables. `backend/storage/database.py` shares the `transcripts` table through Python's SQLite driver, with short-lived connections and a busy timeout. Intermediate ML stages remain disposable cache files; final transcripts and recording caption segments are application data. No database handle or SQL interface is exposed to the renderer. Encrypted credentials and binary attachments stay outside SQLite.

Automatic export is a separate, default-off setting. Empty format selection and no output folder are valid for in-app transcription. Enabling automatic export or explicitly requesting export requires at least one supported format; explicit export reads the persisted final result without inference. Cache identity does not include export preferences.

Transcript deletion resolves one validated job ID to registered paths. The main process preflights regular files, cache ownership, active processing and shared references before removal. Separate options select media and transcript/export cleanup. Notes are retained and detached; deleting media also removes the linked recording history entry. Recording sidecar deletion remains in its existing recording-specific ownership policy. Filesystem operations cannot roll back; a file error leaves the job in history so cleanup can be retried.

Transcript viewing, editing and source-text lookup read/write SQLite directly in Electron; they do not wait for Python diagnostics or ML imports. Python owns inference and reads the same final transcript table for explicit exports.


## Note editing and Markdown

Notes open read-only and use an explicit Edit checkbox. Formatted and raw Markdown views share one Tiptap document and a bounded scrolling region. The local `@tiptap/markdown` extension serializes rich changes and parses direct Markdown edits. Exact user-edited Markdown is an optional note payload field in SQLite; rendered HTML preserves rich document structure and plain text supports search and AI context. Legacy notes retain their stored HTML and derive Markdown only for viewing until content is edited. Changing views or editability does not mark a note dirty. Save remains explicit, including when Edit is turned off with pending changes.


## Transcript ownership

History identity is the job UUID, never the source video path. Each job owns a random 64-hex processing key (`cacheKey`, with `cacheOwnerId` persisted in its job payload). Queue creation supplies it to the worker, so identical videos do not merge transcripts or intermediate stages. Final documents in SQLite remain keyed by this now job-owned key. Retries reuse only their own stages when the source fingerprint and inference settings match. `ownership.ts` forks legacy documents/stages and registered shared exports before exposing history, retaining original data as migration backups. Links in notes continue to address the original job UUID. Recording captions and note documents already have independent UUID-based owners. Assistant source lists retain every valid source, including multiple transcripts of one media file.

Deletion removes the selected history and owned transcript resources while protecting video/audio still referenced by another job. Shared legacy exports/cache references are defensively retained if encountered. Processing model weights are independent of history ownership and remain shared across jobs.


## Completed transcript review

The renderer uses `isCompletedTranscript` to gate the Transcript list, selected editor, Queue review actions and overview routing. A processing cache key is allocated before inference and is not evidence of a completed document. The editor loads only completed entries, observes completion/cache identity changes, and resets loading state when a selected job becomes unavailable. Explicit Review requests refresh the same selected entry through a request revision; pending unsaved edits are preserved when reopening that entry. Queue & history retains all job states.

## Recording pause and interface locale

Workfolio forces its Chromium UI locale to en-US before startup. The isolated Windows capture-browser profile also starts with --lang=en-US, without altering the user's normal Chrome/Edge profile. Tab selection stays in the normal browser to retain access to existing tabs; an already running browser controls its own native picker language. Interface dates use explicit en-US formatting. Speech-recognition language remains an independent setting.

Each active recording has its own MediaRecorder pause state. The PCM worklet flushes pre-pause samples and discards audio while paused, preserving contiguous recognizer sample timestamps. Captured tracks remain connected so resuming does not require another picker. SQLite stores pausedAt and accumulated pausedDuration through validated main-process IPC. Finish accounts for an open pause; shutdown/recovery clears paused state and retains the interrupted recording. Timers exclude paused time.

## Workspace backup and date filters

The backup feature separates archive streaming/validation (electron/features/backup/archive.ts) from native dialogs and confirmation (register.ts). Main IPC takes an exclusive workspace lock, refuses active work, and creates a SQLite transaction snapshot. Metadata and note attachments are gzip-compressed into a versioned length-framed .wfb.gz archive. Media paths stay unchanged; video/audio source files, export files, model weights, credentials and intermediate caches are never copied. Attachment bytes are hashed during collection and compression; restore verifies sizes, checksums, schema and gzip integrity in a temporary staging folder before confirmation. Restore generates fresh attachment IDs and rewrites note URLs, preserving note/recording/job IDs and their links. A safety backup is written before replacement. SQLite replacement is transactional; failed restores remove newly copied files. Successful restore refreshes main repositories and reloads the renderer. Imported executable overrides are cleared, and current recording/export folders are retained.

Exact-date filters compare the selected local calendar date. Compact calendar icons sit beside section titles, show a selected-date label and expose a clear action. Recordings and jobs use createdAt; notes use updatedAt. Transcript selection preserves search and date filters and moves to the selected result's filtered page. Missing-media availability checks validate history IDs in main and report absence without changing saved text or history. Capture helper pages use main's resolved native theme; isolated Windows picker browser profiles are separate for light and dark.

Capture profile seeding follows Chromium ThemeService's [BrowserColorScheme enum](https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/themes/theme_service.h) and [color_scheme2 preference](https://chromium.googlesource.com/chromium/src/+/main/chrome/common/pref_names.h). Only newly created Workfolio-owned profiles are seeded; regular user profiles and running profile files are untouched.

## Recording file formats

`shared/recordingFormats.ts` defines the supported audio and video formats. Settings store separate defaults in SQLite; a session can override them. Chromium captures WebM incrementally while local captions use the existing PCM stream. After capture and caption finalization, `electron/features/recordings/format.ts` converts locally through bundled FFmpeg (OpenH264/AAC for MP4; codec-preserving MKV; MP3/M4A/WAV/FLAC audio). Conversion uses a private temporary file and exclusive destination creation. Only after the new managed path is persisted and dependent media references are updated is the original capture removed. Failed or interrupted conversions retain the WebM and saved captions. Finishing sessions count as active work, preventing backup and guarded deletion/rename until completion.

## Tray and recording controls

The main-process tray retains the primary renderer on window close by default, so its MediaRecorder streams, PCM worklets and pending writes continue. Settings can opt into quitting on close. Quit explicitly shuts down workers and guards active capture/saving with confirmation. Hidden-window throttling is disabled for capture continuity. The small toolbar is managed in `electron/features/recordings/toolbar.ts`, uses its own sandboxed preload and sender-validated action IPC, and forwards controls to the renderer that owns the MediaRecorder. It controls the newest active session; other sessions remain in the studio. Each of its three icon buttons has an accessible name and tooltip.

Transcript source renames preflight every job and recording that uses the source, move only regular media without overwriting existing files, and replace linked paths in one SQLite transaction. On persistence failure the file move is rolled back and repositories reloaded. Titles and per-job transcript IDs remain independent; source filenames and recorded-media references track the actual shared file. Explicit exported files retain their names. Main IPC emits action success events, the renderer queues expiring toasts, and hidden-window completion events can produce native notifications.

## Action completion notifications

`electron/features/notifications/actions.ts` classifies only resolved action results. Preparatory settings persistence and recording initialization are silent; settings file dialogs return null on cancellation and a settings snapshot only after export writes or confirmed imports complete. Accepted asynchronous jobs receive informational queued/requested messages; terminal job events carry success/error/info severity. User preference edits notify after their own persistence promise resolves, independently of silent preparatory saves. Model operations verify inventory after download/removal. Queue admission, tags and action persistence failures propagate to the renderer rather than generating success notifications.

The renderer toast cards animate entry and departure, pause expiry during pointer hover or keyboard focus, and honor reduced-motion preferences. Recording toolbar styling is isolated in `toolbarView.ts`; it retains three accessible 28px icon controls in a small theme-aware capsule.


## Career workspace

`shared/career.ts` defines validated profile, application, template, document and IPC contracts; `shared/careerSalary.ts` extracts JD salary ranges and applies configurable adjustment/conversion math. `electron/features/career` separates repositories/OS encryption, service-account authorization, Sheets mapping, public job-link validation, Poe requests and isolated print rendering. The renderer feature owns profile selection, forms, dated application views, generation review and configuration. Profiles, jobs, document versions and templates have separate IDs and foreign-key associations. Existing recording/transcription/notes remain global workspace features.

Career requests use the same trusted-frame IPC registration as existing features. Profile mutation locks serialize generation/sync with edits and deletion. Backup/restore guards account for career operations; career data is restored atomically with other SQLite content. Credentials are omitted from backups, while private identity payloads remain OS-encrypted. All generated HTML is escaped/sanitized and printed in an isolated, network-blocked, JavaScript-disabled window. Private identity/password fields never enter automatically constructed AI requests. Info is read from the actual sheet; private identity/password values are encrypted locally and excluded from AI payloads. See [profile-workspace.md](profile-workspace.md) for configuration, sync conflict rules, credential portability and verification.


### Career batch processing

`shared/careerRules.ts` is the shared six-rule classifier; `careerWorkbook.ts` calculates exact Applied payment periods; `careerSalary.ts` formats the final AI salary range without bid adjustments or display rounding. `batch.ts` orchestrates profile-isolated tasks with at most 30 concurrent tasks, three automatic retries for transient generation failures, HTTP 429 task retries with cancellable backoff and Retry-After support, short per-profile Sheet write locks, persistent SQLite queue activity, model-request cancellation and independent salary/document retries. Row failures do not abort independent profiles. Repository point lookups and bulk deletion use indexed ownership queries rather than repeatedly loading entire histories.

`nativeSheets.ts` reads Links, Links - old and the three profile tabs and updates individual cells with conflict checks. `sheetCache.ts` stores bounded ranges by Drive revision in SQLite. `sheetsQuota.ts` shares rolling read/write budgets across profiles. Oversized ranges split adaptively, and automatic archive moves use atomic copy/delete batches. Only the archive tab/header is created when needed; existing populated layouts remain. `sheetData.ts` maps live Info and Blacklist values into the SQLite cache; only currently imported job IDs appear in the native view. No XLSX adapter or Excel dependency remains. `clipboard.ts` interprets rich clipboard link-cell styling; `tabular.ts` handles quoted TSV/headerless rows. `templateImport.ts` converts the supplied Apps Script presentation markers without execution. `templatePresets.ts` offers optional variants over the user's original layout; `documents.ts` substitutes escaped plain text into template-owned HTML and prints in an isolated window. `poe.ts` builds allowlisted professional payloads and validates exact template-derived text fields for new document responses. Shared Poe credentials are edited in app Settings; per-profile models/prompts remain career metadata. No credential is returned to the renderer.


File inference readiness includes Silero plus selected alignment/speaker dependencies, not just Whisper weights. Download/repair reuses cached weights and prepares missing support before marking the model ready. Workers use local-only Whisper model loading and offline Hugging Face/Transformers settings. Progress includes the active device and VAD/decoding checkpoints. A supervisor watchdog emits heartbeat updates every ten seconds without counting them as inference progress; after five minutes without a GPU checkpoint, Auto terminates only that worker tree and retries on CPU with the original cache key. Explicit CUDA reports an actionable error instead. CPU fallback masks CUDA before library initialization and does not probe the CUDA driver. Cancellation ownership is checked before replacing a worker.

`shared/careerTemplateData.ts` defines profile/contact bindings, automatic fields, safe camelCase keys and placeholder discovery. `careerJson.ts` builds `{status,data}` contracts directly from profile-owned templates, excluding fixed local values. New model responses are validated against the exact contract. `documents.ts` renders exact data paths as escaped text, merging local profile values without sending custom field values to AI. It does not infer layout, lists, paragraphs or Markdown from variable names. HTML templates own all markup and CSS. Historical rendered HTML/PDF remains viewable; old generation JSON must be regenerated before using the text-only renderer.

Profile IPC handlers execute in careerWorker.ts on a dedicated Node worker with its own SQLite connection. workerService.ts forwards only trusted-frame requests; OS encryption, clipboard, native dialogs and the isolated PDF print window use a bounded main-process bridge. HTML preparation, Sheet/Drive requests, imports, cache parsing, AI generation, filesystem output and sorting stay on the worker. Large sync cache writes use short transactions with event-loop yields to release the SQLite writer lock for recording/settings writes. PDF print concurrency is capped at two. The worker reloads after workspace restore and terminates on app shutdown. Profile PDF protocol requests stream files without importing or parsing saved HTML.
