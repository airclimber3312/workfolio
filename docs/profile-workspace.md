# Google Sheets profiles

Profiles & applications uses native Google Sheets as the source of truth. Each profile links one existing spreadsheet and a local PDF folder synced by Google Drive for desktop, with its matching Drive folder ID. There are no XLSX imports, exports or local workbook connections.

## Connect

1. Open Settings > Google and import your Google service-account JSON key. Replace or remove it in the same card. The email address by itself cannot authenticate requests. Keys stay encrypted in the main process and are excluded from backups.
2. Enable Google Sheets and Google Drive APIs in the service account's Google Cloud project. Share each spreadsheet with its email as an editor.
3. Click Link profile, enter a label, the Google Sheet URL and select a local folder, then Link & read Google Sheet. Repeat for the other profiles.
4. Existing profiles and cached document versions survive the upgrade. Link a Google Sheet to each profile to continue; old cached job rows are never automatically uploaded.

Workfolio uses the imported service account for Sheets and Drive metadata (revision checks); generated PDFs stay on this computer. There are no Google-user sign-in, client ID or client-secret settings. The configured output folder is checked for write permission before generation; Google API errors are reported on the affected job.

Existing profiles should choose a local output folder through Edit connection before generating PDFs. The app does not upload generated documents to Google Drive.

## Tabs

Names can be exact or profile-prefixed, such as Aaron Lew - Blacklist. Linking requires Overview, Blacklist, Links and Info. Workfolio creates Links - old when absent and copies the Links header into an empty archive. Existing populated tabs keep their layout.

| Tab | Workfolio behavior |
| --- | --- |
| Overview | Displays the first tab's current values. Your existing fee formulas remain in Google Sheets. |
| Blacklist | A contains common companies; B contains common temporary companies; C contains profile-specific companies; E contains allowed technology stacks. Technology stacks appear as checkboxes. |
| Links | Reads the supplied A:O layout and groups job rows by date. Writes selected job cells, generated Drive links, last-run times, errors and generation status. |
| Links - old | Stores jobs older than three calendar months. Archived jobs remain searchable and editable from the cached view. |
| Info | Reads label/value pairs in A:B and maps them to profile facts. Edits save directly into column B. Custom fields are retained; new fields can be added. |

Links must retain its header row and supplied column order: number, Date, Job Title, Company Name, Application Link, Job Description, Resume Type, Salary, Apply Status, Comment, Resume Link, Cover Letter, Last Run, Error, Status. Date separator rows are retained.

## Cache, quotas and automatic archiving

The first sync downloads both Links tabs in bounded ranges into SQLite. The default link-data block is 128 rows; oversized responses are split into smaller row or column ranges. Each completed block is persisted with the spreadsheet's Drive revision. Cached Info ranges are OS-encrypted because they can contain private values. After an interrupted load, completed blocks can be reused if that revision is unchanged. The last complete job snapshot remains available while refreshing; a partial initial snapshot is not presented as complete.

Subsequent reads reuse downloaded ranges while the revision is unchanged. Mutations check the live target row, write to its source tab, update affected cached ranges and refresh the cached view. Appends/deletions invalidate affected tab ranges; other cached tabs remain reusable. Explicit refresh detects external edits through the Drive revision. If Drive metadata cannot be read, data is fetched again rather than assuming the cache is current.

