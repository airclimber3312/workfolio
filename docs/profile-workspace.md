# Profiles and applications

Profiles & applications includes a batch automation workspace inside Workfolio. Recording, transcription and notes remain available as before. Each career profile owns its application history, generated document versions, templates and Google session. Profile states are Preparing, Ready, Active, Paused, Retired and Archived; changing state does not delete records.

## Getting started

1. Run `npm start`, open **Profiles & applications**, and create a profile.
2. Enter contact details, verified experience, education and skills. Save the profile. Country, time zone, sex and ethnicity use selectors; the requested Male and Asian defaults can be changed.
3. Expand **Private identity & passwords** to unlock local SSN last four, license, DOB, email/application password and MVR fields. A new profile receives a cryptographically randomized 24-character application password; Generate creates another. Save after changing private fields. MVR is a place to store your record information, not a service that retrieves government records.
4. Import a saved LinkedIn HTML file in the Profile section. It is displayed locally with scripts and remote resources blocked. Verify and copy relevant facts into Experience/Education before generation; snapshots are not automatically treated as verified career facts.
5. Open **Batch automation**, choose the target profiles, and paste once. Headerless sheet rows or one HTTPS link per line are supported. Rich clipboard formatting excludes red/struck-through application links. Existing URLs are skipped per profile. Posting checks start automatically; a plain link can be enriched from JobPosting structured data when the site exposes it. Blocked/JavaScript-only sites may still need pasted descriptions.
6. Check job links. Closed/missing postings become Invalid; blocked or ambiguous sites become Uncertain. Review JavaScript-only postings manually and use the validity selector to mark them Valid. Only Valid jobs can generate documents; blacklist/allowed-stack rules still apply.
7. Save the shared Poe key in **Settings**, then select document/salary models and prompt files in each profile's **Models & prompts**. Run **Generate salaries**, **Tailor resume + cover**, or **Run complete workflow** for selected rows/profiles. Optionally import HTML templates and generate. Each successful generation saves a separate version with resume/cover HTML, structured JSON, score, evidence, gaps and salary advice. Export HTML, PDF or JSON at any time. Match scores are advisory, not an ATS prediction. Document content must be reviewed before use.

## Salary and bid math

**Use salary from JD** extracts explicit USD ranges such as `$140,000–$180,000 per year` or `$70–$90 per hour`. Link checks also extract ranges when possible. Generation prefers a recognized JD range; otherwise Poe supplies a role/location-based **AI estimate**. Estimates are not verified against live salary-market sources. Confirm estimates against your own market information. Multicurrency, multiple-location or ambiguous postings may require manual entry.

Manual salary edits are retained through subsequent generation. Raw salary, source and explanation are stored per application and written to Sheets as JD/Est/Manual. Configure working hours and salary adjustment in the profile:

```
adjusted salary = stated/estimated salary × (1 + adjustment percentage / 100)
annual salary = hourly salary × working hours per year
hourly salary = annual salary ÷ working hours per year
```

Per-application fee is separate: exactly Applied count plus adjustments × the profile's cost per bid. The initial cost is $0.05 and can be changed. This is not a payroll, commission or tax calculation.

## Poe setup

