import { useState } from "react";
import { careerSheetTemplateUrl } from "../../../../shared/careerSheetTemplate";
import {
  blankProfile,
  type CareerConfig,
  type CareerProfile,
} from "../../../../shared/career";
export type Perform = (
  message: string,
  action: () => Promise<unknown>,
  viewKey?: string,
  loadingLabel?: string,
) => Promise<void>;
export function SheetSetup({
  profile,
  busy,
  onSave,
  onClose,
}: {
  profile?: CareerProfile;
  busy: boolean;
  onSave: (profile: CareerProfile) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => profile || blankProfile()),
    [sheet, setSheet] = useState(profile?.sheetId || ""),
    [folder, setFolder] = useState(profile?.outputFolder || ""),
    [driveFolder, setDriveFolder] = useState(profile?.driveFolderId || "");
  return (
    <div className="modal-backdrop">
      <form
        className="modal native-profile-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            ...draft,
            sheetId:
              sheet.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/)?.[1] ||
              sheet.trim(),
            outputFolder: folder,
            driveFolderId:
              driveFolder.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1] ||
              driveFolder.trim(),
          });
        }}
      >
        <h2>{profile ? "Edit Google Sheet connection" : "Link a profile"}</h2>
        {!profile && (
          <p>
            <a
              href={careerSheetTemplateUrl}
              onClick={(e) => {
                e.preventDefault();
                void window.desktop.careerOpenSheetTemplate();
              }}
            >
              Open template sheet
            </a>
            . Make a copy in Google Sheets, then paste your copy's URL below.
          </p>
        )}
        <p>
          Each profile uses its own Google Sheet and a local PDF folder synced
          by Google Drive for desktop. The sheet must have Overview, Blacklist,
          Links and Info tabs. Links - old is created automatically for older
          jobs. Saved shared company lists are automatically copied to the
          Blacklist tab when linking a new profile or changing its Google Sheet.
        </p>
        <label>
          Profile label
          <input
            aria-label="Profile label"
            required
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
          />
        </label>
        <p className="muted">
          App-only name for tabs and batch selection. Full name and preferred
          name are separate fields in Profile and Google Sheets Info.
        </p>
        <label>
          Google Sheet URL or ID
          <input
            aria-label="Google Sheet URL or ID"
            required
            value={sheet}
            onChange={(e) => setSheet(e.target.value)}
            placeholder="https://docs.google.com/spreadsheets/d/..."
          />
        </label>
        <label>
          Local resume and cover letter folder
          <input
            aria-label="Local resume and cover letter folder"
            required
            value={folder}
            readOnly
            placeholder="Select a folder on this computer"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void window.desktop.careerChooseOutputFolder().then((value) => {
                if (value) setFolder(value);
              })
            }
          >
            Select local folder
          </button>
        </label>
        <label>
          Matching Google Drive folder URL or ID
          <input
            aria-label="Matching Google Drive folder URL or ID"
            required
            value={driveFolder}
            onChange={(e) => setDriveFolder(e.target.value)}
            placeholder="https://drive.google.com/drive/folders/..."
          />
        </label>
        <p className="muted">
          Share the sheet and matching Drive folder with the service-account
          address. Select the same root folder locally and on Drive. PDFs are
          saved locally; Drive for desktop uploads them. Only verified Google
          Drive URLs are written to Sheets.
        </p>
        <div className="button-row">
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy} type="submit">
            Link & read Google Sheet
          </button>
        </div>
      </form>
    </div>
  );
}
export function GoogleAccount({
  config,
  busy,
  perform,
  refresh,
}: {
  config: CareerConfig;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
}) {
  const accounts = config.serviceAccountEmails ?? (config.serviceAccountEmail ? [config.serviceAccountEmail] : []);
  return (
    <section className="card native-account">
      <div>
        <h2>Google service accounts</h2>
        <p>Profiles without a specific assignment use the active account for Google Sheets and Drive. Share each sheet and folder with the account that needs access.</p>
      </div>
      <div className="account-list">
        {accounts.map(email=><div className="provider-credential-row" key={email}>
          <strong>{email}</strong>
          <div className="button-row">
            {email===config.serviceAccountEmail?<span className="badge state-completed">Active</span>:<button disabled={busy} onClick={()=>void perform("Active Google account updated.",async()=>{
              await window.desktop.careerServiceAccount("activate",email);
              await refresh();
            })}>Use account</button>}
            <button disabled={busy} onClick={()=>void perform("Service account removed.",async()=>{
              await window.desktop.careerServiceAccount("remove",email);
              await refresh();
            })}>Remove key</button>
          </div>
        </div>)}
      </div>
      <div className="button-row">
        <button className="primary" disabled={busy} onClick={()=>void perform("",async()=>{
          await window.desktop.careerServiceAccount("import");
          await refresh();
        })}>Import service-account JSON</button>
      </div>
    </section>
  );
}
