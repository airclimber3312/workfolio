import { useEffect, useState } from "react";
import type { CareerConfig,CareerProfile } from "../../../../shared/career";
import type { DesktopState } from "../../hooks/useDesktop";
import { GoogleAccount } from "../career/SheetSetup";
export function GoogleSettings({ state }: { state: DesktopState }) {
  const [config, setConfig] = useState<CareerConfig>(),
    [profiles,setProfiles]=useState<CareerProfile[]>([]),
    [busy, setBusy] = useState(false);
  const refresh = async () => {
    const snapshot = await window.desktop.careerSnapshot();
    setConfig(snapshot.config);
    setProfiles(snapshot.profiles);
  };
  useEffect(() => {
    void refresh().catch((e) => state.setError(e.message));
  }, []);
  return config ? (
    <div className="settings-panel-stack"><GoogleAccount
      config={config}
      busy={busy}
      refresh={refresh}
      perform={async (message, action) => {
        setBusy(true);
        try {
          await state.run(async () => {
            await action();
            if (message) state.setNotice(message);
          });
        } finally {
          setBusy(false);
        }
      }}
    />
    {!!profiles.length&&<section className="card">
      <h2>Account by profile</h2><p>Assign a key to a profile, or let it use the active account.</p>
      <div className="form-grid two-columns">
        {profiles.map(profile=><label key={profile.id}>{profile.label||profile.name}
          <select aria-label={'Google account for '+(profile.label||profile.name)} disabled={busy} value={profile.googleServiceAccount} onChange={event=>{
            const email=event.target.value;
            setBusy(true);
            void state.run(async()=>{
              await window.desktop.careerAssignServiceAccount(profile.id,email);
              await refresh();
              state.setNotice('Profile account updated.');
            }).finally(()=>setBusy(false));
          }}>
            <option value="">Use active account</option>
            {profile.googleServiceAccount&&!config.serviceAccountEmails?.includes(profile.googleServiceAccount)&&<option value={profile.googleServiceAccount}>{profile.googleServiceAccount} (key missing)</option>}
            {(config.serviceAccountEmails||[]).map(email=><option key={email} value={email}>{email}</option>)}
          </select>
        </label>)}
      </div>
    </section>}
    </div>
  ) : (
    <p>Loading Google settings...</p>
  );
}
