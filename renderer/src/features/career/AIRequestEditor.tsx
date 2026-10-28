import { useState } from "react";
import type { CareerProfile } from "../../../../shared/career";
import {
  aiInputCatalog,
  aiRequestSettings,
  genericSalaryPrompt,
} from "../../../../shared/careerAIRequest";
export function AIRequestEditor({
  profile,
  onChange,
}: {
  profile: CareerProfile;
  onChange: (p: CareerProfile) => void;
}) {
  const [query, setQuery] = useState(""),
    settings = aiRequestSettings(profile),
    catalog = aiInputCatalog(profile);
  const change = (
    kind: "salary" | "documents",
    patch: Partial<typeof settings.salary>,
  ) =>
    onChange({
      ...profile,
      aiRequests: { ...settings, [kind]: { ...settings[kind], ...patch } },
    });
  return (
    <section className="career-ai-request-editor">
      <h3>AI request inputs & instructions</h3>
      <p>
        Select values separately for salary and documents. Unchecked values are
        not sent, including through prompt placeholders. Private values start
        unchecked. The response status and template/JSON field contract remain
        required so results can be saved.
      </p>
      <label>
        Find available variables
        <input
          aria-label="Find AI input variables"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Name, experience, job description..."
        />
      </label>
      <div className="career-ai-input-columns">
        {(["documents", "salary"] as const).map((kind) => (
          <fieldset key={kind}>
            <legend>
              {kind === "salary"
                ? "Salary request"
                : "Resume & cover letter request"}
            </legend>
            <div className="button-row">
              <button
                type="button"
                onClick={() =>
                  change(kind, {
                    inputs: aiRequestSettings({
                      ...profile,
                      aiRequests: undefined,
                    })[kind].inputs,
                  })
                }
              >
                Reset inputs to defaults
              </button>
              <button
                type="button"
                onClick={() =>
                  change(kind, {
                    inputs: catalog.filter((v) => !v.private).map((v) => v.key),
                  })
                }
              >
                Select public values
              </button>
              <button
                type="button"
                onClick={() => change(kind, { inputs: [] })}
              >
                Clear selection
              </button>
            </div>
            <div className="career-ai-input-list">
              {catalog
                .filter((v) =>
                  (v.label + v.key).toLowerCase().includes(query.toLowerCase()),
                )
                .map((v) => (
                  <label className="native-check" key={v.key}>
                    <input
                      type="checkbox"
                      aria-label={
                        (kind === "salary"
                          ? "Salary input "
                          : "Documents input ") + v.key
                      }
                      checked={settings[kind].inputs.includes(v.key)}
                      onChange={(e) =>
                        change(kind, {
                          inputs: e.target.checked
                            ? [...new Set([...settings[kind].inputs, v.key])]
                            : settings[kind].inputs.filter((k) => k !== v.key),
                        })
                      }
                    />
                    <span>
                      {v.label}
                      {v.private ? " (private)" : ""}
                      <small>
                        <code>{"{{" + v.key + "}}"}</code>
                      </small>
                    </span>
                  </label>
                ))}
            </div>
            <label>
              Additional system instructions
              <textarea
                aria-label={kind + " additional instructions"}
                rows={6}
                value={settings[kind].instructions}
                onChange={(e) => change(kind, { instructions: e.target.value })}
              />
            </label>
            <div className="native-info-grid">
              <label>
                Maximum output tokens
                <input
                  aria-label={kind + " max output tokens"}
                  type="number"
                  min={128}
                  max={32000}
                  value={
                    settings[kind].maxTokens ??
                    (kind === "salary" ? 1200 : 7000)
                  }
                  onChange={(e) =>
                    change(kind, {
                      maxTokens: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                />
              </label>
              <label>
                Temperature
                <input
                  aria-label={kind + " temperature"}
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={
                    settings[kind].temperature ?? (kind === "salary" ? 0 : "")
                  }
                  onChange={(e) =>
                    change(kind, {
                      temperature: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                />
              </label>
            </div>
            <label>
              User message layout (optional)
              <textarea
                aria-label={kind + " user message layout"}
                rows={6}
                placeholder={
                  "Leave blank to send selected values as JSON. Or arrange placeholders, e.g. Job:\n{{job.description}}\nCandidate:\n{{profile.experience}}"
                }
                value={settings[kind].userPrompt}
                onChange={(e) => change(kind, { userPrompt: e.target.value })}
              />
            </label>
            <small>
              Your saved generation prompt is the main system message. This
              optional user message controls where selected values appear,
              including where the JD is placed. Blank means selected values are
              sent as JSON.
            </small>
          </fieldset>
        ))}
      </div>
      <label>
        Accepted salary currencies (ISO codes, comma-separated; blank accepts
        any)
        <input
          aria-label="Accepted salary currencies"
          value={(profile.salaryCurrencies ?? ["USD"]).join(", ")}
          onChange={(e) =>
            onChange({
              ...profile,
              aiRequests: settings,
              salaryCurrencies: e.target.value
                .toUpperCase()
                .split(/[,\s]+/)
                .filter(Boolean),
            })
          }
        />
      </label>
      <button
        type="button"
        onClick={() => {
          if (
            window.confirm(
              "Replace the salary prompt with a general international salary prompt and accept any currency?",
            )
          )
            onChange({
              ...profile,
              aiRequests: settings,
              salaryCurrencies: [],
              salaryPrompt: genericSalaryPrompt,
            });
        }}
      >
        Use international salary prompt
      </button>
      <p>
        No hidden US calculation method is appended to configured requests. Your
        prompt and these editable instructions determine the calculation and
        eligibility rules. Existing US prompts remain unchanged until you
        replace them.
      </p>
    </section>
  );
}