Sheets requests share separate rolling read/write budgets across profiles, set to 55 each per minute to leave headroom below the service-account limits. Retries also enter the limiter. Quota responses use backoff; non-idempotent appends and archive/delete batches are not retried blindly. Data writes are batched below approximately 1.5 MB, and response reads aim below 2 MB by splitting oversized ranges. These match [Google's quota and payload guidance](https://developers.google.com/workspace/sheets/api/limits). Other applications using the same service account can still consume its quota.

On sync, Workfolio moves rows strictly older than three calendar months from Links into Links - old. For example, on October 24 the cutoff is July 24; July 24 stays in Links. Month ends clamp to the last valid day in the target month. Each move copies the rows and their formatting first, then deletes the source rows in the same atomic Sheets batch. Job identities and existing generated-document associations survive the move. Date separator rows older than the cutoff also move. A failed or lost response is reconciled on the next sync, without blindly repeating the move.

The app combines Links and Links - old into one list. Use the calendar date field or All dates. Batch actions and red-row removal use the filtered selection and write to the correct tab. Copied links retain duplicates and use the selected date, overriding dates in the clipboard. Selected dates older than the cutoff go into the archive.

## Work across profiles

Copy URLs or Links rows, select the destination profiles and date, then choose Copy clipboard to selected profiles. There is no paste editor. Duplicate and red/struck rows are retained. Successful appends go directly to each selected spreadsheet.

Each profile has its own Links, Overview, Blacklist & eligibility, Profile and AI tabs. Refresh Overview reads only Overview, Refresh Blacklist reads only Blacklist, and Refresh Info reads only Info. Refresh Links reloads Links and Links - old as one logical job list. A loading overlay blocks interaction with the workspace during the operation. Other tabs keep their cached contents and independent revision markers. Opening the workspace uses the last completed cache; merely changing views does not refresh all sheets.

Select individual jobs, Select all filtered jobs, or choose a calendar date before generating salaries, resumes and cover letters. Actions stay disabled when neither rows nor a date are selected. Retry failed jobs uses the same scope. The workflow uses stored job descriptions directly and does not require a live posting check. Each profile uses its own facts, prompt, models, templates and local output folder.

Remove red rows from Sheets rechecks the live formatting of Application Link cells in E, then deletes only red/struck rows in the current date/selection. Colors in technology-stack cells do not trigger deletion. Delete selected rows explicitly removes selected jobs. Both actions request confirmation and preserve headers and date separators.

Shared lists has one common blacklist editor for A and one common temporary blacklist editor for B. Saving updates all linked profiles. Account-specific companies are in C; allowed stacks are in E. The operation results show failures separately so inaccessible sheets can be retried. Temporary restriction expiry values in column F are retained when present.

Info values come from the named Info tab. Use Experience, Summary, Skills and Bid Prompt fields for verified generation inputs. Saving preserves unrelated labels and values. Concurrent edits to the same cells in Google Sheets cause a conflict instead of silently overwriting them. Refresh before editing again. Unsaved editor changes prompt before switching profiles or sections.

## Documents

Configure the shared Poe key/default text model in Settings. AI & templates selects per-profile document and salary models from a combobox. Load Poe text models retrieves available choices. The Bid Prompt is synced with Info. Import HTML templates if needed; the built-in layouts also work.

Generated HTML is saved as a local document version and rendered to PDFs in the profile's selected local folder. Names follow the profile/date/company layout described below. Verified Google Drive URLs go to Links K/L; last run, error and status go to M/N/O. Retrying unchanged inputs after a transient failure reuses the generated version. Open resume/cover opens the Google Drive URL. Clear salaries, Clear resumes & covers and Clear all generation results reset selected/date values in the app and Sheet; clearing documents removes saved generation records to force new content next time, while existing PDFs stay on disk.

The salary prompt follows the supplied extractor: exact posted base pay, location-specific tiers, hourly times 2080, monthly times 12, single values and estimated ranges when no pay is posted. The supplied bid-range branches are applied separately. Non-USD output requires a manually entered USD amount. Professional data is allowlisted before AI requests. SSN, DOB, passwords and other private identity fields are excluded. Review generated documents before using them.

## Verification

Run npm test and npm run build. node scripts/career-sheet-smoke.cjs exercises the actual Electron IPC and native Sheets adapter using simulated Google transport: two-profile appends, common blacklist, technology checkboxes, Info edits, date-scoped red deletion, PDF generation and local-save retry without repeated model generation. It never writes to real Google Sheets. Actual account permissions and quota need verification with your imported credentials.

## Profile editor

Profile has Contact, Identity, Experience, References & history, Documents and Options sections. Private identity fields and passwords are OS-encrypted. Full SSNs remain private; only the last four digits are exposed to public profile data and the existing Info SSN cell. Profile saves update matching existing Info labels without adding local-only fields. Employment and projects are editable as structured entries for document generation. Uploaded LinkedIn HTML is sanitized and shown in a sandbox without internet access. Shared lists owns the editable resume-type and apply-status catalogs. Blacklist & eligibility selects the resume types allowed for each profile, using actual column E values without selecting missing choices by default. Profile / Options selects its available apply statuses. Existing job values are preserved. The duplicate raw Sheet Info editor and duplicate Bid Prompt control have been removed.

Copied rows can include the full A:O range, a contiguous partial range beginning with Date, Job Title, Company or Application Link, or reordered columns with headers. Column mapping is inferred from header names and actual URL positions. Quoted multiline titles and descriptions remain in their cells. A select-all header checkbox selects every filtered job across pages and shows a mixed state when only some rows are selected.

Info and Blacklist also retain a complete local editor snapshot, independently of whole-sheet sync metadata and Drive revision availability. The first standalone read saves it; reopening the tab or restarting the app reads it without any Google request. Explicit Refresh replaces it after a complete successful read, and successful edits update it. Info snapshots remain OS-encrypted.

## Date-based links workflow

Links defaults to today in the profile time zone. Refresh Links for the selected date scans only a small date/title/company/link index, then downloads full job rows for that date. Other dates keep their cached descriptions; Overview, Info and Blacklist are not downloaded. All dates allows an explicit full Links refresh. Rows within a date follow the Google Sheet row order.

Copy clipboard for selected date writes directly to the profile's Google Sheet. Every copied row uses the selected day, overriding any clipboard date. New rows go immediately after that date's existing jobs, or into a new section in chronological sheet order. Dates before the three-month cutoff go to Links - old. Inserts and cell values are applied atomically in bounded batches.

Batch workspace shows the combined jobs table for selected profiles, with date filtering and row checkboxes. Its workflow, salary, document generation, retry and red-row removal actions operate on checked rows or the selected date. The same actions are available inside each profile.

Apply Status choices now default only to the supplied sheet's application labels. Previously injected workflow/interview-stage choices are removed once on upgrade; actual stored job statuses are preserved. Saved LinkedIn HTML input can be up to 100 MB: scripts are removed before evaluating the 5 MB cleaned-content storage limit, with embedded images/styles removed if needed.

Overview always reads fresh values on each visit, including returning from another app page. It reads only Overview and does not persist its cells in the cache. Other tabs keep their existing cache behavior.

Copied rows are appended even if the same URL already exists in Links or Links - old. Red/struck-through application links have a red row highlight, red link text and a visible badge. Remove red rows checks only selected/date-matching rows using a lightweight index and focused formatting reads, then updates cached row positions without a full resync. Delete selected jobs removes only checked jobs from Google Sheets and the displayed list; generated files are kept.

Linking a profile initially loads today's jobs only. Date loading uses the existing Date column B as a compact index, including date separator rows, rather than scanning titles, companies and URLs. The index is persisted in bounded 20,000-row chunks and reused across dates and restarts while the Drive revision is unchanged. Only selected-date A:O rows and their red formatting are fetched, concurrently. No hidden sheet, helper column or Apps Script is required. Full history remains an explicit All dates refresh.

Adding links finishes from the successful Sheets write response. Deletion stages the app result first, verifies the deletion with a compact live index, and restores the app view if confirmation fails. Neither operation reloads full descriptions or Drive metadata. Local rows and positions update transactionally, affected range caches are invalidated, and the next explicit sync checks the live revision. List snapshots omit descriptions at the database query so large job text is not decoded and transferred just to refresh the list. Profile and section navigation stays available during operations; the transparent overlay applies only to the active operation's view.

New date separators place the date in column C only. Workfolio copies A:O cell formatting and data validation from an existing date-only separator (including legacy B-date separators); normal job rows use a separate job format template. If no separator exists, a blue, bold date row is created. Formatting and data insertion are in the same atomic batch.

Dialogs now cover profile section navigation. Red job markers include A:E effective fills and text colors, rich-text color/strikethrough runs and spreadsheet theme colors, including pale and dark reds. Resume-type and apply-status chip colors do not classify jobs as red. Refresh the selected date to update cached formatting from Google Sheets.

Copied links keep Apply Status blank unless a value was supplied; blank sheet statuses remain blank when imported. Resume Type and Apply Status can be selected directly in the jobs table and in the row editor, using the profile's choices and retaining custom current values. Clearing either choice is supported. Inline changes write only the corresponding cell and preserve job descriptions, without reloading the date.

Links now displays Comment and Salary expectation as table columns. View description / edit refreshes only the opened job row before showing its multiline Comment and Salary expectation fields. The exact Salary-column text is retained across unrelated edits; generating a new salary replaces that text with the new calculated result.

Resume Type and Apply Status selectors now use consistent colored backgrounds with explicit dark text for both selected values and every dropdown option in light and dark themes. Blank choices use a neutral background; custom choices receive a stable color. The same selector is used in the table and row editor.

Profile / Documents replaces the LinkedIn-only viewer with named HTML and PDF files. Multiple files can be added together, then selected using horizontally scrollable tabs above a full-width preview. Names save on blur; removing a document removes only its workspace copy. Existing saved LinkedIn HTML is migrated automatically. Document contents live in separate local files rather than repeated profile snapshots, and PDF previews stream through a bounded local document protocol with byte-range support.

New HTML imports bundle stylesheets, fonts and images from the saved webpage's companion folder. Embedded CSS is retained rather than discarded to fit the storage limit; scripts are removed and HTML previews remain sandboxed and offline. Missing assets are reported. Previously discarded styles require re-importing the original HTML with its companion folder available. The loading message now stays visible in a fixed corner card while profile and section navigation remains accessible.

Copying now reads directly from the clipboard, retains every row including duplicates and red/struck markers, and overrides clipboard dates with the selected date. Batch workspace shows a selectable job table, and per-profile Links exposes the same salary, resume/cover, complete-workflow and retry actions. Explicitly selected jobs are processed even when rule warnings are present; actual processing errors remain per-job results. Jobs imported with Error status can be retried even without a local queue history. Red-row removal is available in both workspaces. Complete workflow has an emphasized border with reduced-motion support.

Settings AI cards and credential rows have consistent spacing. HTML import now parses actual tags rather than rewriting markup-looking text inside styles; SVG data URLs, hidden attributes, print media rules and data attributes are preserved. Re-import the original saved HTML to replace a previously corrupted imported copy.


Salary and resume/cover generation are independent tasks, including for the same job. Complete workflow queues both together. Up to 30 salary/document tasks run at once across the selected profiles. Transient failures (HTTP 408/425/500/502/503/504 and temporary network failures) get three automatic retries after the initial attempt (four total attempts), with a brief cancellable backoff. HTTP 429 from a model or Google request immediately stops only the affected profile, aborts its active model requests and cancels its queued work; other profiles continue; no automatic retry or automatic restart follows rate limiting. The stop reason and attempt count appear in activity. Sheet writes are serialized per profile and merge only their own columns. Live polling transfers job summaries without descriptions, so generated salaries and verified Google Drive links appear before the full batch finishes. At normal completion, only the touched job rows are read back from Google Sheets for verification.

Activity identifies the job, operation and stage in both batch and per-profile views. Cancel generation aborts active model requests and their retry delays, cancels queued work and preserves completed salary values/documents. A Sheet write already sent may finish before cancellation settles. Retry failed / cancelled jobs retries salary and document tasks independently, keeping successful tasks. Imported Sheet errors without local task history retry the complete workflow.

AI & templates shows separate editable resume/cover generation and salary instructions, each with TXT import. Bid Prompt belongs in Profile and syncs with the existing Info Bid Prompt cell; it does not supply generation instructions. Save generation settings applies both prompts and model selections. Poe models use searchable comboboxes: typing filters the loaded catalog, and only listed/current models can be selected. Standard generation uses verified-fact and JSON output rules. The original Aaron prompt contract is preserved when imported, including its project sections and original model request settings; ready-to-import originals are in docs/profiles/aaron. Status conflict checks compare capitalization and whitespace consistently, while genuine conflicting Sheet edits are still rejected.


While a profile is generating documents, only salary generation remains available alongside cancellation; while salaries are generating, only document generation remains available. Complete workflow, retry and clear actions are disabled until active generation finishes. Batch actions are disabled if any included profile has active tasks. Inline status edits read the live row and write only the status cell; the full editor sends only fields changed from the opened row, preserving independently regenerated values.


Run complete workflow starts with a queued preparation stage for each selected profile: refresh Links for the selected date (or the dates of checked jobs), remove red Sheet rows in scope, then queue salary and resume/cover generation in parallel. Generation does not start if refresh or red-row cleanup fails. With no rows checked, a date workflow uses the fresh date contents, including links added directly to Sheets since the last app refresh. Explicitly checked jobs stay selected by their row identities; deleted/red jobs are omitted after cleanup.

Both clipboard-copy actions offer a saved, initially unchecked option to run complete workflow for the copied jobs. Successful copies queue preparation and generation for only their newly created job IDs, preserving existing jobs on that date. Profiles whose copy fails do not get a workflow queued automatically.

Sort by tech stack sorts column G ascending inside the chosen date's contiguous job sections in Google Sheets and refreshes that date in the app. It moves whole rows so descriptions, comments, document paths, formatting and extra columns remain associated with their jobs. Date separators, headers and other dates stay in place. Sorting is disabled while an included profile is generating.

SSN fields show their last four digits; only that suffix is written to Info. DOB uses a full date picker, keeps the year locally, and writes only MM/DD. Reading partial Sheet identity values preserves the private full SSN and birth year. Copy-workflow preferences are saved independently per profile and for batch workspace. Complete workflow is disabled when the current selection has no jobs.

Clipboard insertion reuses contiguous blank rows at the target date section, checking all columns and formulas before writing. When extra capacity is needed, it reserves the required rows plus ten spare blank job rows and preserves subsequent date sections.

Malformed or missing resume JSON and malformed salary JSON are treated as retryable model output errors: three automatic retries, four attempts total. Permanent validation errors remain failures, and rate-limit errors stop the corresponding profile.

Generated PDFs are saved under the chosen Drive for desktop synced root as Profile/YYYY_MM_DD/Company/FirstName + second company character + Resume.pdf or CoverLetter.pdf. Edit connection stores both the local synced root and its matching Google Drive folder URL/ID. Share that Drive root with the service account. Drive for desktop uploads the local files; Workfolio only searches Drive metadata and writes verified HTTPS Drive URLs to Sheets. It checks the uploaded PDF checksum before publishing a link, waits up to two minutes for sync, supports cancellation, and keeps local PDFs if sync fails. Retrying does not require another model request when generated document content is already available. Duplicate matching Drive names are reported rather than guessing a URL. Existing Sheet links are replaced when the corresponding document is successfully regenerated; old files are not automatically migrated.

AI & templates displays the accepted resume/cover JSON immediately after an HTML import and when switching selected templates. Importing selects the template in the draft; save generation settings to apply it. The example and model request use the same shared contract. Project templates retain the original Sheets-style summary, tech_stack, named project bullet/technology arrays, and cover_letter. All template-required arrays must appear (empty arrays are accepted); missing or wrongly typed project arrays trigger the existing automatic model retries. The app renders JSON strings into the selected HTML rather than asking the model for a full HTML document. The salary JSON example is available in the same panel.
