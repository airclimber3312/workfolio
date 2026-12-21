# Workspace backup and restore

Open Settings > Backup & restore. Save edits and finish recordings, transcription, downloads and AI operations first.

Back up workspace creates a single compressed `.wfb.gz` file. A full backup includes notes and their attachments, tags, transcription jobs and saved transcripts, app preferences, career data, and the call calendar. Career data includes uploaded profile attachments and templates. Generated résumés and cover letters are represented by the links saved on job applications. Recording history and the résumé text copied into interview records are excluded.

The archive saves paths to the original media for transcription jobs. Turn on **Include transcript source media** to also copy those audio and video files into a full backup. Transcript exports can be regenerated from saved text. Models, credentials, and intermediate processing caches are excluded.

Restore backup verifies the archive before showing its date and item counts. Confirming replaces the current SQLite workspace, retains existing media files, and first creates a compressed safety backup in `<profile>/backups/Before-restore-<timestamp>.wfb.gz`. Cancellation leaves the workspace unchanged. A failed archive/transaction does not replace current data. The app reloads after successful restore; unsaved editor changes are discarded as described in the confirmation.

Note attachments are restored with new attachment IDs so previous files cannot be overwritten. Job and note IDs and their transcript associations remain intact. Restoring a new archive leaves existing local recording history in place. Archived transcript media is restored as new copies. Otherwise, reconnect missing drives or put media back at its original path for playback. Recording and export folders remain the current installation's choices, and custom runtime executables are reset to automatic discovery.

## Archive format

Version 4 uses a gzip stream with a 4-byte big-endian manifest length, a UTF-8 JSON manifest, streamed record sections, and attachments in manifest order. Job applications and transcripts use one JSON record per line. Workfolio hashes and validates those sections and the attachments before restoring them. The manifest is capped at 256 MB. Workfolio can also restore versions 1 through 3.
