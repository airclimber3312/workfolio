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
    [concurrency, setConcurrency] = useState("30"),
    [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    void window.desktop.careerSnapshot().then((s) => {
      setConfig(s.config);
      setModel(s.config.model);
      setConcurrency(String(s.config.generationConcurrency ?? 30));
    });
  }, []);
  const concurrencyValid =
    /^\d+$/.test(concurrency) &&
    Number(concurrency) >= 1 &&
    Number(concurrency) <= 50;
  const save = (remove = false) => {
    if (!config || (!remove && !concurrencyValid)) return;
    void run(async () => {
      const next = await window.desktop.careerConfig({
        model,
        generationConcurrency: concurrencyValid
          ? Number(concurrency)
          : config.generationConcurrency,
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
          <input
            type="number"
            aria-label="Concurrent career generation tasks"
            min={1}
            max={50}
            step={1}
            value={concurrency}
            aria-invalid={!concurrencyValid}
            onChange={(e) => setConcurrency(e.target.value)}
          />
          {!concurrencyValid && (
            <small role="alert">Enter a whole number from 1 to 50.</small>
          )}
          <small>
            Shared across profiles, salary and resume/cover-letter tasks.
            Default: 30. Applies to the next batch.
          </small>
        </label>
      </div>
      <div className="button-row">
        <button disabled={!config || !concurrencyValid} onClick={() => save()}>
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
