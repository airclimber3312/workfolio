import { useState } from "react";
import { Link, RefreshCw, ExternalLink } from "lucide-react";
import type { CareerConfig, CareerProfile } from "../../../../shared/career";
import { Field } from "./ProfileEditor";

type Perform = (
  message: string,
  action: () => Promise<unknown>,
) => Promise<void>;
export function Connections({
  config,
  profile,
  connected,
  busy,
  perform,
  refresh,
}: {
  config: CareerConfig;
  profile?: CareerProfile;
  connected: boolean;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
}) {
  const [clientId, setClientId] = useState(config.googleClientId),
    [secret, setSecret] = useState(""),
    [sheetId, setSheetId] = useState(profile?.sheetId || ""),
    [driveFolder,setDriveFolder]=useState(profile?.driveFolderId||""),
    [templateId, setTemplateId] = useState(profile?.templateSheetId || ""),
    [autoSync, setAutoSync] = useState(profile?.autoSync || false);
  const extractId = (value: string) =>
    value.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/)?.[1] || value.trim();
  const saveConfig = async () => {
    await window.desktop.careerConfig({
      model: config.model,
      googleClientId: clientId,
      ...(secret ? { googleClientSecret: secret } : {}),
    });
    setSecret("");
    await refresh();
  };
  const sheetAction = (
    action: "connect" | "disconnect" | "create" | "pull" | "push" | "open",
  ) =>
    void perform("", async () => {
      if (!profile) return;
      const r = await window.desktop.careerSheet(profile.id, action);
      await refresh();
      return r.message;
    });
  return (
    <div className="career-connections">
      <section className="card">
        <h2>Workbook connections</h2>
        <p>
          Connect each profile's Google Sheet and Drive output folder below. Import a service-account key once for all profiles. Select document and salary models in Models & prompts.
        </p>
      </section>
      {profile && (
        <LocalWorkbook
          profile={profile}
          busy={busy}
          perform={perform}
          refresh={refresh}
        />
      )}
      <details className="card" open={!!config.serviceAccountEmail||profile?.workbookMode==='Google API'}>
        <summary>Google Sheets / Drive API</summary>
        <div className="card-heading">
          <div>
            <h2>
              <Link size={16} /> Google Sheets
            </h2>
            <p>
              Use this alternative for native Google Sheets or direct PDF
              uploads. Drive for desktop file sync above needs no Workfolio
              Google sign-in.
            </p>
          </div>
          <span className="badge">
            {connected ? "Connected" : "Disconnected"}
          </span>
        </div>
        <fieldset disabled={busy} className="career-fieldset"><section><h3>Service account</h3><p>{config.serviceAccountEmail||'Import your Google service account JSON key.'}</p><small>Share each profile workbook and output folder with this account. Import a different key to change accounts. Credentials are stored with OS encryption on this computer.</small><div className="button-row"><button onClick={()=>void perform('Service account updated.',async()=>{await window.desktop.careerServiceAccount('import');await refresh();})}>Import / replace JSON key</button><button disabled={!config.serviceAccountEmail} onClick={()=>void perform('Service account removed.',async()=>{await window.desktop.careerServiceAccount('remove');await refresh();})}>Remove service account</button></div></section>
          <details>
            <summary>Google developer configuration</summary>
            <p>
              Create a Desktop OAuth client, enable Sheets and Drive APIs, and
              add yourself as a test user. See docs/profile-workspace.md for
              setup.
            </p>
            <div className="career-form-grid">
              <Field label="Desktop OAuth client ID">
                <input
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="…apps.googleusercontent.com"
                />
              </Field>
              <Field
                label={
                  "Client secret" +
                  (config.googleSecretConfigured ? " · saved" : "") +
                  " · leave blank to keep"
                }
              >
                <input
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </Field>
            </div>
            <button
              onClick={() =>
                void perform("Google configuration saved.", saveConfig)
              }
            >
              Save Google configuration
            </button>
          </details>
          {profile && (
            <>
              <div className="career-actions">
                <button
                  disabled={!config.googleClientId}
                  onClick={() => sheetAction("connect")}
                >
                  {connected ? "Reconnect Google" : "Connect Google"}
                </button>
                <button
                  disabled={!connected}
                  onClick={() => sheetAction("disconnect")}
                >
                  Disconnect
                </button>
              </div>
              <div className="career-form-grid">
                <Field label="Spreadsheet URL or ID">
                  <input
                    value={sheetId}
                    onChange={(e) => setSheetId(e.target.value)}
                  />
                </Field>
                <Field label="Resume / cover letter Drive folder URL or ID"><input aria-label="Drive output folder" value={driveFolder} onChange={e=>setDriveFolder(e.target.value)}/></Field><Field label="Template spreadsheet URL or ID · optional">
                  <input
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                  />
                </Field>
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => setAutoSync(e.target.checked)}
                />
                Sync job logs automatically after generation
              </label>
              <div className="career-actions">
                <button
                  onClick={() =>
                    void perform("Workbook settings saved.", async () => {
                      await window.desktop.careerSaveProfile({
                        ...profile,
                        sheetId: extractId(sheetId),
                        driveFolderId:driveFolder.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1]||driveFolder.trim(),
                        workbookMode:'Google API',
                        templateSheetId: extractId(templateId),
                        autoSync,
                      });
                      await refresh();
                    })
                  }
                >
                  Save workbook settings
                </button>
                <button
                  disabled={!connected || !!profile.sheetId}
                  onClick={() => sheetAction("create")}
                >
                  Create four-tab workbook
                </button>
              </div>
              <div className="career-actions">
                <button
                  disabled={!connected || !profile.sheetId}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Pull Logs, Info and Blacklist from this workbook? Matching local job rows and mapped profile fields will be updated.",
                      )
                    )
                      sheetAction("pull");
                  }}
                >
                  <RefreshCw size={14} />
                  Pull from Sheets
                </button>
                <button
                  disabled={!connected || !profile.sheetId}
                  onClick={() => sheetAction("push")}
                >
                  Push to Sheets
                </button>
                <button
                  disabled={!profile.sheetId}
                  onClick={() => sheetAction("open")}
                >
                  <ExternalLink size={14} />
                  Open workbook
                </button>
              </div>
              <small>
                Last synced:{" "}
                {profile.lastSynced
                  ? new Date(profile.lastSynced).toLocaleString("en-US")
                  : "Never"}
                . Info sync includes date of birth, last four SSN digits and the application password. Other private identity fields stay local.
              </small>
              {profile.syncError && (
                <p className="career-error">{profile.syncError}</p>
              )}
            </>
          )}
        </fieldset>
      </details>
    </div>
  );
}

