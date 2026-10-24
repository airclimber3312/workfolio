import { useUnsavedSheet } from "./useUnsavedSheet";
import { useEffect, useState } from "react";
import type { CareerProfile, CareerTemplate } from "../../../../shared/career";
import type { Perform } from "./SheetSetup";
type EditorProps = {
  profile: CareerProfile;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
};
export function SheetInfo({ profile, busy, perform, refresh }: EditorProps) {
  const [rows, setRows] = useState<string[][]>(),
    [expected, setExpected] = useState<string[][]>([]),
    [error, setError] = useState(""),
    [reveal, setReveal] = useState(false),
    [newLabel, setNewLabel] = useState(""),
    [dirty, setDirty] = useState(false);
  useUnsavedSheet(dirty);
  useEffect(() => {
    let alive = true;
    void window.desktop
      .careerReadInfo(profile.id)
      .then((value) => {
        if (alive) {
          setRows(value);
          setExpected(value.map((row) => [...row]));
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [profile.id]);
  return (
    <section className="card">
      <div className="native-section-heading">
        <div>
          <h2>Profile info</h2>
          <p>
            Live values from the fourth Google Sheet tab. Saving updates those
            cells directly.
          </p>
        </div>
        <button
          className="primary"
          disabled={busy || !dirty || !rows}
          onClick={() =>
            void perform("Info saved to Google Sheets.", async () => {
              await window.desktop.careerWriteInfo(profile.id, rows!, expected);
              setExpected(rows!.map((row) => [...row]));
              setDirty(false);
              await refresh();
            })
          }
        >
          Save Info to Google Sheets
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p>Reading Info from Google Sheets...</p>}
      <label className="native-check">
        <input
          type="checkbox"
          checked={reveal}
          onChange={(e) => setReveal(e.target.checked)}
        />
        Show private Info values
      </label>
      <div className="native-info-grid">
        {rows?.map((row, index) => {
          if (!row[0]?.trim()) return null;
          const privateField = /password|ssn|dob|birth|license/i.test(row[0]);
          return (
            <label key={index}>
              {row[0]}
              {!privateField &&
              ((row[1]?.length || 0) > 160 ||
                /prompt|experience|summary|skills/i.test(row[0])) ? (
                <textarea
                  rows={/prompt|experience/i.test(row[0]) ? 7 : 3}
                  value={row[1] || ""}
                  onChange={(e) => {
                    setRows((previous) =>
                      previous!.map((r, i) =>
                        i === index ? [r[0], e.target.value] : r,
                      ),
                    );
                    setDirty(true);
                  }}
                />
              ) : (
                <input
                  aria-label={"Info " + row[0]}
                  type={privateField && !reveal ? "password" : "text"}
                  autoComplete="off"
                  value={row[1] || ""}
                  onChange={(e) => {
                    setRows((previous) =>
                      previous!.map((r, i) =>
                        i === index ? [r[0], e.target.value] : r,
                      ),
                    );
                    setDirty(true);
                  }}
                />
              )}
            </label>
          );
        })}
      </div>
      {rows && (
        <div className="native-add-info">
          <input
            aria-label="New Info field label"
            placeholder="New field, for example Experience"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
          />
          <button
            disabled={busy || !newLabel.trim()}
            onClick={() => {
              setRows([...rows, [newLabel.trim().replace(/:$/, "") + ":", ""]]);
              setNewLabel("");
              setDirty(true);
            }}
          >
            Add Info field
          </button>
        </div>
      )}
      <p className="muted">
        Use Experience, Summary, Skills and Bid Prompt fields for resume facts
        and generation instructions. Existing custom fields remain in the sheet.
      </p>
    </section>
  );
}
export function SheetBlacklists({
  profile,
  busy,
  perform,
  refresh,
}: EditorProps) {
  const [rows, setRows] = useState<string[][]>(),
    [expected, setExpected] = useState<string[][]>([]),
    [error, setError] = useState(""),
    [profileText, setProfileText] = useState(""),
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
          setProfileText(
            value
              .slice(2)
              .map((row) => row[1] || "")
              .join("\n")
              .replace(/\n+$/, ""),
          );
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
      "Golang",
      "Java",
      "Node.js",
      "Python",
      "Not Valid",
      "React",
      "Angular",
      "Data",
      "AI",
      "DevOps",
      ...(rows || [])
        .slice(2)
        .map((row) => row[4])
        .filter(Boolean),
    ]),
  ];
  const selected = (rows || [])
    .slice(2)
    .map((row) => row[4])
    .filter(Boolean);
  return (
    <section className="card">
      <div className="native-section-heading">
        <div>
          <h2>Profile blacklist</h2>
          <p>
            Column B: this profile. Column C: temporary restrictions. Column E:
            allowed technology stacks.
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
      {!rows && !error && <p>Reading Blacklist from Google Sheets...</p>}
      {rows && (
        <>
          <div className="native-blacklists">
            <label>
              Profile companies
              <textarea
                aria-label="Profile blacklist companies"
                rows={10}
                value={profileText}
                onChange={(e) => {
                  setProfileText(e.target.value);
                  const values = e.target.value.split("\n");
                  setRows((previous) => {
                    const next = previous!.map((row) => [...row]);
                    for (
                      let i = 0;
                      i < Math.max(next.length - 2, values.length);
                      i++
                    ) {
                      next[i + 2] ??= [];
                      next[i + 2][1] = values[i] || "";
                    }
                    return next;
                  });
                  setDirty(true);
                }}
              />
            </label>
            <label>
              Temporary companies
              <textarea
                aria-label="Temporary blacklist companies"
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
            <legend>Allowed technology stacks</legend>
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
  return (
    <section className="card">
      <div className="native-section-heading">
        <div>
          <h2>Resume & cover letter generation</h2>
          <p>
            Each profile uses its own instructions and models. Generated PDFs go
            directly to its Google Drive folder; browser links and status go
            into Logs.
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
            <select
              aria-label={
                key === "generationModel"
                  ? "Profile generation model"
                  : "Profile salary model"
              }
              value={draft[key]}
              onChange={(e) => edit({ ...draft, [key]: e.target.value })}
            >
              <option value="">Shared default from Settings</option>
              {[...new Set([draft[key], ...models])]
                .filter(Boolean)
                .map((model) => (
                  <option key={model}>{model}</option>
                ))}
            </select>
          </label>
        ))}
      </div>
      <label>
        Bid Prompt (synced to Info)
        <textarea
          aria-label="Profile bid prompt"
          rows={8}
          value={draft.tailoringPrompt}
          onChange={(e) => edit({ ...draft, tailoringPrompt: e.target.value })}
        />
      </label>
      <label>
        Salary instructions
        <textarea
          rows={4}
          value={draft.salaryPrompt}
          onChange={(e) => edit({ ...draft, salaryPrompt: e.target.value })}
        />
      </label>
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
                void perform("HTML template imported.", async () => {
                  await window.desktop.careerImportHtml(profile.id, kind);
                  await refresh();
                })
              }
            >
              Import {kind === "resume" ? "resume" : "cover letter"} HTML
            </button>
          </label>
        ))}
      </div>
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
        Shared Poe credentials are in Settings. A failed upload can be retried
        using the saved generated version.
      </p>
    </section>
  );
}
