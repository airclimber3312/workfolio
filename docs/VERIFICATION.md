# Workfolio 1.1 verification

Verified on Windows 11 x64 (build 26200), NVIDIA RTX 4060 Ti, Electron 44.6.0 and the bundled Python 3.12.7 runtime.

- 13 TypeScript tests and 18 Python tests passed.
- SQLite migrations, foreign keys, transaction rollback, FTS and literal-search escaping passed.
- Accounts UI saved public Google/Microsoft client IDs across restart. Test secrets remained encrypted outside SQLite; credential removal and strict IPC validation passed.
- The final packaged executable passed the Accounts, linked calendar/meeting, profiles/jobs/applications/notes, global search and isolated paired-session workflows.
- Actual WASAPI process capture passed using an owned audio-producing test process.
- The source and frozen shared live backend performed real inference for two sessions with one model load and isolated Me/remote results.
- Actual video capture of an owned Workfolio window passed, including final recorder chunks, audio/video mux, large playback and timestamped-note seek.
- Sandboxed HTML mail blocked active content and tracking requests. Concurrent preference patches retained both changes.
- The final packaged executable performed real CUDA file transcription/alignment and generated TXT, JSON, SRT, VTT, TSV and CSV.
- The final packaged executable performed real dual-track WhisperX finalization, retained Me/remote attribution, generated six exports, reviewed the merged result, and passed text/date library filtering.
- Missing Hugging Face authorization was rejected before remote diarization.

Test fixtures and outputs stay under ignored test-results directories. Account fixtures are not included in the application profile or shipped database.

## Checks that require your environment

Google, Microsoft and Yahoo personal-account sign-in/sync/send/event operations have not been tested with your accounts. Configure registrations in Accounts and follow ACCOUNTS.md. Tests cover adapter parsing and transport rules, rather than pretending to authenticate live accounts.

The Chrome transport and simultaneous-session isolation passed automated checks; the actual Chrome extension toolbar/tabCapture permission gesture needs a manual check in your browser. See RECORDING.md.

Remote pyannote diarization requires authorized Hugging Face model access. A clean machine without development dependencies and a different GPU/CPU still needs release qualification before public distribution. No signing certificate was supplied.

Jobs and Profiles provide the requested basic foundation. Resume generation and job-application automation are future work.