Create a key at [Poe API keys](https://poe.com/api/keys). In **Settings > Poe API**, save the shared key and default text model. Each profile's **Models & prompts** selects separate document and salary models, with file-based and editable prompts. **Test & load models** verifies credentials and retrieves the provider model list. Select the desired text model and save again. Availability and charges depend on your Poe account; generation consumes provider usage.

The implementation uses [Poe's OpenAI-compatible Chat Completions endpoint](https://creator.poe.com/docs/external-applications/openai-compatible-api). It requests JSON in the prompt and validates the response schema locally; it does not assume unsupported strict Chat Completions response formats work. Invalid JSON fails without saving a document. Your key stays encrypted in the main process and is never returned to the renderer.

Automatically built AI requests include only name/preferred name, contact information, city/state, professional URLs, summary, experience, education, skills and the selected job's title/company/description/stack. SSN, license, DOB, passwords, demographics, references, address history and MVR are excluded.

## Google Drive for desktop: no Workfolio Google login

This is the default workbook mode. Sign in to **Google Drive for desktop itself** and select an ordinary `.xlsx` workbook in your `G:` drive using Connections ? Choose workbook. Alternatively, Create workbook lets you save a new four-tab Excel file there. Workfolio reads/writes that file using ExcelJS; Drive for desktop handles subsequent cloud synchronization. Workfolio does not read Drive's stored browser/account credentials.

Native `.gsheet` files are small pointers that open Google Sheets in a browser. They cannot be edited as spreadsheet data through the drive letter. For file mode, use Google Sheets ? File ? Download ? Microsoft Excel, then put that `.xlsx` copy in Drive. It is a separate Excel file, not a live connection to the original native Sheet. See [Google's description of pointer files](https://knowledge.workspace.google.com/admin/drive/drive-faq-for-admins).

Choose XLSX template provides a local four-tab layout for new files. Pull from file imports Logs, Info and Blacklist; Push to file updates application rows and the app-managed summary/rule fields. An XLSX can belong to only one profile. Local file mode is available without configuring a Google developer project or service account. Auto-sync after generation uses the selected target (Local file or Google API).

Close the workbook in Excel before pushing. Workfolio detects content changes during a write and refuses to replace a changed file. It stages writes beside the workbook, keeps the previous workbook in the app's `workbook-backups/<profile-id>.xlsx`, and replaces the target after verification. Drive streaming files must be accessible/downloadable; missing/disconnected/locked files produce errors. A successful local save does not mean the cloud has finished syncing; check Drive for desktop for that status. Keep special Excel macros unsupported: use `.xlsx`, not `.xlsm` or `.xls`. Files are capped at 25 MB, 50,000 rows and 200 columns per tab. Complex Excel features unsupported by ExcelJS may not survive round-trips; keep the original/template and review it.

After restoring a workspace backup, reselect workbook files to authorize writes on this computer. The app backs up career records and workbook paths; it does not bundle the external XLSX/template files. In file mode, save PDF/HTML exports into a Drive folder and paste Drive's browser share links into the application if desired. Drive for desktop does not expose a supported share-URL API to Workfolio. The direct Upload PDFs to Drive action below requires the optional API connection.

## Optional direct Google API setup for personal use

This is your own OAuth app, not a Workfolio-managed credential. No credentials are bundled or hardcoded. No Gmail or Calendar access is requested.

1. Create/select a Google Cloud project and enable **Google Sheets API** and **Google Drive API**.
2. Configure Google Auth Platform branding/audience. For a personal external app in Testing, add your Google account under test users. Organization policies can restrict available accounts or scopes.
3. Create an OAuth client of type **Desktop app**. Do not use a Web application, Chrome extension, Android or iOS client.
4. Paste its client ID and, if supplied in the downloaded Desktop-client JSON, client secret into Connections → Google developer configuration. Save. These are UI configuration fields; environment variables are not required.
5. Click **Connect Google** for the selected profile. The default system browser opens Google's consent screen. Choose the intended Google account and approve access. Return to Workfolio when the browser callback confirms completion.

The main process creates a temporary loopback listener on `127.0.0.1` with an ephemeral port and random `/oauth/<nonce>` path. It uses Authorization Code + PKCE S256 and validates the state. Desktop clients support loopback redirects without registering a fixed callback port. No external/public callback server is needed. See [Google's desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app).

Scopes are `https://www.googleapis.com/auth/spreadsheets` for existing linked/template workbooks, and `https://www.googleapis.com/auth/drive.file` for generated files created by this app. The Sheets scope permits spreadsheet access beyond one tab/workbook: only bind spreadsheets you intend to manage. Refresh tokens for external Testing apps can expire after seven days for these scopes; Reconnect is available. Production/public distribution may require Google's verification. See [Sheets scopes](https://developers.google.com/workspace/sheets/api/scopes) and the OAuth guide.

Access/refresh tokens are OS-encrypted in SQLite, independently keyed by profile. Refresh is automatic, and concurrent refreshes for a profile are deduplicated. Disconnect removes the local session and attempts revocation. If Google cannot confirm revocation, the app tells you to revoke access manually. Revoking Google's grant can also affect another profile connected to the same Google account/client. Changing client IDs clears local Google sessions. Reconnect each profile afterward.

Alternatively, use **Connections > Google Sheets / Drive API > Import / replace JSON key**. The service account email alone is not a credential. Import its JSON key on this computer, then share each profile workbook and Drive output folder with that account as an editor, including protected ranges. The displayed email updates when importing a different key. The encrypted key is shared across profiles and excluded from backups. Each profile still has its own Sheet URL/ID and Drive folder URL/ID. Saving these settings selects the Google API sync target. A per-profile OAuth session takes precedence over the shared service account.

Service accounts cannot own ordinary My Drive files. For PDF creation use a shared-drive folder, or connect a Google user for that profile. See [Google service-account authentication](https://developers.google.com/identity/protocols/oauth2/service-account) and [Drive upload errors](https://developers.google.com/workspace/drive/api/guides/handle-errors#storageQuotaExceeded).

## Workbook template and synchronization

Save an existing spreadsheet URL/ID, or create a new four-tab workbook:

| Tab | Content |
| --- | --- |
| Overview | Date-grouped totals, applied count, bid cost and salary targets |
| Blacklist | Common companies in A, profile companies in B, temporary companies in C, allowed stacks in E |
| Logs | Applications and generated-document links |
| Info | Profile fields, salary targets, bid prompt, DOB, SSN last four and application password; extra existing fields are preserved |

Set a template spreadsheet ID to copy **Overview**, **Blacklist**, **Logs** and **Info** layouts using the Sheets API. All four tabs must exist; names such as `Aaron Lew - Blacklist`, `Aaron Lew - Logs`, and `Aaron Lew - Info` are recognized. Existing profile-prefixed tabs are reused without creating duplicate tabs. Use a template without sensitive records. The new workbook's copied values are cleared before filling it with the selected profile's data; formatting is retained. Cross-sheet formulas from arbitrary templates may need adjustment. The existing template itself is never modified.

Logs must use these first fifteen columns in row 1, matching the supplied screenshots: Num, Date, Job Title, Company Name, Application Link, Job Description, Resume Type, Salary, Apply Status, Comment, Resume Link, Cover Letter, Last Run, Error, Status. Workfolio adds stable IDs, raw salary values, link state, timestamps and salary source/notes in P:W. Keep those identity columns for reliable matching. Extra blank/date group rows are skipped during imports.

**Pull** updates matching jobs and mapped Info/Blacklist fields after confirmation. Jobs match by profile-local Workfolio ID, otherwise link + title + date. **Push** writes local jobs, Info, rules and calculated overview; remote log rows with no local match are retained. Local job deletion does not delete exported files or remote rows, so pulling an untouched remote row can import it again. Explicit pull/push controls are deliberate: local values win on push, sheet values win on pull; there is no silent automatic conflict merge. Avoid simultaneous edits from another client while pushing. Old backups lacking career data leave current career profiles intact.

Enable automatic sync after generation to push newly saved jobs. A sync failure never discards generated documents: the profile shows the error and Last synced, and you can retry Push. Network requests have timeouts and bounded handling for rate limits. Existing data remains available offline in SQLite. Sheets reads are capped at 50,000 rows per tab; split larger workbooks.

**Copy selected/shown** uses the fifteen headerless columns and preserves multiline cells using quoted TSV; formula-like text is escaped. **Paste sheet rows** imports quoted/multiline TSV and validates rows before committing. API writes use typed literal string values so job descriptions cannot become spreadsheet formulas. Invalid dates/URLs fail validation. Old combined progress states migrate to the separate app-only progress field.

Info contains profile contact/education fields, ethnicity, optional DOB and SSN last four only, as requested. New SSN input is reduced to its last four digits. License numbers, passwords, references, address history and MVR are not exported. Salary/base salary/tech stack are excluded from Info.

## Templates, exports and Drive links

Import resume and cover-letter HTML in Templates. Put `{{content}}` in the location for the generated document body. Other placeholders include `{{name}}`, `{{fullName}}`, `{{contact}}`, `{{email}}`, `{{phone}}`, `{{city}}`, `{{state}}`, `{{linkedin}}`, `{{github}}`, `{{company}}`, `{{jobTitle}}`, `{{summary}}`, `{{skills}}`, `{{date}}`, `{{resume}}` and `{{coverLetter}}`. Generated values are escaped. Scripts, frames, forms and remote resources are removed or blocked; use embedded data-image assets. Print styles and CSS support custom layouts. Review the PDF after importing a new template.

**Upload PDFs to Drive** is an explicit cloud action using the selected profile's Google connection. It renders both documents to PDF, uploads them, and fills Resume Link/Cover Letter in the application. Repeating upload for that generated version updates its existing app-created Drive files. It does not change sharing permissions or make files public. If the second upload fails, the first file/link stays saved for retry. Automatic Sheets sync, if enabled, runs after upload. You can also paste existing Drive browser URLs into the link fields and Push.

## Storage, backup and verification

Schema version 3 adds `career_profiles`, `career_applications`, `career_documents`, `career_templates`, `career_settings` and `career_secrets` to the existing workspace SQLite database. Foreign keys prevent cross-profile associations, and profile/application deletion cascades through owned generated documents. Exported files and Google files are retained.

Private license numbers, DOB, passwords and MVR are stored in the encrypted private profile payload. SSN input is reduced to the last four digits; that last-four value is also available in profile metadata for the requested Info worksheet. API keys, Google client secrets and sessions use a separate encrypted credential table. Encryption uses Electron safeStorage backed by the OS credential service; insecure Linux `basic_text` storage is rejected. Ordinary professional/contact fields are stored as SQLite metadata. Private fields unlock only on request and are masked by default. Clipboard copies are explicit; the app does not add identity details to prompts or diagnostics.

Workspace backups include profiles, applications, document HTML/JSON, templates and the encrypted private payload. They omit API keys, Google sessions and OAuth client secrets. Queue activity is local runtime state and is not included in backups. OS-encrypted fields generally cannot be decrypted under a different OS user/computer: re-enter those after migration and reconnect services. Normal profile records and generated documents remain recoverable. Career data and other workspace data restore in one transaction.

Run `npm test`, `npm run build`, and `node scripts/career-workspace-smoke.cjs`. Unit checks cover storage isolation, encryption boundaries, OAuth state/PKCE/refresh, parsing, salary math, sanitization, sync writes and backup rollback. The smoke script uses an isolated app profile and a clearly identified test-only Poe response to exercise real IPC, SQLite, UI, LinkedIn preview and PDF rendering. It never spends your API credits or modifies real Sheets. Live provider authorization and live account permissions must be checked with your configured account. The isolated Electron test imports the supplied concatenated template and verifies real PDF output without spending API credits.


## Batch workflow and the supplied sheet rules

The default batch view shows today's rows across selected profiles. Clear the date to include history. Actions use selected rows; if none are selected, they use all filtered rows. Shift-click selects a contiguous range, the header checkbox selects the page, Select all results/Ctrl+A selects across pages, and Delete removes selected records after confirmation. Exported PDFs/HTML and cloud files are retained.

The six supplied rules flag application links: micro1, duplicate URL, duplicate title/company, active global/profile/temporary blacklist, more than three jobs for the same company, and a nonempty resume type outside the allowed prefixes. They run automatically in the app and are written as conditional formatting in XLSX/native Sheets. Red tech-stack dropdown labels are not rejection markers. Copy actions exclude flagged rows, so rejected links are not copied back for application. Remove flagged acts on the visible/filter scope and selected profiles.

Apply Status has only Applied, Not Applied, Invalid, Limit reached for application, Expired, Application was flagged Spam, Indeed violation, Already Applied, Site maintenance, Need 2 refs and Need Video Recording. Career progress (Saved, Preparing, Ready, Interview, Offer, Rejected, Withdrawn) is an independent app-only field. Sheet Status and the batch activity list show technical processing separately.

Complete workflow checks the posting, generates salary, generates documents and synchronizes a linked workbook. Up to three profiles run concurrently, with one row at a time per profile. Failed rows retain their error and do not stop other rows. Stop prevents pending work; an HTTP request already sent is allowed to settle. Interrupted work becomes an error for explicit retry rather than automatically spending more API usage on restart. Workfolio does not submit job applications automatically.

## Exact template structure and AI response

The original blue resume and cover styles are the default. Their CSS/page sizes, contact header, About Me, Skills, job-title-row, optional inline project name, job dates/location, project-block bullets, education school/detail, and cover body/closing are retained. Employment rows repeat the supplied structure for any number of employers/roles. Six optional styles per document kind are available in Templates. Importing Apps Script-style HTML converts supported expressions; no script executes and hardcoded candidate facts are replaced by this profile's verified facts.

The AI returns JSON, not an experience placeholder. See [the complete response example](templates/ai-response-example.json). Each experience item carries the source experienceId, company, role, dates, projectName and bullets. The app builds the corresponding HTML classes, escapes text and fills the template. The coverLetter body fills `.content`; the profile name fills `.closing`. Legacy `tech_stack`, `company_experience_1` through N, `project_name_1` through N and `cover_letter` responses are also mapped. A summary starting with FAILED: stops generation with its reason. Missing or malformed required output fails validation.

Sample files: [resume](templates/resume.html), [cover letter](templates/cover-letter.html), [tailoring prompt](templates/tailoring-prompt.md), [salary prompt](templates/salary-prompt.md). Prompt files contain instructions, not executable Apps Script. Keep per-person facts in the profile; do not reuse an old prompt's hardcoded employers for another person.

## Bid salary calculation

Raw extracted/estimated salary is retained independently. The supplied script's executable branches (which differ slightly from its comments) are reproduced after hourly annualization and profile percentage adjustment. With all amounts in thousands: spread >=100 gives midpoint+10 to midpoint+30; otherwise midpoint >=200 gives midpoint to midpoint+10; otherwise spread >=60 gives maximum-30 to maximum+10; otherwise spread <=10 gives maximum to maximum+10; otherwise maximum-20 to maximum+10. Values floor to 10k, with lower-floor protection. Hours/year, percentage adjustment, rounding and normal/wide lower and upper offsets are adjustable. Disable script bid math to show adjusted raw ranges. JD/Est labels and the original range accompany the bid range in the app and worksheet. Estimates are model estimates, not live researched salary quotes.

## Four-tab workbook layout

Overview has selectable weekly/biweekly dates, weekday/weekend choice, exact Applied counts using COUNTIFS, adjustments, total and fee. The 0/25/50 color scale is written as native conditional formatting. Blacklist uses A/B/C for global/profile/temporary companies, D blank and E for allowed stacks, with named ranges. Logs retains the fifteen supplied visible columns and M/D/YYYY date separators; technical metadata is hidden. Info is filled from the selected profile.

Generated resume/cover HTML and PDF are saved automatically. In local XLSX/G: mode, the links are file URLs pointing at those PDFs. A drive letter alone cannot create a Google Drive browser URL. Enable the optional authorized Google API upload to obtain browser links; Google Drive for desktop only syncs the file copies.


## Updating every profile together

Use **Batch automation** to select profiles and paste links once. Filter by a date or choose all dates, check postings, remove flagged rows, generate salaries and documents, retry failed rows, and synchronize the selected profiles. Removal records prevent stale workbook copies from restoring deleted jobs. Pasting a link explicitly can add it again.

The common blacklist is stored once and applies to all profiles immediately. Edit it from any Profile tab, save, then use Batch automation to sync the selected workbooks. Profile-only and temporary blacklists remain separate. Allowed technology stacks use checkboxes; existing custom stack values remain selectable.

Info pull maps contact fields, combined city/state, salary range, bid prompt and the supported private fields into the profile. Info push updates mapped rows while retaining custom rows and their positions. DOB, SSN last four and the application password sync to the linked Info tab; other private fields stay local and all private fields are excluded from AI requests. Pull existing workbook information before the first push when linking a profile.
