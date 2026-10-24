import { useState } from "react";
import {
  blankProfile,
  type CareerConfig,
  type CareerProfile,
} from "../../../../shared/career";
export type Perform = (
  message: string,
  action: () => Promise<unknown>,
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
    [folder, setFolder] = useState(profile?.driveFolderId || "");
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
            driveFolderId:
              folder.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1] || folder.trim(),
          });
        }}
      >
        <h2>{profile ? "Edit Google Sheet connection" : "Link a profile"}</h2>
        <p>
          Each profile uses its own Google Sheet and Google Drive output folder.
          The sheet must have Overview, Blacklist, Logs and Info tabs.
        </p>
        <label>
          Profile label
          <input
            aria-label="Profile label"
            required
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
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
          Google Drive output folder URL or ID
          <input
            aria-label="Google Drive output folder URL or ID"
            required
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="https://drive.google.com/drive/folders/..."
          />
        </label>
        <p className="muted">
          Share the sheet and folder with the service-account address. Existing
          tabs, formatting, formulas and files are preserved.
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
  const [client, setClient] = useState(config.googleClientId),
    [secret, setSecret] = useState("");
  return (
    <section className="card native-account">
      <div>
        <small>GOOGLE SERVICE ACCOUNT</small>
        <h3>
          {config.serviceAccountEmail || "Connect your Google service account"}
        </h3>
        <p>
          {config.serviceAccountEmail
            ? "One account for all selected profiles. Share each Google Sheet and output folder with this address."
            : "Import the JSON key for the account that can access your sheets. The email address alone does not provide access."}
        </p>
      </div>
      <div className="button-row">
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            void perform("Google service account updated.", async () => {
              await window.desktop.careerServiceAccount("import");
              await refresh();
            })
          }
        >
          {config.serviceAccountEmail
            ? "Replace JSON key"
            : "Import service-account JSON"}
        </button>
        {config.serviceAccountEmail && (
          <button
            disabled={busy}
            onClick={() =>
              void perform("Service account removed.", async () => {
                await window.desktop.careerServiceAccount("remove");
                await refresh();
              })
            }
          >
            Remove key
          </button>
        )}
      </div>
      <details className="native-user-auth">
        <summary>Google user authorization for a personal Drive folder</summary>
        <p>
          A service account can edit shared Google Sheets. Google requires
          shared-drive storage for service-account document uploads. For a My
          Drive output folder, configure a Desktop OAuth client here and connect
          the Google user from the profile connection below.
        </p>
        <div className="native-form-grid">
          <label>
            Desktop OAuth client ID
            <input
              aria-label="Google OAuth client ID"
              value={client}
              onChange={(e) => setClient(e.target.value)}
            />
          </label>
          <label>
            Client secret
            <input
              type="password"
              aria-label="Google OAuth client secret"
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
        </div>
        <button
          disabled={busy}
          onClick={() =>
            void perform("Google user configuration saved.", async () => {
              await window.desktop.careerConfig({
                model: config.model,
                googleClientId: client,
                ...(secret ? { googleClientSecret: secret } : {}),
              });
              setSecret("");
              await refresh();
            })
          }
        >
          Save Google user configuration
        </button>
      </details>
    </section>
  );
}
