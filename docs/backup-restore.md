# Workspace backup and restore

Open Settings > Backup & restore. Save edits and finish recordings, transcription, downloads and AI operations first.

Back up workspace creates a single compressed `.wfb.gz` file. It includes notes (formatted and raw Markdown), tags, history, capture options and timestamps, saved live captions, edited transcripts/speakers, app preferences, and copied note images/audio attachments.

**Video and recorded/uploaded audio files are not copied. Only their original paths are saved.** Transcript export files are also not copied; regenerate them from saved text. Models, credentials and intermediate processing caches are excluded. Keep media separately if you want playback after moving computers. Missing media produces a visible warning while saved transcripts and notes stay accessible.

Restore backup verifies the archive before showing its date and item counts. Confirming replaces the current SQLite workspace, retains existing media files, and first creates a compressed safety backup in `<profile>/backups/Before-restore-<timestamp>.wfb.gz`. Cancellation leaves the workspace unchanged. A failed archive/transaction does not replace current data. The app reloads after successful restore; unsaved editor changes are discarded as described in the confirmation.

Note attachments are restored with new attachment IDs so previous files cannot be overwritten. Recording, job and note IDs and associations remain intact. Media paths stay exactly as stored. Recording/export folders remain the current installation's choices; custom runtime executables are reset to automatic discovery. Reconnect any missing drives or put media back at its original path for playback. Missing note attachments are listed as skipped during backup/restore; unavailable bytes cannot be recovered.

## Archive format v1

A gzip stream contains a 4-byte unsigned big-endian JSON length, UTF-8 manifest, then attachment bytes in manifest order. The manifest stores `format: workfolio-backup`, `version: 1`, creation time, settings, all four metadata collections, saved transcripts and attachment IDs/sizes/SHA256 hashes. Metadata is capped at 256 MB. Extraction writes only generated UUID filenames inside a temporary profile folder and verifies every attachment before committing. The file is restored through Workfolio rather than a general ZIP extractor.
