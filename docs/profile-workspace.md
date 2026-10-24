# Google Sheets profiles

Profiles & applications uses native Google Sheets as the source of truth. Each profile links one existing spreadsheet and one Google Drive output folder. There are no XLSX imports, exports, local workbook connections, or Drive-for-desktop requirements.

## Connect

1. Open Profiles & applications and import your Google service-account JSON key. Replace or remove it in the same card. The email address by itself cannot authenticate requests. Keys stay encrypted in the main process and are excluded from backups.
2. Enable Google Sheets and Google Drive APIs in the service account's Google Cloud project. Share each spreadsheet and output folder with its email as an editor.
3. Click Link profile, enter a label, the Google Sheet URL and the Drive folder URL, then Link & read Google Sheet. Repeat for the other profiles.
4. Existing profiles and cached document versions survive the upgrade. Link a Google Sheet to each profile to continue; old cached job rows are never automatically uploaded.

[Google service accounts have no personal Drive storage quota](https://developers.google.com/workspace/drive/api/guides/about-shareddrives). For PDF uploads, use a folder in a shared drive, or expand Google user authorization, configure a Desktop OAuth client and Connect Google user for the relevant profile. This grants access to existing sheets and folders through native Google APIs. A connected user takes precedence over the shared service account for that profile. Folder permissions and storage compatibility are checked before paid generation starts.

## Four existing tabs

Names can be exact or profile-prefixed, such as Aaron Lew - Blacklist. Linking requires all four tabs; Workfolio does not create or replace tabs or recreate their layout.

| Tab | Workfolio behavior |
| --- | --- |
| Overview | Displays the first tab's current values. Your existing fee formulas remain in Google Sheets. |
| Blacklist | A contains common companies; B contains profile companies; C contains temporary companies; E contains allowed technology stacks. Technology stacks appear as checkboxes. |
| Logs | Reads the supplied A:O layout and groups job rows by date. Writes selected job cells, generated Drive links, last-run times, errors and generation status. |
| Info | Reads label/value pairs in A:B and maps them to profile facts. Edits save directly into column B. Custom fields are retained; new fields can be added. |

Logs must retain its header row and supplied column order: number, Date, Job Title, Company Name, Application Link, Job Description, Resume Type, Salary, Apply Status, Comment, Resume Link, Cover Letter, Last Run, Error, Status. Date separator rows are retained.

## Work across profiles

Select the destination profiles, then Paste links to selected profiles. Paste one HTTPS URL per line or copied Logs rows. Existing URLs are skipped per profile. Rich clipboard red/struck application links are excluded. Successful appends go directly to each selected spreadsheet.

Read selected Google Sheets refreshes the cached view from the cloud. Use All dates or choose one date, search, and select individual rows. Without an explicit row selection, actions apply to the filtered jobs. Check postings, generate salaries, generate resumes & covers, or run the complete workflow. Each profile uses its own facts, prompt, models, templates and Drive folder. Failures stay attached to the affected job; other profiles continue. Retry failed jobs repeats each failed action, retaining its original action type.

Remove red rows from Sheets rechecks the live formatting of Application Link cells in E, then deletes only red/struck rows in the current date/selection. Colors in technology-stack cells do not trigger deletion. Delete selected rows explicitly removes selected jobs. Both actions request confirmation and preserve headers and date separators.

Common blacklist writes column A to all selected profiles in one command. Per-profile blacklist edits affect B/C/E only. The operation results show failures separately so inaccessible sheets can be retried. Temporary restriction expiry values in column F are retained when present.

Info values come from the actual fourth tab. Use Experience, Summary, Skills and Bid Prompt fields for verified generation inputs. Saving preserves unrelated labels and values. Concurrent edits to the same cells in Google Sheets cause a conflict instead of silently overwriting them. Refresh before editing again. Unsaved editor changes prompt before switching profiles or sections.

## Documents

Configure the shared Poe key/default text model in Settings. AI & templates selects per-profile document and salary models from a combobox. Load Poe text models retrieves available choices. The Bid Prompt is synced with Info. Import HTML templates if needed; the built-in layouts also work.

Generated HTML is saved as a local document version, rendered to PDFs in an isolated window, and uploaded directly to the profile's Drive folder. Resume and cover links go to Logs K/L; last run, error and status go to M/N/O. Upload failures retain the generated version and partial Drive IDs. Retrying with unchanged generation inputs reuses that version; changing the facts, job, model or template generates a new one.

A recognized salary range in the job description takes priority; otherwise Poe returns a labeled estimate. Professional data is allowlisted before AI requests. SSN, DOB, passwords and other private identity fields are excluded. Review generated documents before using them.

## Verification

Run npm test and npm run build. node scripts/career-sheet-smoke.cjs exercises the actual Electron IPC and native Sheets adapter using simulated Google transport: two-profile appends, common blacklist, technology checkboxes, Info edits, date-scoped red deletion, PDF generation and partial-upload retry without repeated model generation. It never writes to real Google Sheets. Actual account permissions, quota and uploads need verification with your imported credentials.
