import { SearchInput } from "../../components/SearchInput";
import { matchesSearch } from "../../../../shared/search";
import { useState } from "react";
import type { CareerProfile } from "../../../../shared/career";
import {
  aiInputCatalog,
  aiRequestSettings,
  genericSalaryPrompt,
  buildCareerAIMessages,
} from "../../../../shared/careerAIRequest";
export function AIRequestEditor({
  profile,
  onChange,
  templates,
}: {
  profile: CareerProfile;
  onChange: (p: CareerProfile) => void;
  templates?: { resume?: string; cover?: string };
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
        unchecked. All text sent to AI comes from the editable generation
        prompt, additional instructions, response instructions and user layout
        below. The app still validates response JSON before saving results.
      </p>
      <label>
        Find available variables
        <SearchInput
          aria-label="Find AI input variables"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Name, experience, job description..."
        />
      </label>
      <div className="career-ai-input-columns">
        {(["documents", "salary"] as const).map((kind) => {
          const input: Record<string, Record<string, unknown>> = {};
          for (const field of catalog.filter((field) =>
            settings[kind].inputs.includes(field.key),
          )) {
            const [group, key] = field.key.split(".");
            (input[group] ??= {})[key] = "{{" + field.key + "}}";
          }
          const preview = JSON.stringify(
            buildCareerAIMessages(profile, kind, input, templates),
            null,
            2,
          );
          return (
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
                      inputs: catalog
                        .filter((v) => !v.private)
                        .map((v) => v.key),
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
                    matchesSearch(query, [v.label, v.key]),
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
                              : settings[kind].inputs.filter(
                                  (k) => k !== v.key,
                                ),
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
                  onChange={(e) =>
                    change(kind, { instructions: e.target.value })
                  }
                />
              </label>
              <label>
                Response instructions (editable)
                <textarea
                  aria-label={kind + " response instructions"}
                  rows={10}
                  value={settings[kind].responsePrompt ?? ""}
                  onChange={(e) =>
                    change(kind, { responsePrompt: e.target.value })
                  }
                />
              </label>
              <small>
                This text is sent exactly as edited, with placeholders expanded.
                Clear it to send no response instructions. Available
                placeholders:
                {
                  " {{request.responseJson}}, {{request.arrayFields}}, {{request.acceptedCurrencies}}"
                }
                . Selected profile/job/template placeholders work in every
                prompt field. No status, formatting or eligibility instructions
                are appended elsewhere.
              </small>
              <button
                type="button"
                onClick={() =>
                  change(kind, {
                    responsePrompt: aiRequestSettings({
                      ...profile,
                      aiRequests: undefined,
                    })[kind].responsePrompt,
                  })
                }
              >
                Reset response instructions to defaults
              </button>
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
                including where the JD is placed. Blank means selected values
                are sent as JSON.
              </small>
              <details>
                <summary>Complete request preview</summary>
                <p className="muted">
                  Exact message layout used by the sender. Input placeholders
                  stand for the selected values filled for each job; private
                  values are not displayed here. The response contract uses your
                  selected templates.
                </p>
                <textarea
                  aria-label={kind + " complete request preview"}
                  readOnly
                  rows={14}
                  spellCheck={false}
                  value={preview}
                />
              </details>
            </fieldset>
          );
        })}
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
