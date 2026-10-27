import { ModelCombobox } from "../career/ModelCombobox";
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
    [concurrency, setConcurrency] = useState(30),
    [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    void window.desktop.careerSnapshot().then((s) => {
      setConfig(s.config);
      setModel(s.config.model);
      setConcurrency(s.config.generationConcurrency ?? 30);
    });
  }, []);
  const save = (remove = false) => {
    if (!config) return;
    void run(async () => {
      const next = await window.desktop.careerConfig({
        model,
        generationConcurrency: concurrency,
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
          <ModelCombobox
            label="Default Poe text model"
            value={model}
            models={models}
            onChange={setModel}
            placeholder="Select a text model"
          />
        </label>
        <label>
          Concurrent career generation tasks
          <select
            aria-label="Concurrent career generation tasks"
            value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
          >
            {[...new Set([1, 5, 10, 15, 20, 25, 30, 40, 50, concurrency])]
              .sort((a, b) => a - b)
              .map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
          </select>
          <small>
            Shared across profiles, salary and resume/cover-letter tasks.
            Default: 30. Applies to the next batch.
          </small>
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
