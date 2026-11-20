import { useEffect, useState } from "react";
export function NoteProviderSettings({
  run,
  notice,
}: {
  run: (fn: () => Promise<unknown>) => unknown;
  notice: (message: string) => void;
}) {
  const [status, setStatus] = useState<
      { provider: string; configured: boolean }[]
    >([]),
    [keys, setKeys] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState("");
  useEffect(() => {
    void window.desktop
      .noteProviders()
      .then(setStatus)
      .catch(() => {});
  }, []);
  const save = (provider: string, remove = false) => {
    setBusy(provider);
    void run(async () => {
      try {
        setStatus(
          await window.desktop.saveNoteProvider({
            provider,
            ...(remove ? { remove: true } : { key: keys[provider] }),
          }),
        );
        setKeys((previous) => ({ ...previous, [provider]: "" }));
        notice(provider + " credential " + (remove ? "removed." : "saved."));
      } finally {
        setBusy("");
      }
    });
  };
  return (
    <section className="card provider-settings">
      <h2>AI provider credentials</h2>
      <p>
        Choose Local, Poe, OpenAI, OpenRouter or Claude in the text-model
        selector. API keys use OS encryption and are excluded from backups.
      </p>
      {["poe", "openai", "openrouter", "claude"].map((provider) => (
        <div className="provider-credential-row" key={provider}>
          <label>
            {provider === "claude"
              ? "Claude / Anthropic"
              : provider === "openai"
                ? "OpenAI"
                : provider === "poe" ? "Poe" : "OpenRouter"}{" "}
            API key
            <input
              type="password"
              autoComplete="off"
              aria-label={provider + " API key"}
              placeholder={
                status.find((p) => p.provider === provider)?.configured
                  ? "Saved; paste to replace"
                  : "Paste API key"
              }
              value={keys[provider] || ""}
              onChange={(e) =>
                setKeys((previous) => ({
                  ...previous,
                  [provider]: e.target.value,
                }))
              }
            />
          </label>
          <div className="button-row">
            <button
              disabled={!!busy || !keys[provider]?.trim()}
              onClick={() => save(provider)}
            >
              Save key
            </button>
            <button
              disabled={
                !!busy ||
                !status.find((p) => p.provider === provider)?.configured
              }
              onClick={() => save(provider, true)}
            >
              Remove key
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
