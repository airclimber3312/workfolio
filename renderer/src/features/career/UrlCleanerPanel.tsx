import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  defaultUrlCleanerRules,
  type UrlCleanerRules,
} from "../../../../shared/careerUrlCleaner";
import type { Perform } from "./SheetSetup";
import { useUnsavedSheet } from "./useUnsavedSheet";
export function UrlCleanerPanel({
  busy,
  perform,
}: {
  busy: boolean;
  perform: Perform;
}) {
  const [rules, setRules] = useState<UrlCleanerRules>(defaultUrlCleanerRules),
    [draft, setDraft] = useState(""),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  useUnsavedSheet(dirty || !!draft.trim());
  const edit = (value: UrlCleanerRules) => {
    setRules(value);
    setDirty(true);
  };
  useEffect(() => {
    let active = true;
    void window.desktop
      .careerUrlCleanerRules()
      .then((value) => {
        if (active) {
          setRules(value);
          setReady(true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const add = () => {
    const value = draft.trim();
    if (
      value &&
      !rules.parameters.some((p) => p.toLowerCase() === value.toLowerCase())
    )
      edit({ ...rules, parameters: [...rules.parameters, value] });
    setDraft("");
  };
  return (
    <section
      className="card career-url-cleaner"
      aria-label="URL cleaner settings"
    >
      <h3>URL cleaning rules</h3>
      <p>
        These saved rules apply to Clean URLs in every profile and the batch
        workspace.
      </p>
      <p>
        Remove these query parameters. Use * for a prefix, such as utm_*. All
        other parameters and URL fragments are kept.
      </p>
      {error && <p role="alert">{error}</p>}
      <fieldset className="career-edit-lock" disabled={busy || !ready}>
        <div className="career-company-add">
          <input
            aria-label="URL parameter rule"
            placeholder="Parameter name or wildcard"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <button type="button" disabled={!draft.trim()} onClick={add}>
            Add parameter
          </button>
        </div>
        <ul className="career-url-rules" aria-label="Removable URL parameters">
          {rules.parameters.map((rule) => (
            <li key={rule}>
              <code>{rule}</code>
              <button
                type="button"
                aria-label={"Remove URL parameter " + rule}
                onClick={() =>
                  edit({
                    ...rules,
                    parameters: rules.parameters.filter((p) => p !== rule),
                  })
                }
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <label className="native-check">
          <input
            type="checkbox"
            checked={rules.removeTrailingSlash}
            onChange={(e) =>
              edit({ ...rules, removeTrailingSlash: e.target.checked })
            }
          />
          Remove trailing slash
        </label>
        <div className="button-row">
          <button
            type="button"
            onClick={() =>
              edit({
                ...defaultUrlCleanerRules,
                parameters: [...defaultUrlCleanerRules.parameters],
              })
            }
          >
            Restore default URL rules
          </button>
          <button
            type="button"
            onClick={() =>
              void perform("URL cleaner rules saved.", async () => {
                await window.desktop.careerSaveUrlCleanerRules(rules);
                setDirty(false);
              })
            }
          >
            Save URL rules
          </button>
        </div>
      </fieldset>
    </section>
  );
}
