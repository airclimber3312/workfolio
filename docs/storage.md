# Local storage and upgrade

Workfolio uses `%APPDATA%\Workfolio\workspace.sqlite`. It moves the old `meeting-transcriber` workspace on launch when it can acquire the old instance lock and the Workfolio destination is empty. If Windows prevents the move or another folder is already in use, Workfolio opens the existing workspace.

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

Use Settings under Storage to create a full workspace backup or a separate backup of career data and profile documents. You can also back up the call calendar on its own. Enable media inclusion to archive audio and video files. Models, credential keys, and intermediate caches are managed separately. Restoring a backup creates a safety copy before replacing records in the selected scope.

Automatic file export is off by default. In-app transcription permits an empty format list and no output directory. Enable Export files after transcription to choose at least one format, or use Transcript -> Export files afterward. Explicit export uses the existing saved transcript, including saved edits.

Transcript -> Delete transcript and Queue & history removal share a confirmation. Both file-deletion checkboxes start unchecked. History-only deletion keeps source media, exports and cached transcript data. Selecting transcript cleanup removes that job's registered exports, its SQLite final transcript and its cache folder; selecting media cleanup removes its original video/audio and any linked recording history. Notes and copied attachments remain. Shared references and active processing/recording block affected file deletion. Retained migration backups are not automatically purged.
