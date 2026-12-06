import { useEffect, useState } from "react";
import type { DesktopState } from "../../hooks/useDesktop";

const billingPages = {
  openai: "https://platform.openai.com/settings/organization/billing/overview",
  claude: "https://platform.claude.com/settings/billing",
  openrouter: "https://openrouter.ai/settings/credits",
};

function ProviderBalance({ provider }: { provider: "poe" | "openrouter" }) {
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    window.desktop.noteProviderBalance(provider).then(amount => {
      if (!active) return;
      if (amount === null) setMessage("No spending limit on this key.");
      else if (provider === "poe") setMessage(`Account balance: ${amount.toLocaleString()} points`);
      else setMessage(`Key budget remaining: ${amount.toLocaleString(undefined, {style: "currency", currency: "USD", maximumFractionDigits: 6})}`);
    }).catch(() => {
      if (active) setMessage("Balance unavailable. Check the saved key and try again.");
    });
    return () => { active = false; };
  }, [provider, refresh]);
  return <>
    <span role="status">{message || "Checking balance…"}</span>
    <button disabled={!message} onClick={() => {
      setMessage("");
      setRefresh(previous => previous + 1);
    }}>Refresh balance</button>
  </>;
}

export function NoteProviderSettings({
  state,
}: {
  state: DesktopState;
}) {
  const status=state.providerStatus??[];
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const [keys, setKeys] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState("");
  const save = (provider: string, remove = false) => {
    setBusy(provider);
    void state.run(async () => {
      try {
        state.setProviderStatus(
          await window.desktop.saveNoteProvider({
            provider,
            ...(remove ? { remove: true } : { key: keys[provider] }),
          }),
        );
        setKeys((previous) => ({ ...previous, [provider]: "" }));
        setRevisions(previous => ({ ...previous, [provider]: (previous[provider] || 0) + 1 }));
        state.setNotice(provider + " credential " + (remove ? "removed." : "saved."));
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
      {(["poe", "openai", "openrouter", "claude"] as const).map((provider) => (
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
          {status.some(p => p.provider === provider && p.configured) && (
            <div className="provider-balance button-row">
              {(provider === "poe" || provider === "openrouter") && (
                <ProviderBalance key={revisions[provider] || 0} provider={provider} />
              )}
              {provider !== "poe" && (
                <button onClick={() => void state.run(() => window.desktop.careerOpenUrl(billingPages[provider]))}>
                  View account balance in billing
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
