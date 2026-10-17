# Profiles and applications

Profiles & applications is a separate workspace inside Workfolio. Recording, transcription and notes remain available as before. Each career profile owns its application history, generated document versions, templates and Google session. Profile states are Preparing, Ready, Active, Paused, Retired and Archived; changing state does not delete records.

## Getting started

1. Run `npm start`, open **Profiles & applications**, and create a profile.
2. Enter contact details, verified experience, education and skills. Save the profile. Country, time zone, sex and ethnicity use selectors; the requested Male and Asian defaults can be changed.
3. Expand **Private identity & passwords** to unlock local SSN, license, DOB, email/application password and MVR fields. A new profile receives a cryptographically randomized 24-character application password; Generate creates another. Save after changing private fields. MVR is a place to store your record information, not a service that retrieves government records.
4. Import a saved LinkedIn HTML file in the Profile section. It is displayed locally with scripts and remote resources blocked. Verify and copy relevant facts into Experience/Education before generation; snapshots are not automatically treated as verified career facts.
5. Add applications or paste copied sheet rows, including their header. Search by title/company/stack, select an exact date, filter status or valid links, and manage selected rows in bulk.
6. Check job links. Closed/missing postings become Invalid; blocked or ambiguous sites become Uncertain. Review JavaScript-only postings manually and use the validity selector to mark them Valid. Only Valid jobs can generate documents; blacklist/allowed-stack rules still apply.
7. Configure Poe, optionally import HTML templates, and generate. Each successful generation saves a separate version with resume/cover HTML, structured JSON, score, evidence, gaps and salary advice. Export HTML, PDF or JSON at any time. Match scores are advisory, not an ATS prediction. Document content must be reviewed before use.

## Salary and bid math

**Use salary from JD** extracts explicit USD ranges such as `$140,000–$180,000 per year` or `$70–$90 per hour`. Link checks also extract ranges when possible. Generation prefers a recognized JD range; otherwise Poe supplies a role/location-based **AI estimate**. Estimates are not verified against live salary-market sources. Confirm estimates against your own market information. Multicurrency, multiple-location or ambiguous postings may require manual entry.

Manual salary edits are retained through subsequent generation. Raw salary, source and explanation are stored per application and written to Sheets as JD/Est/Manual. Configure working hours and salary adjustment in the profile:

```
adjusted salary = stated/estimated salary × (1 + adjustment percentage / 100)
annual salary = hourly salary × working hours per year
hourly salary = annual salary ÷ working hours per year
```

Per-application bid cost is separate: applied/interview/offer count × the profile's cost per bid. The initial cost is $0.05 and can be changed. This is not a payroll, commission or tax calculation.

## Poe setup

