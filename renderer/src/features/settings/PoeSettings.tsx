import { useEffect, useState } from "react";
import type { CareerConfig } from "../../../../shared/career";
export function PoeSettings({
  run,
  notice,
}: {
  run: (fn: () => Promise<unknown>) => unknown;
  notice: (message: string) => void;
}) {
  const [config, setConfig] = useState<CareerConfig>(),
    [key, setKey] = useState(""),
    [model, setModel] = useState(""),
    [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    void window.desktop.careerSnapshot().then((s) => {
      setConfig(s.config);
      setModel(s.config.model);
    });
  }, []);
  const save = (remove = false) => {
    if (!config) return;
    void run(async () => {
      const next = await window.desktop.careerConfig({
        model,
        googleClientId: config.googleClientId,
        ...(key ? { poeKey: key } : {}),
        removePoe: remove,
      });
      setConfig(next);
      setKey("");
      notice(remove ? "Poe key removed." : "Shared Poe settings saved.");
    });
  };
  return (
    <section className="card">
      <h2>Poe API · shared credential</h2>
      <p>
        Stored with OS encryption, excluded from backups. Career profiles select
        their own models. Also available to the meeting assistant.
      </p>
      <div className="form-grid">
        <label>
          Poe API key
          <input
            type="password"
            autoComplete="off"
            aria-label="Shared Poe API key"
            value={key}
            placeholder={
              config?.poeConfigured
                ? "Key saved · paste to replace"
                : "Paste API key"
            }
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <label>
          Default text model
          <select aria-label="Default Poe text model" value={model} onChange={e=>setModel(e.target.value)}><option value="">Select a text model</option>{[...new Set([...(model?[model]:[]),...models])].map(m=><option key={m} value={m}>{m}</option>)}</select>
        </label>
      </div>
      <div className="button-row">
        <button disabled={!config} onClick={() => save()}>
          Save Poe settings
        </button>
        <button
          disabled={!config?.poeConfigured}
          onClick={() =>
            void run(async () => {
              setModels(await window.desktop.careerTestPoe());
              notice("Poe connection verified. Model list loaded.");
            })
          }
        >
          Test & load models
        </button>
        <button disabled={!config?.poeConfigured} onClick={() => save(true)}>
          Remove key
        </button>
      </div>
    </section>
  );
}
