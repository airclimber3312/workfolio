import {NoteModelPicker} from '../notes/NoteModelPicker';
import {careerModelSelection} from '../../../../shared/noteProviders';
import { profileTemplateValues } from "../../../../shared/careerTemplateData";
import { CompanyListEditor } from "./CompanyListEditor";
import { AIRequestEditor } from "./AIRequestEditor";
import { TemplateInstructions } from "./TemplateInstructions";
import { aiRequestSettings } from "../../../../shared/careerAIRequest";
import {
  resumeJsonContract,
  salaryJson,
  selectedProfileTemplates,
} from "../../../../shared/careerJson";
import { useUnsavedSheet } from "./useUnsavedSheet";
import { useEffect, useId, useState, type DragEvent } from "react";
import { profileGenerationSettingsSchema, type CareerProfile, type CareerTemplate } from "../../../../shared/career";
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
  const [editingEnabled, setEditingEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setEditingEnabled(false);
  }, [profile.id]);
  useUnsavedSheet(dirty && !saving);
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
    <section className="card career-sheet-surface" aria-busy={!rows && !error}>
      {!rows && !error && (
        <div className="career-sheet-loading" role="status" aria-live="polite">
          <div className="career-loading-message">
            <span className="career-spinner" />
            <strong>Loading blacklist...</strong>
            <p>You can view another tab or profile.</p>
          </div>
        </div>
      )}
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
          disabled={busy || !editingEnabled || !dirty || !rows}
          onClick={() => {
            setSaving(true);
            void perform("Blacklist saved to Google Sheets.", async () => {
              await window.desktop.careerWriteBlacklist(
                profile.id,
                rows!,
                expected,
              );
              setExpected(rows!.map((row) => [...row]));
              setDirty(false);
              setEditingEnabled(false);
              await refresh();
            }).finally(() => setSaving(false));
          }}
        >
          Save blacklist to Google Sheets
        </button>
      </div>
      <label className="native-check career-edit-toggle">
        <input
          type="checkbox"
          aria-label="Enable blacklist editing"
          disabled={busy}
          checked={editingEnabled}
          onChange={(e) => setEditingEnabled(e.target.checked)}
        />
        Enable editing
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="career-edit-lock">
        {rows && (
          <>
            <div className="native-blacklists">
              <CompanyListEditor
                label="Profile-specific companies"
                name="Profile blacklist companies"
                disabled={busy || !editingEnabled}
                value={tempText}
                onChange={(text) => {
                  setTempText(text);
                  const values = text.split("\n");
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
            </div>
            <fieldset
              className="native-stack-picker"
              disabled={busy || !editingEnabled}
            >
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
      </div>
    </section>
  );
}
export function SheetAI({
  profile,
  templates,
  busy: externalBusy,
  perform,
  refresh,
}: EditorProps & { templates: CareerTemplate[] }) {
  const [draft, setDraft] = useState(profile),
    [dirty, setDirty] = useState(false);
  const [workingLabel, setWorkingLabel] = useState("");
  const [kind, setKind] = useState<"documents" | "salary">("documents");
  const tabsId = useId();
  const [dropTarget, setDropTarget] = useState<string>();
  const busy = externalBusy || !!workingLabel;
  const performLocal = async (label: string, notice: string, action: () => Promise<void>) => {
    setWorkingLabel(label);
    try {
      await perform(notice, action, "profile:" + profile.id + ":ai:local");
    } finally {
      setWorkingLabel("");
    }
  };
  useUnsavedSheet(dirty);
  const edit = (next: CareerProfile) => {
    setDraft({...next,aiRequests:next.aiRequests??aiRequestSettings(next)});
    setDirty(true);
  };
  const importTemplate = (kind: "resume" | "cover", file?: File) =>
    performLocal(
      "Importing HTML template…",
      "HTML template imported. Review its JSON format alongside and save generation settings.",
      async () => {
        if (file && (!/\.html?$/i.test(file.name) || file.size > 2_000_000))
          throw new Error("Choose an HTML or HTM template up to 2 MB.");
        const imported = await window.desktop.careerImportHtml(
          profile.id,
          kind,
          file ? { name: file.name, html: await file.text() } : undefined,
        );
        if (!imported) return;
        setDraft(current => ({
          ...current,
          [kind === "resume" ? "defaultResumeTemplate" : "defaultCoverTemplate"]: imported.id,
        }));
        setDirty(true);
        await refresh();
      },
    );
  const loadPrompt = (key: "tailoringPrompt" | "salaryPrompt", file: File) =>
    performLocal(
      "Loading prompt…",
      "Prompt loaded. Save generation settings to apply it.",
      async () => {
        if (!/\.txt$/i.test(file.name) || file.size > 400_000)
          throw new Error("Choose a TXT prompt up to 100,000 characters.");
        const text = await file.text();
        if (text.length > 100_000) throw new Error("Prompt exceeds 100,000 characters.");
        setDraft(current => ({
          ...current,
          [key]: text,
          [key === "tailoringPrompt" ? "tailoringPromptName" : "salaryPromptName"]: file.name,
        }));
        setDirty(true);
      },
    );
  const dropZone = (target: string, load: (file: File) => Promise<void>) => ({
    "data-dragging": dropTarget === target,
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = busy ? "none" : "copy";
      if (!busy) setDropTarget(target);
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDropTarget(current => current === target ? undefined : current);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const files = event.dataTransfer.files;
      if (!files.length) return;
      event.preventDefault();
      setDropTarget(undefined);
      if (busy) return;
      if (files.length === 1) void load(files[0]);
      else void perform("Choose one file.", async () => { throw new Error("Drop one file at a time."); });
    },
  });
  useEffect(() => {
    if (!dirty) setDraft(profile);
  }, [profile.updatedAt, dirty]);
  const selectedTemplates = selectedProfileTemplates(draft, templates);
  const contract = resumeJsonContract(
    selectedTemplates.resume,
    selectedTemplates.cover,
    draft,
  );
  const isDocuments = kind === "documents";
  const modelKey = isDocuments ? "generationModel" : "salaryModel";
  const promptKey = isDocuments ? "tailoringPrompt" : "salaryPrompt";
  return (
    <div>
      <div className="career-ai-tabs" role="tablist" aria-label="Generation settings">
        {(["documents", "salary"] as const).map(tab => (
          <button key={tab} type="button" role="tab" id={`${tabsId}-${tab}`}
            data-kind={tab} tabIndex={kind === tab ? 0 : -1} aria-selected={kind === tab}
            aria-controls={`${tabsId}-panel`} onClick={() => setKind(tab)}
            onKeyDown={event => {
              const next = event.key === "Home" ? "documents" : event.key === "End" ? "salary" :
                ["ArrowLeft", "ArrowRight"].includes(event.key) ? (tab === "documents" ? "salary" : "documents") : undefined;
              if (!next) return;
              event.preventDefault();
              setKind(next);
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-kind="${next}"]`)?.focus();
            }}>
            {tab === "documents" ? "Resume & cover letter" : "Salary"}
          </button>
        ))}
      </div>
      <div className="career-ai-layout" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${kind}`}>
        <fieldset className="card career-ai-settings" data-accordion-scope disabled={busy}>
          <div className="native-section-heading">
            <div>
              <h2>{isDocuments ? "Resume & cover letter generation" : "Salary generation"}</h2>
              {isDocuments && <p>Generated PDFs go to this profile's Drive-synced folder. Workfolio writes the links and status to Google Sheets.</p>}
            </div>
          </div>
          {isDocuments && <div className="native-form-grid">
            {(["resume", "cover"] as const).map((kind) => (
              <div className="career-ai-file-field" key={kind} {...dropZone(kind, file => importTemplate(kind, file))}>
                <label htmlFor={`career-ai-${kind}-template`}>
                  {kind === "resume" ? "Resume template" : "Cover letter template"}
                </label>
                <select
                  id={`career-ai-${kind}-template`}
                  aria-label={
                    kind === "resume"
                      ? "Profile resume template"
                      : "Profile cover letter template"
                  }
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
                  <option value="">Import and select an HTML template</option>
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
                  onClick={() => void importTemplate(kind)}
                >
                  Import {kind === "resume" ? "resume" : "cover letter"} HTML
                </button>
                <small>Drop an HTML or HTM file here.</small>
              </div>
            ))}
          </div>}
          <section className="career-model-setting">
            <div className="career-model-setting-heading">
              <h3>{isDocuments ? "Resume and cover letter model" : "Salary model"}</h3>
              <button type="button" disabled={busy || !draft[modelKey]} onClick={() => edit({ ...draft, [modelKey]: "" })}>Use inherited model</button>
            </div>
            <NoteModelPicker key={modelKey} label={isDocuments ? "Profile generation" : "Profile salary"}
              value={careerModelSelection(draft[modelKey])} disabled={busy} onChange={value => edit({ ...draft, [modelKey]: value })}/>
          </section>
          <div className="career-ai-file-field career-ai-prompt-field" key={promptKey} {...dropZone(promptKey, file => loadPrompt(promptKey, file))}>
            <label htmlFor={`career-ai-${promptKey}`}>
              {isDocuments ? "Resume & cover letter generation prompt" : "Salary prompt"}
            </label>
            <textarea
              id={`career-ai-${promptKey}`}
              aria-label={
                isDocuments
                  ? "Resume and cover letter prompt"
                  : "Salary prompt"
              }
              rows={8}
              value={draft[promptKey]}
              onChange={(e) => edit({ ...draft, [promptKey]: e.target.value })}
            />
            <div className="career-ai-file-actions">
              <small>Drop a TXT file into the prompt to replace its text.</small>
              <label className="career-ai-file-browse">
                Browse TXT
                <input
                  type="file"
                  aria-label={isDocuments ? "Load resume and cover letter prompt from TXT" : "Load salary prompt from TXT"}
                  accept=".txt,text/plain"
                  disabled={busy}
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void loadPrompt(promptKey, file);
                  }}
                />
              </label>
            </div>
            <small>
              {
                draft[
                  isDocuments
                    ? "tailoringPromptName"
                    : "salaryPromptName"
                ]
              }
            </small>
          </div>
          <details className="career-ai-advanced">
            <summary>Advanced settings</summary>
            <AIRequestEditor key={kind} kind={kind} profile={draft} onChange={edit} templates={isDocuments ? selectedTemplates : undefined}/>
          </details>

          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void performLocal("Saving generation settings…", "Profile AI settings saved.", async () => {
                const settings = profileGenerationSettingsSchema.parse({
                  ...draft,
                  aiRequests: aiRequestSettings(draft),
                });
                await window.desktop.careerSaveProfileGenerationSettings(profile.id, settings);
                await refresh();
                setDirty(false);
              })
            }
          >
            Save generation settings
          </button>
          {workingLabel && <span className="career-ai-save-status muted" role="status">{workingLabel}</span>}
          <p className="muted">
            These settings are saved in Workfolio. Provider credentials are in Settings under AI.
          </p>
        </fieldset>
        <aside
          className="card career-json-format career-ai-json"
          data-accordion-scope
          aria-label={isDocuments ? "Accepted document response format" : "Accepted salary response format"}
        >
          {isDocuments ? <>
            <TemplateInstructions profile={draft} />
            <h3>Accepted resume & cover letter JSON</h3>
            {contract.kind === "missing" ? (
              <p>
                Import this profile's resume and cover letter HTML files to see
                their accepted JSON format. No default template is selected.
              </p>
            ) : (
              <>
                {!selectedTemplates.complete && (
                  <p role="status">
                    Import and select both HTML templates before generating
                    documents.
                  </p>
                )}
                <p>
                  JSON data keys match the selected HTML variables exactly. Use{" "}
                  {"{{data.key}}"} in HTML. AI returns only dynamic values; fixed
                  profile and automatic values are filled locally.
                </p>
                <textarea
                  aria-label="Accepted resume and cover letter JSON"
                  readOnly
                  rows={20}
                  spellCheck={false}
                  value={JSON.stringify(contract.example, null, 2)}
                />
                <p>
                  Text and array items support Markdown: **bold**, *italic*, lists
                  and paragraphs. Use {"<u>text</u>"} for underline. Attribute
                  values such as URLs stay plain text. The app renders the
                  formatting inside your HTML template; return no full HTML
                  documents or nested objects. For arrays, use
                  {" {{#each data.experience}}<p>{{this}}</p>{{/each}}"}.
                  Loop fields appear as arrays in the accepted JSON above.
                </p>
                {contract.localKeys.length > 0 && (
                  <details open>
                    <summary>
                      Profile and automatic variables (filled locally)
                    </summary>
                    <dl className="career-template-bindings">
                      {contract.localKeys.map((key) => (
                        <div key={key}>
                          <dt>
                            <code>{"data." + key}</code>
                          </dt>
                          <dd>
                            {Object.hasOwn(profileTemplateValues(draft), key)
                              ? profileTemplateValues(draft)[key] || "(empty)"
                              : "Automatic date or job value"}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
                <p>
                  AI responses use status: Done or Not Valid. Not Valid jobs are not
                  retried. The app marks generation as Failed for invalid or
                  incomplete JSON and other generation errors, retrying recoverable
                  failures.
                </p>
                <pre>
                  {JSON.stringify(
                    {
                      status: "Not Valid",
                      data: {},
                      reason: "Job does not fit this profile and prompt",
                    },
                    null,
                    2,
                  )}
                </pre>

                <p className="muted">
                  Missing fields or invalid JSON trigger automatic retries. Save
                  generation settings to apply a newly imported template.
                </p>
              </>
            )}
          </> : <>
            <h3>Accepted salary JSON</h3>
            <textarea
              aria-label="Accepted salary JSON"
              readOnly
              rows={12}
              spellCheck={false}
              value={JSON.stringify({ ...salaryJson, data: { ...salaryJson.data, currency: draft.salaryCurrencies?.[0] || (draft.salaryCurrencies ? "EUR" : "USD") } }, null, 2)}
            />
          </>}
        </aside>
      </div>
    </div>
  );
}
