# Local storage and upgrade

Workfolio 1.3.0 stores application data in `%APPDATA%\meeting-transcriber\workspace.sqlite` (the same profile directory as older versions).

| Data | Storage |
| --- | --- |
| Settings | SQLite settings table; explicit import/export still uses JSON |
| Notes and rich content | SQLite notes table |
| Image/audio attachment metadata | SQLite assets table |
| Attachment files | Existing profile note-assets folder |
| Recording history and saved live segments | SQLite recordings table |
| Transcription history | SQLite jobs table |
| Classification tags | SQLite jobs_tags and recordings_tags tables |
| Edited transcripts and speakers | SQLite transcripts table, keyed by cache identity |
| Media | Configured recording folder or original uploaded location |
| Explicit transcript exports | Chosen export folder |
| Intermediate inference stages | Profile cache folder |
| Credentials | Existing OS-encrypted token file |

First launch migrates existing JSON metadata and cache/final.json files transactionally. Original files stay untouched as migration backups; subsequent launches use SQLite and never reimport deleted rows. An invalid migration file raises an error with originals retained. Older app versions do not read SQLite and will show stale JSON data; use 1.3.0 or newer after upgrading.

Close Workfolio before copying workspace.sqlite, note-assets, and any media/export folders you want to back up. For a backup while the app is running, use a SQLite backup tool that creates a consistent snapshot; copying the database and journal files independently can produce an inconsistent backup. Models and intermediate caches can be downloaded/recreated and are separate from the metadata database.

Automatic file export is off by default. In-app transcription permits an empty format list and no output directory. Enable Export files after transcription to choose at least one format, or use Transcript -> Export files afterward. Explicit export uses the existing saved transcript, including saved edits.

Transcript -> Delete transcript and Queue & history removal share a confirmation. Both file-deletion checkboxes start unchecked. History-only deletion keeps source media, exports and cached transcript data. Selecting transcript cleanup removes that job's registered exports, its SQLite final transcript and its cache folder; selecting media cleanup removes its original video/audio and any linked recording history. Notes and copied attachments remain. Shared references and active processing/recording block affected file deletion. Retained migration backups are not automatically purged.
