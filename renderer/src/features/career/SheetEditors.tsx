import { resumeJsonContract, salaryJson } from "../../../../shared/careerJson";
import { ModelCombobox } from "./ModelCombobox";
import { useUnsavedSheet } from "./useUnsavedSheet";
import { useEffect, useState } from "react";
import type { CareerProfile, CareerTemplate } from "../../../../shared/career";
import type { Perform } from "./SheetSetup";
type EditorProps = {
  profile: CareerProfile;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  resumeTypes?: string[];
};
export function SheetBlacklists({
  profile,
  busy,
  perform,
  refresh,
  resumeTypes = [],
}: EditorProps) {
  const [rows, setRows] = useState<string[][]>(),
    [expected, setExpected] = useState<string[][]>([]),
    [error, setError] = useState(""),
    [tempText, setTempText] = useState(""),
    [dirty, setDirty] = useState(false);
  useUnsavedSheet(dirty);
  useEffect(() => {
    let alive = true;
    void window.desktop
      .careerReadBlacklist(profile.id)
      .then((value) => {
        if (alive) {
          setRows(value);
          setExpected(value.map((row) => [...row]));
          setTempText(
            value
              .slice(2)
              .map((row) => row[2] || "")
              .join("\n")
              .replace(/\n+$/, ""),
          );
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [profile.id]);
  const change = (index: number, column: number, value: string) => {
    setRows((previous) => {
      const next = previous!.map((row) => [...row]);
      while (next.length <= index) next.push([]);
      next[index][column] = value;
      return next;
    });
    setDirty(true);
  };
  const stacks = [
    ...new Set([
      ...resumeTypes,
      ...(rows || [])
        .slice(2)
        .flatMap((row) => (row[4] || "").split(/[,;\n]/).map((v) => v.trim()))
        .filter(Boolean),
    ]),
  ];
  const selected = (rows || [])
    .slice(2)
    .flatMap((row) => (row[4] || "").split(/[,;\n]/).map((v) => v.trim()))
    .filter(Boolean);
  return (
    <section className="card">
      <div className="native-section-heading">
        <div>
          <h2>Profile blacklist</h2>
          <p>
            Column C: companies blocked only for this profile. Column E: allowed
            technology stacks.
          </p>
        </div>
        <button
          className="primary"
          disabled={busy || !dirty || !rows}
          onClick={() =>
            void perform("Blacklist saved to Google Sheets.", async () => {
              await window.desktop.careerWriteBlacklist(
                profile.id,
                rows!,
                expected,
              );
              setExpected(rows!.map((row) => [...row]));
              setDirty(false);
              await refresh();
            })
          }
        >
          Save blacklist to Google Sheets
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p>Loading blacklist...</p>}
      {rows && (
        <>
          <div className="native-blacklists">
            <label>
              Profile-specific companies
              <textarea
                aria-label="Profile blacklist companies"
                rows={10}
                value={tempText}
                onChange={(e) => {
                  setTempText(e.target.value);
                  const values = e.target.value.split("\n");
                  setRows((previous) => {
                    const next = previous!.map((row) => [...row]);
                    for (
                      let i = 0;
                      i < Math.max(next.length - 2, values.length);
                      i++
                    ) {
                      next[i + 2] ??= [];
                      next[i + 2][2] = values[i] || "";
                    }
                    return next;
                  });
                  setDirty(true);
                }}
              />
            </label>
          </div>
          <fieldset className="native-stack-picker">
            <legend>
              Eligible resume types / technology stacks (column E)
            </legend>
            <p>
              Only checked types are eligible for this profile. Shared choices
              are managed in Shared lists.
            </p>
            {stacks.map((stack) => (
              <label key={stack}>
                <input
                  type="checkbox"
                  checked={selected.includes(stack)}
                  onChange={(e) => {
                    const values = e.target.checked
                      ? [...selected, stack]
                      : selected.filter((s) => s !== stack);
                    for (
                      let i = 0;
                      i < Math.max(values.length, rows.length - 2);
                      i++
                    )
                      change(i + 2, 4, values[i] || "");
                  }}
                />
                {stack}
              </label>
            ))}
          </fieldset>
        </>
      )}
    </section>
  );
}
export function SheetAI({
  profile,
  templates,
  busy,
  perform,
  refresh,
}: EditorProps & { templates: CareerTemplate[] }) {
  const [draft, setDraft] = useState(profile),
    [models, setModels] = useState<string[]>([]),
    [dirty, setDirty] = useState(false);
  useUnsavedSheet(dirty);
  const edit = (next: CareerProfile) => {
    setDraft(next);
    setDirty(true);
  };
  useEffect(() => {
    if (!dirty) setDraft(profile);
  }, [profile.updatedAt, dirty]);
  const contract = resumeJsonContract(
    templates.find((t) => t.id === draft.defaultResumeTemplate)?.html,
    templates.find((t) => t.id === draft.defaultCoverTemplate)?.html,
    draft.tailoringPrompt,
  );
  return (
    <section className="card">
      <div className="native-section-heading">
        <div>
          <h2>Resume & cover letter generation</h2>
          <p>
            Each profile uses its own instructions and models. Generated PDFs go
            to its Drive-synced local folder; verified Google Drive URLs and
            status go into Links or Links - old.
          </p>
        </div>
        <button
          disabled={busy}
          onClick={() =>
            void perform("Text models loaded.", async () =>
              setModels(await window.desktop.careerTestPoe()),
            )
          }
        >
          Load Poe text models
        </button>
      </div>
      <div className="native-form-grid">
        {(["generationModel", "salaryModel"] as const).map((key) => (
          <label key={key}>
            {key === "generationModel"
              ? "Resume / cover letter model"
              : "Salary model"}
            <ModelCombobox
              label={
                key === "generationModel"
                  ? "Profile generation model"
                  : "Profile salary model"
              }
              value={draft[key]}
              models={models}
              onChange={(value) => edit({ ...draft, [key]: value })}
            />
          </label>
        ))}
      </div>
      <p>
        Search the loaded Poe catalog, then choose a model. Save prompts before
        starting generation.
      </p>
      {(["tailoringPrompt", "salaryPrompt"] as const).map((key) => (
        <label key={key}>
          {key === "tailoringPrompt"
            ? "Resume & cover letter generation prompt"
            : "Salary prompt"}
          <textarea
            aria-label={
              key === "tailoringPrompt"
                ? "Resume and cover letter prompt"
                : "Salary prompt"
            }
            rows={8}
            value={draft[key]}
            onChange={(e) => edit({ ...draft, [key]: e.target.value })}
          />
          <span>Load prompt from TXT</span>
          <input
            type="file"
            aria-label={
              key === "tailoringPrompt"
                ? "Load resume and cover letter prompt from TXT"
                : "Load salary prompt from TXT"
            }
            accept=".txt,text/plain"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void perform(
                "Prompt loaded. Save generation settings to apply it.",
                async () => {
                  if (!/\.txt$/i.test(file.name) || file.size > 400000)
                    throw new Error(
                      "Choose a TXT prompt up to 100,000 characters.",
                    );
                  const text = await file.text();
                  if (text.length > 100000)
                    throw new Error("Prompt exceeds 100,000 characters.");
                  setDraft((current) => ({
                    ...current,
                    [key]: text,
                    [key === "tailoringPrompt"
                      ? "tailoringPromptName"
                      : "salaryPromptName"]: file.name,
                  }));
                  setDirty(true);
                },
              );
            }}
          />
          <small>
            {
              draft[
                key === "tailoringPrompt"
                  ? "tailoringPromptName"
                  : "salaryPromptName"
              ]
            }
          </small>
        </label>
      ))}
      <p className="muted">
        AI responses must be JSON. The accepted structure below follows the
        selected templates; the original Aaron prompt keeps its project JSON
        format. Resume generation uses professional profile facts; salary
        generation uses the job description and candidate location.
      </p>
      <div className="native-form-grid">
        {(["resume", "cover"] as const).map((kind) => (
          <label key={kind}>
            {kind === "resume" ? "Resume template" : "Cover letter template"}
            <select
              value={
                kind === "resume"
                  ? draft.defaultResumeTemplate
                  : draft.defaultCoverTemplate
              }
              onChange={(e) =>
                edit({
                  ...draft,
                  [kind === "resume"
                    ? "defaultResumeTemplate"
                    : "defaultCoverTemplate"]: e.target.value,
                })
              }
            >
              <option value="">Built-in template</option>
              {templates
                .filter((t) => t.kind === kind)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
            <button
              disabled={busy}
              onClick={() =>
                void perform(
                  "HTML template imported. Review its JSON format below and save generation settings.",
                  async () => {
                    const imported = await window.desktop.careerImportHtml(
                      profile.id,
                      kind,
                    );
                    if (!imported) return;
                    setDraft((current) => ({
                      ...current,
                      [kind === "resume"
                        ? "defaultResumeTemplate"
                        : "defaultCoverTemplate"]: imported.id,
                    }));
                    setDirty(true);
                    await refresh();
                  },
                )
              }
            >
              Import {kind === "resume" ? "resume" : "cover letter"} HTML
            </button>
          </label>
        ))}
      </div>
      <section
        className="career-json-format"
        aria-label="Accepted AI response format"
      >
        <h3>Accepted resume & cover letter JSON</h3>
        <p>
          {contract.kind === "projects"
            ? "Project format from the imported template, like the original Google Sheets workflow."
            : "Standard format for the selected templates."}{" "}
          Return one JSON object with these exact keys. Text arrays contain
          strings, not HTML. The app renders the JSON into your HTML templates.
        </p>
        <textarea
          aria-label="Accepted resume and cover letter JSON"
          readOnly
          rows={20}
          spellCheck={false}
          value={JSON.stringify(contract.example, null, 2)}
        />
        {contract.sections.length > 0 && (
          <p>
            Required project arrays: {contract.sections.join(", ")}. Keep unused
            arrays empty rather than omitting them.
          </p>
        )}
        <details>
          <summary>Accepted salary JSON</summary>
          <textarea
            aria-label="Accepted salary JSON"
            readOnly
            rows={12}
            spellCheck={false}
            value={JSON.stringify(salaryJson, null, 2)}
          />
        </details>
        <p className="muted">
          Missing fields or invalid JSON trigger automatic retries. Save
          generation settings to apply a newly imported template.
        </p>
      </section>
      <button
        className="primary"
        disabled={busy}
        onClick={() =>
          void perform("Profile AI settings saved.", async () => {
            await window.desktop.careerSaveProfile(draft);
            setDirty(false);
            await refresh();
          })
        }
      >
        Save generation settings
      </button>
      <p className="muted">
        Shared Poe credentials are in Settings. A failed save can be retried
        using the saved generated version.
      </p>
    </section>
  );
}
