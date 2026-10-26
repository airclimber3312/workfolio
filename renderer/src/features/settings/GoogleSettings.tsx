import { useEffect, useState } from "react";
import type { CareerConfig } from "../../../../shared/career";
import type { DesktopState } from "../../hooks/useDesktop";
import { GoogleAccount } from "../career/SheetSetup";
export function GoogleSettings({ state }: { state: DesktopState }) {
  const [config, setConfig] = useState<CareerConfig>(),
    [busy, setBusy] = useState(false);
  const refresh = async () => {
    const snapshot = await window.desktop.careerSnapshot();
    setConfig(snapshot.config);
  };
  useEffect(() => {
    void refresh().catch((e) => state.setError(e.message));
  }, []);
  return config ? (
    <GoogleAccount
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
  ) : (
    <p>Loading Google settings...</p>
  );
}