Create a key at [Poe API keys](https://poe.com/api/keys). In the profile's **Connections**, save the key and a Poe text-model/bot name. **Test & load models** verifies credentials and retrieves the provider model list. Select/type the desired text model and save again. Availability and charges depend on your Poe account; generation consumes provider usage.

The implementation uses [Poe's OpenAI-compatible Chat Completions endpoint](https://creator.poe.com/docs/external-applications/openai-compatible-api). It requests JSON in the prompt and validates the response schema locally; it does not assume unsupported strict Chat Completions response formats work. Invalid JSON fails without saving a document. Your key stays encrypted in the main process and is never returned to the renderer.

AI requests include only name/preferred name, contact information, city/state, professional URLs, summary, experience, education, skills and the selected job's title/company/description/stack. SSN, license, DOB, passwords, demographics, references, address history and MVR are excluded.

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

A service account is an alternative Google identity with its own email; every workbook would need to be shared with that identity. This version uses personal-account browser sign-in, not service-account keys.

## Workbook template and synchronization

Save an existing spreadsheet URL/ID, or create a new four-tab workbook:

| Tab | Content |
| --- | --- |
| Overview | Date-grouped totals, applied count, bid cost and salary targets |
| Blacklist | Company, optional expiry, reason and allowed tech stacks |
| Logs | Applications and generated-document links |
| Info | Name, preferred name, contact information and professional fields |

Set a template spreadsheet ID to copy **Overview**, **Blacklist**, **Logs** and **Info** layouts using the Sheets API. All four names must exist. Use a template without sensitive records. The new workbook's copied values are cleared before filling it with the selected profile's data; formatting is retained. Cross-sheet formulas from arbitrary templates may need adjustment. The existing template itself is never modified.

Logs must use these first fifteen columns in row 1, matching the supplied screenshots: Num, Date, Job Title, Company Name, Application Link, Job Description, Resume Type, Salary, Apply Status, Comment, Resume Link, Cover Letter, Last Run, Error, Status. Workfolio adds stable IDs, raw salary values, link state, timestamps and salary source/notes in P:W. Keep those identity columns for reliable matching. Extra blank/date group rows are skipped during imports.

**Pull** updates matching jobs and mapped Info/Blacklist fields after confirmation. Jobs match by profile-local Workfolio ID, otherwise link + title + date. **Push** writes local jobs, Info, rules and calculated overview; remote log rows with no local match are retained. Local job deletion does not delete exported files or remote rows, so pulling an untouched remote row can import it again. Explicit pull/push controls are deliberate: local values win on push, sheet values win on pull; there is no silent automatic conflict merge. Avoid simultaneous edits from another client while pushing. Old backups lacking career data leave current career profiles intact.

Enable automatic sync after generation to push newly saved jobs. A sync failure never discards generated documents: the profile shows the error and Last synced, and you can retry Push. Network requests have timeouts and bounded handling for rate limits. Existing data remains available offline in SQLite. Sheets reads are capped at 50,000 rows per tab; split larger workbooks.

**Copy to sheet** includes headers and preserves multiline cells using quoted TSV; formula-like text is escaped. **Paste sheet rows** imports quoted/multiline TSV and validates rows before committing. API writes use RAW values so job descriptions cannot become spreadsheet formulas. Unknown/malformed status, date or URL values must be corrected rather than silently guessed.

SSN, license, DOB, demographics, passwords, references, address history and MVR are not written to Info or Logs. An application password is generated and stored locally, not published in a spreadsheet.

## Templates, exports and Drive links

Import resume and cover-letter HTML in Templates. Put `{{content}}` in the location for the generated document body. Other placeholders include `{{name}}`, `{{fullName}}`, `{{contact}}`, `{{email}}`, `{{phone}}`, `{{city}}`, `{{state}}`, `{{linkedin}}`, `{{github}}`, `{{company}}`, `{{jobTitle}}`, `{{summary}}`, `{{skills}}`, `{{date}}`, `{{resume}}` and `{{coverLetter}}`. Generated values are escaped. Scripts, frames, forms and remote resources are removed or blocked; use embedded data-image assets. Print styles and CSS support custom layouts. Review the PDF after importing a new template.

**Upload PDFs to Drive** is an explicit cloud action using the selected profile's Google connection. It renders both documents to PDF, uploads them, and fills Resume Link/Cover Letter in the application. Repeating upload for that generated version updates its existing app-created Drive files. It does not change sharing permissions or make files public. If the second upload fails, the first file/link stays saved for retry. Automatic Sheets sync, if enabled, runs after upload. You can also paste existing Drive browser URLs into the link fields and Push.

## Storage, backup and verification

Schema version 3 adds `career_profiles`, `career_applications`, `career_documents`, `career_templates`, `career_settings` and `career_secrets` to the existing workspace SQLite database. Foreign keys prevent cross-profile associations, and profile/application deletion cascades through owned generated documents. Exported files and Google files are retained.

Identity numbers, DOB, passwords and MVR are stored in the encrypted private profile payload. API keys, Google client secrets and sessions use a separate encrypted credential table. Encryption uses Electron safeStorage backed by the OS credential service; insecure Linux `basic_text` storage is rejected. Ordinary professional/contact fields are stored as SQLite metadata. Private fields unlock only on request and are masked by default. Clipboard copies are explicit; the app does not add identity details to prompts or diagnostics.

Workspace backups include profiles, applications, document HTML/JSON, templates and the encrypted private payload. They omit API keys, Google sessions and OAuth client secrets. OS-encrypted fields generally cannot be decrypted under a different OS user/computer: re-enter those after migration and reconnect services. Normal profile records and generated documents remain recoverable. Career data and other workspace data restore in one transaction.

Run `npm test`, `npm run build`, and `node scripts/career-workspace-smoke.cjs`. Unit checks cover storage isolation, encryption boundaries, OAuth state/PKCE/refresh, parsing, salary math, sanitization, sync writes and backup rollback. The smoke script uses an isolated app profile and a clearly identified test-only Poe response to exercise real IPC, SQLite, UI, LinkedIn preview and PDF rendering. It never spends your API credits or modifies real Sheets. Live provider authorization and real template fidelity must be checked with your own configured account and template files.