function LocalWorkbook({
  profile,
  busy,
  perform,
  refresh,
}: {
  profile: CareerProfile;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
}) {
  const action = (
    kind:
      | "choose"
      | "create"
      | "pull"
      | "push"
      | "open"
      | "template"
      | "unlink"
      | "clearTemplate",
  ) =>
    void perform("", async () => {
      const result = await window.desktop.careerWorkbook(profile.id, kind);
      await refresh();
      return result?.message;
    });
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>
            <Link size={16} /> Drive for desktop · workbook file
          </h2>
          <p>
            Choose an Excel workbook in your G: drive. Workfolio edits the file;
            Google Drive handles syncing.
          </p>
        </div>
        <span className="badge">
          {profile.workbookPath ? "File linked" : "Choose a file"}
        </span>
      </div>
      <fieldset className="career-fieldset" disabled={busy}>
        <Field label="Automatic sync target">
          <select
            value={profile.workbookMode}
            onChange={(e) =>
              void perform("Sync target saved.", async () => {
                await window.desktop.careerSaveProfile({
                  ...profile,
                  workbookMode: e.target.value as CareerProfile["workbookMode"],
                });
                await refresh();
              })
            }
          >
            <option>Local file</option>
            <option>Google API</option>
          </select>
        </Field>
        <p>
          No service account or Google login is needed in Workfolio for file
          mode. Native .gsheet files are shortcuts: save/download an Excel
          (.xlsx) copy first.
        </p>
        <Field label="Workbook path">
          <input
            value={profile.workbookPath || "No workbook selected"}
            readOnly
          />
        </Field>
        <div className="career-actions">
          <button onClick={() => action("choose")}>Choose workbook</button>
          <button onClick={() => action("create")}>Create workbook</button>
          <button
            disabled={!profile.workbookPath}
            onClick={() => action("open")}
          >
            <ExternalLink size={14} />
            Open file
          </button>
          <button
            disabled={!profile.workbookPath}
            onClick={() => action("unlink")}
          >
            Unlink
          </button>
        </div>
        <Field label="Workbook template · optional XLSX">
          <input
            value={profile.templateWorkbookPath || "Built-in four-tab layout"}
            readOnly
          />
        </Field>
        <div className="career-actions">
          <button onClick={() => action("template")}>
            Choose XLSX template
          </button>
          <button
            disabled={!profile.templateWorkbookPath}
            onClick={() => action("clearTemplate")}
          >
            Clear template
          </button>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={profile.autoSync}
            onChange={(e) => {
              const enabled = e.target.checked;
              void perform("Automatic sync preference saved.", async () => {
                await window.desktop.careerSaveProfile({
                  ...profile,
                  autoSync: enabled,
                });
                await refresh();
              });
            }}
          />
          Save to selected sync target after generating documents
        </label>
        <div className="career-actions">
          <button
            disabled={!profile.workbookPath}
            onClick={() => {
              if (
                window.confirm(
                  "Import Logs, Info and Blacklist from this XLSX file? Matching local rows and mapped profile fields will be updated.",
                )
              )
                action("pull");
            }}
          >
            <RefreshCw size={14} />
            Pull from file
          </button>
          <button
            disabled={!profile.workbookPath || !profile.workbookApproved}
            onClick={() => action("push")}
          >
            Push to file
          </button>
        </div>
        <small>
          Last sync:{" "}
          {profile.lastSynced
            ? new Date(profile.lastSynced).toLocaleString("en-US")
            : "Never"}
          . Close the workbook in Excel before pushing. Cloud upload status is
          managed by Drive for desktop.
        </small>
        <Field label="Generated resume / cover letter folder">
          <input
            readOnly
            value={
              profile.documentDirectory ||
              "Workbook folder / Workfolio documents (or local app data)"
            }
          />
        </Field>
        <button
          onClick={() =>
            void perform("", async () => {
              const folder = await window.desktop.careerSelectDocumentDirectory(
                profile.id,
              );
              if (folder) {
                await refresh();
                return "Generated document folder saved.";
              }
            })
          }
        >
          Choose document folder
        </button>
        <label className="check-row">
          <input
            type="checkbox"
            checked={profile.autoUploadDocuments}
            onChange={(e) => {
              const enabled = e.target.checked;
              void perform("Drive upload preference saved.", async () => {
                await window.desktop.careerSaveProfile({
                  ...profile,
                  autoUploadDocuments: enabled,
                });
                await refresh();
              });
            }}
          />
          Upload tailored PDFs and fill Google Drive browser links automatically
          (requires API connection)
        </label>
        {profile.workbookPath && !profile.workbookApproved && (
          <p className="career-error">
            Reselect this workbook after restoring a backup to allow file
            writes.
          </p>
        )}
        {profile.syncError && (
          <p className="career-error">{profile.syncError}</p>
        )}
      </fieldset>
    </section>
  );
}
