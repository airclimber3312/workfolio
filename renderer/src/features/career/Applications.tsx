import { jobRuleReasons } from "../../../../shared/careerRules";
import { useMemo, useState } from "react";
import DOMPurify from "dompurify";
import {
  Plus,
  Search,
  Trash2,
  ExternalLink,
  Sparkles,
  FileDown,
  Save,
} from "lucide-react";
import {
  applyStatuses as applicationStates,
  careerProgress,
  blankApplication,
  type CareerApplication,
  type CareerProfile,
  type CareerDocument,
  type CareerTemplate,
} from "../../../../shared/career";
import {
  visibleLogHeaders,
  displayDate,
  profileToday,
} from "../../../../shared/careerWorkbook";
import {
  adjustedSalary,
  bidSalaryLabel,
  salaryFromDescription,
} from "../../../../shared/careerSalary";
import { DateFilter } from "../../components/DateFilter";
import { Field } from "./ProfileEditor";
type Perform = (
  message: string,
  action: () => Promise<unknown>,
) => Promise<void>;
function GridCell({
  value,
  onSave,
  label,
  type = "text",
}: {
  value: string;
  onSave: (value: string) => void;
  label: string;
  type?: string;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="career-grid-input"
      aria-label={label}
      type={type}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onSave(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
export function Applications({
  profile,
  applications,
  documents,
  templates,
  googleConnected,
  busy,
  perform,
  refresh,
  onDirty,
}: {
  profile: CareerProfile;
  applications: CareerApplication[];
  documents: CareerDocument[];
  templates: CareerTemplate[];
  googleConnected: boolean;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const [query, setQuery] = useState(""),
    [date, setDate] = useState(profileToday(profile)),
    [status, setStatus] = useState(""),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState(""),
    [checks, setChecks] = useState<string[]>([]),
    [paste, setPaste] = useState<string | null>(null),
    [dirty, setDirty] = useState(false);
  const reasons = jobRuleReasons(profile, applications);
  const [anchor, setAnchor] = useState("");
  const filtered = useMemo(
      () =>
        applications.filter(
          (a) =>
            (!date || a.date === date) &&
            (!status || a.status === status) &&
            [a.title, a.company, a.stack, a.url, a.comment]
              .join(" ")
              .toLowerCase()
              .includes(query.toLowerCase()),
        ),
      [applications, date, status, query],
    ),
    pages = Math.max(1, Math.ceil(filtered.length / 50)),
    currentPage = Math.min(page, pages - 1),
    visible = filtered.slice(currentPage * 50, (currentPage + 1) * 50),
    job = applications.find((a) => a.id === selected);
  const save = (a: CareerApplication, patch: Partial<CareerApplication>) =>
    void perform("Application saved.", async () => {
      await window.desktop.careerSaveApplication({ ...a, ...patch });
      await refresh();
    });
  const select = (id: string) => {
    if (dirty && !window.confirm("Discard unsaved detail edits?")) return;
    setSelected(id);
    setDirty(false);
    onDirty(false);
  };
  const importRows = (text: string, html = "") =>
    void perform("", async () => {
      const count = await window.desktop.careerImportRows(
        profile.id,
        text,
        html,
      );
      await refresh();
      return (
        count +
        " jobs pasted. Red/struck-through links excluded when formatting is available."
      );
    });
  const copy = (today = false) =>
    void perform("Rows copied to clipboard.", () =>
      window.desktop.careerCopyRows(
        profile.id,
        today
          ? { date: profileToday(profile), headers: false }
          : {
              ids: checks.length ? checks : filtered.map((a) => a.id),
              headers: false,
            },
      ),
    );
  return (
    <div className="career-sheet-workspace">
      <section className="card">
        <div className="career-grid-toolbar">
          <h2>Application logs</h2>
          <DateFilter
            value={date}
            label="applications"
            onChange={(v) => {
              setDate(v);
              setPage(0);
            }}
          />
          <button
            onClick={() => {
              setDate(profileToday(profile));
              setPage(0);
            }}
          >
            Today
          </button>
          <div className="search-box">
            <Search size={14} />
            <input
              aria-label="Search applications"
              placeholder="Search jobs"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <select
            aria-label="Filter application status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {applicationStates.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <button
            disabled={busy}
            aria-label="Add application"
            onClick={() =>
              void perform("Application added.", async () => {
                const a = blankApplication(profile.id);
                a.title = "New application";
                a.company = "To review";
                a.date = date || profileToday(profile);
                const saved = await window.desktop.careerSaveApplication(a);
                select(saved.id);
                await refresh();
              })
            }
          >
            <Plus size={14} />
          </button>
        </div>
        <div className="career-actions">
          <button
            disabled={busy || !visible.length}
            onClick={() => setChecks(visible.map((a) => a.id))}
          >
            Select shown
          </button>
          <button
            disabled={busy || !checks.length}
            onClick={() =>
              void perform("Links checked.", async () => {
                await window.desktop.careerValidate(profile.id, checks);
                await refresh();
              })
            }
          >
            Check selected
          </button>
          <button
            disabled={busy || !checks.length}
            onClick={() =>
              void perform("Salary batch queued.", () =>
                window.desktop.careerBatchStart("salary", [profile.id], checks),
              )
            }
          >
            Generate salaries
          </button>
          <button
            disabled={busy}
            onClick={() => {
              const ids = filtered
                .filter((a) => reasons.get(a.id)?.length)
                .map((a) => a.id);
              if (
                ids.length &&
                confirm(
                  "Remove " +
                    ids.length +
                    " flagged rows? Exported files are kept.",
                )
              )
                void perform("Flagged rows removed.", async () => {
                  await window.desktop.careerBatchRemove(
                    [profile.id],
                    ids,
                    true,
                  );
                  await refresh();
                });
            }}
          >
            Remove flagged rows
          </button>
          <button
            disabled={busy || !checks.length}
            onClick={() =>
              void perform("Tailoring batch queued.", async () => {
                await window.desktop.careerBatchStart(
                  "tailor",
                  [profile.id],
                  checks,
                );
                await refresh();
              })
            }
          >
            Tailor selected
          </button>
          <button
            disabled={busy || !checks.length}
            onClick={() => {
              if (
                window.confirm(
                  "Delete selected local job history and generated document records? Files are kept.",
                )
              )
                void perform("Selected jobs deleted.", async () => {
                  await window.desktop.careerDeleteApplications(
                    profile.id,
                    checks,
                  );
                  setChecks([]);
                  await refresh();
                });
            }}
          >
            <Trash2 size={13} />
            Delete selected
          </button>
          <button disabled={busy} onClick={() => copy(false)}>
            Copy selected / shown
          </button>
          <button disabled={busy} onClick={() => copy(true)}>
            Copy today
          </button>
          <button disabled={busy} onClick={() => setPaste("")}>
            Paste rows
          </button>
          <small>
            {filtered.length} jobs - Ctrl+V to paste spreadsheet rows directly
          </small>
        </div>
        <div
          className="career-grid-scroll"
          tabIndex={0}
          aria-label="Application spreadsheet"
          onPaste={(e) => {
            if ((e.target as HTMLElement).closest("textarea")) return;
            const text = e.clipboardData.getData("text/plain");
            if (
              !text.includes("\t") &&
              !text.includes("\n") &&
              (e.target as HTMLElement).tagName === "INPUT"
            )
              return;
            e.preventDefault();
            importRows(text, e.clipboardData.getData("text/html"));
          }}
        >
          <table className="career-log-grid">
            <thead>
              <tr>
                <th />
                <th />
                <th>Career progress (app only)</th>
                {visibleLogHeaders.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((a, i) => (
                <tr
                  key={a.id}
                  className={
                    (a.id === selected ? "selected " : "") +
                    (reasons.get(a.id)?.length ? "flagged" : "")
                  }
                >
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Select " + a.title}
                      checked={checks.includes(a.id)}
                      onClick={(e) => {
                        const from = visible.findIndex((v) => v.id === anchor),
                          to = i,
                          range =
                            e.shiftKey && from >= 0
                              ? visible
                                  .slice(
                                    Math.min(from, to),
                                    Math.max(from, to) + 1,
                                  )
                                  .map((v) => v.id)
                              : [a.id];
                        setChecks((old) =>
                          old.includes(a.id)
                            ? old.filter((id) => !range.includes(id))
                            : [...new Set([...old, ...range])],
                        );
                        setAnchor(a.id);
                      }}
                      onChange={() => {}}
                    />
                  </td>
                  <td>
                    <button
                      onClick={() => select(a.id)}
                      aria-label={"Review " + a.title}
                    >
                      Review
                    </button>
                  </td>
                  <td>
                    <select
                      aria-label={"Career progress " + a.id}
                      value={a.progress}
                      onChange={(e) =>
                        save(a, {
                          progress: e.target
                            .value as CareerApplication["progress"],
                        })
                      }
                    >
                      {careerProgress.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </td>
                  <td>{currentPage * 50 + i + 1}</td>
                  <td>
                    <GridCell
                      key={a.date}
                      label={"Date " + a.id}
                      value={a.date}
                      type="date"
                      onSave={(v) => save(a, { date: v })}
                    />
                  </td>
                  <td>
                    <GridCell
                      key={a.title}
                      label={"Job title " + a.id}
                      value={a.title}
                      onSave={(v) => save(a, { title: v })}
                    />
                  </td>
                  <td>
                    <GridCell
                      key={a.company}
                      label={"Company " + a.id}
                      value={a.company}
                      onSave={(v) => save(a, { company: v })}
                    />
                  </td>
                  <td>
                    <GridCell
                      key={a.url}
                      label={"Application link " + a.id}
                      value={a.url}
                      onSave={(v) => save(a, { url: v })}
                    />
                  </td>
                  <td>
                    <button
                      className="career-description-cell"
                      title={a.description}
                      onClick={() => select(a.id)}
                    >
                      {a.description || "Add job description"}
                    </button>
                  </td>
                  <td>
                    <select
                      aria-label={"Resume type " + a.id}
                      value={a.stack}
                      onChange={(e) => save(a, { stack: e.target.value })}
                    >
                      <option value="">Select resume type</option>
                      {[
                        ...new Set(
                          [
                            a.stack,
                            ...profile.allowedStacks,
                            ...profile.skills,
                          ].filter(Boolean),
                        ),
                      ].map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </td>
                  <td>{bidSalaryLabel(profile, a)}</td>
                  <td>
                    <select
                      aria-label={"Apply status " + a.id}
                      value={a.status}
                      disabled={busy}
                      onChange={(e) =>
                        save(a, {
                          status: e.target.value as CareerApplication["status"],
                        })
                      }
                    >
                      {applicationStates.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <GridCell
                      key={a.comment}
                      label={"Comment " + a.id}
                      value={a.comment}
                      onSave={(v) => save(a, { comment: v })}
                    />
                  </td>
                  <td>
                    {a.resumeUrl && (
                      <button
                        className="career-link"
                        onClick={() =>
                          void perform("", () =>
                            window.desktop.careerOpenUrl(a.resumeUrl),
                          )
                        }
                      >
                        Resume PDF
                      </button>
                    )}
                  </td>
                  <td>
                    {a.coverUrl && (
                      <button
                        className="career-link"
                        onClick={() =>
                          void perform("", () =>
                            window.desktop.careerOpenUrl(a.coverUrl),
                          )
                        }
                      >
                        Cover letter PDF
                      </button>
                    )}
                  </td>
                  <td>
                    {a.lastRunAt
                      ? new Date(a.lastRunAt).toLocaleDateString("en-US")
                      : ""}
                  </td>
                  <td title={reasons.get(a.id)?.join("; ")}>
                    {reasons.get(a.id)?.join("; ") || a.error}
                  </td>
                  <td>{a.processingStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!visible.length && (
            <div className="career-empty">
              Paste today's rows from your sheet, or add a job.
            </div>
          )}
        </div>
        <div className="career-pagination">
          <button
            disabled={!currentPage}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous
          </button>
          <small>
            {currentPage + 1} / {pages}
          </small>
          <button
            disabled={currentPage + 1 === pages}
            onClick={() => setPage(currentPage + 1)}
          >
            Next
          </button>
        </div>
      </section>
      {job && (
        <details className="card career-review-panel" open>
          <summary>{job.title} ? tailoring & document review</summary>
          <ApplicationEditor
            key={job.id + ":" + job.updatedAt}
            profile={profile}
            application={job}
            documents={documents.filter((d) => d.applicationId === job.id)}
            templates={templates}
            googleConnected={googleConnected}
            busy={busy}
            perform={perform}
            refresh={refresh}
            onDirty={(v) => {
              setDirty(v);
              onDirty(v);
            }}
          />
        </details>
      )}
      {paste !== null && (
        <div className="modal-backdrop">
          <div className="modal career-import">
            <h2>Paste spreadsheet rows</h2>
            <p>
              Paste 15 columns with or without headers, or one job URL per row.
              Direct Ctrl+V in the table also preserves red-link exclusion.
            </p>
            <textarea
              rows={10}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
            <div className="career-actions">
              <button onClick={() => setPaste(null)}>Cancel</button>
              <button
                disabled={busy || !paste}
                onClick={() => {
                  importRows(paste);
                  setPaste(null);
                }}
              >
                Import
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ApplicationEditor({
  profile,
  application,
  documents,
  templates,
  googleConnected,
  busy,
  perform,
  refresh,
  onDirty,
}: {
  googleConnected: boolean;
  profile: CareerProfile;
  application: CareerApplication;
  documents: CareerDocument[];
  templates: CareerTemplate[];
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const [manuallyReviewed, setManuallyReviewed] = useState(false);
  const [a, setA] = useState(application),
    [resume, setResume] = useState(""),
    [cover, setCover] = useState(""),
    [documentId, setDocumentId] = useState(documents[0]?.id || ""),
    [preview, setPreview] = useState<"resume" | "cover" | "json">("resume");
  const update = <K extends keyof CareerApplication>(
    key: K,
    value: CareerApplication[K],
  ) => {
    if (["url", "company", "stack", "description"].includes(key))
      setManuallyReviewed(false);
    setA((old) => ({
      ...old,
      [key]: value,
      ...(["salaryMin", "salaryMax", "salaryPeriod"].includes(key)
        ? {
            salarySource: "Manual" as const,
            salaryExplanation: "Manually adjusted.",
          }
        : {}),
    }));
    onDirty(true);
  };
  const save = async () => {
    await window.desktop.careerSaveApplication(a, manuallyReviewed);
    onDirty(false);
  };
  const d = documents.find((d) => d.id === documentId) || documents[0],
    { annualMin, annualMax, hourlyMin, hourlyMax } = adjustedSalary(profile, a);
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void perform("Application saved.", async () => {
            await save();
            await refresh();
          });
        }}
      >
        <div className="career-detail-heading">
          <div>
            <h2>{application.title}</h2>
            <p>{application.company}</p>
          </div>
          <button disabled={busy} className="primary">
            <Save size={14} />
            Save
          </button>
        </div>
        <fieldset className="career-fieldset" disabled={busy}>
          <div className="career-form-grid">
            {(["title", "company", "url", "date", "stack"] as const).map(
              (key, i) => (
                <Field
                  key={key}
                  label={
                    [
                      "Job title",
                      "Company",
                      "Application link",
                      "Application date",
                      "Resume technology stack",
                    ][i]
                  }
                >
                  <input
                    type={
                      key === "date" ? "date" : key === "url" ? "url" : "text"
                    }
                    required
                    value={a[key]}
                    list={key === "stack" ? "career-stacks" : undefined}
                    onChange={(e) => update(key, e.target.value)}
                  />
                </Field>
              ),
            )}
            <datalist id="career-stacks">
              {[...new Set([...profile.allowedStacks, ...profile.skills])].map(
                (s) => (
                  <option key={s} value={s} />
                ),
              )}
            </datalist>
            <Field label="Application status">
              <select
                value={a.status}
                onChange={(e) =>
                  update(
                    "status",
                    e.target.value as CareerApplication["status"],
                  )
                }
              >
                {applicationStates.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Job description" wide>
              <textarea
                rows={7}
                value={a.description}
                onChange={(e) => update("description", e.target.value)}
              />
            </Field>
            <Field label="Salary minimum (USD)">
              <input
                type="number"
                min={0}
                value={a.salaryMin}
                onChange={(e) => update("salaryMin", Number(e.target.value))}
              />
            </Field>
            <Field label="Salary maximum (USD)">
              <input
                type="number"
                min={0}
                value={a.salaryMax}
                onChange={(e) => update("salaryMax", Number(e.target.value))}
              />
            </Field>
            <Field label="Salary period">
              <select
                value={a.salaryPeriod}
                onChange={(e) =>
                  update("salaryPeriod", e.target.value as "Hourly" | "Annual")
                }
              >
                <option>Annual</option>
                <option>Hourly</option>
              </select>
            </Field>
            <Field label="Link validity · manual review override">
              <select
                value={a.validity}
                onChange={(e) => {
                  update(
                    "validity",
                    e.target.value as CareerApplication["validity"],
                  );
                  update("validityReason", "Manually reviewed.");
                  setManuallyReviewed(true);
                }}
              >
                {["Unchecked", "Valid", "Invalid", "Uncertain"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <small className="wide">
              Annual ${annualMin.toLocaleString("en-US")}–$
              {annualMax.toLocaleString("en-US")} · Hourly $
              {hourlyMin.toFixed(2)}–${hourlyMax.toFixed(2)} ·{" "}
              {profile.hoursPerYear} hours/year
            </small>
            <Field label="Comment" wide>
              <textarea
                rows={2}
                value={a.comment}
                onChange={(e) => update("comment", e.target.value)}
              />
            </Field>
            <Field label="Resume URL · paste Drive browser link">
              <input
                type="url"
                value={a.resumeUrl}
                onChange={(e) => update("resumeUrl", e.target.value)}
              />
            </Field>
            <Field label="Cover letter URL">
              <input
                type="url"
                value={a.coverUrl}
                onChange={(e) => update("coverUrl", e.target.value)}
              />
            </Field>
          </div>
          <div className="career-actions">
            <button
              type="button"
              onClick={() => {
                const s = salaryFromDescription(a.description);
                if (!s) {
                  void perform(
                    "",
                    async () =>
                      "No explicit USD salary range found. Generate documents to obtain a labeled AI estimate, or enter a range manually.",
                  );
                  return;
                }
                setA((old) => ({
                  ...old,
                  salaryMin: s.min,
                  salaryMax: s.max,
                  salaryPeriod: s.period,
                  salarySource: s.source,
                  salaryExplanation: s.explanation,
                }));
                onDirty(true);
              }}
            >
              Use salary from JD
            </button>
            <button
              type="button"
              disabled={!a.url}
              onClick={() =>
                void perform("", () => window.desktop.careerOpenUrl(a.url))
              }
            >
              <ExternalLink size={14} />
              Open posting
            </button>
            <button
              type="button"
              onClick={() =>
                void perform("Link check completed.", async () => {
                  await save();
                  await window.desktop.careerValidate(profile.id, [a.id]);
                  await refresh();
                })
              }
            >
              Check job link
            </button>
          </div>
          {a.validityReason && <p>{a.validityReason}</p>}
          <details className="career-section" open>
            <summary>Resume & cover letter generation</summary>
            <p>
              Uses your saved professional facts and this job description
              through Poe. Match scores are advisory. Review documents before
              applying.
            </p>
            <div className="career-form-grid">
              <Field label="Resume template">
                <select
                  value={resume}
                  onChange={(e) => setResume(e.target.value)}
                >
                  <option value="">Built-in resume</option>
                  {templates
                    .filter((t) => t.kind === "resume")
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="Cover letter template">
                <select
                  value={cover}
                  onChange={(e) => setCover(e.target.value)}
                >
                  <option value="">Built-in cover letter</option>
                  {templates
                    .filter((t) => t.kind === "cover")
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <button
              type="button"
              className="primary"
              disabled={a.validity !== "Valid" || !a.description.trim()}
              onClick={() =>
                void perform("", async () => {
                  await save();
                  const r = await window.desktop.careerGenerate(
                    profile.id,
                    a.id,
                    resume || undefined,
                    cover || undefined,
                  );
                  onDirty(false);
                  await refresh();
                  return r.syncError
                    ? "Documents saved locally. Synchronization warning: " +
                        r.syncError
                    : "Resume and cover letter generated and saved.";
                })
              }
            >
              <Sparkles size={15} />
              Generate documents & match score
            </button>
            <small>
              Check the posting or mark it Valid after manual review to enable
              generation.
            </small>
          </details>
        </fieldset>
      </form>
      {d && (
        <div className="career-generated">
          <div className="career-detail-heading">
            <div>
              <h2>
                Generated documents{" "}
                <span className="career-score">{d.result.score}/100</span>
              </h2>
              <small>
                {d.model} · {new Date(d.createdAt).toLocaleString("en-US")}
              </small>
            </div>
            <select
              aria-label="Document version"
              value={d.id}
              onChange={(e) => setDocumentId(e.target.value)}
            >
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {new Date(doc.createdAt).toLocaleString("en-US")} ·{" "}
                  {doc.result.score}/100
                </option>
              ))}
            </select>
          </div>
          <details className="career-section">
            <summary>Match evidence & gaps</summary>
            <p>
              <b>Strengths</b>
            </p>
            <ul>
              {d.result.strengths.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
            <p>
              <b>Gaps</b>
            </p>
            <ul>
              {d.result.gaps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </details>
          <div className="career-tabs">
            {(["resume", "cover", "json"] as const).map((kind) => (
              <button
                key={kind}
                className={preview === kind ? "active" : ""}
                onClick={() => setPreview(kind)}
              >
                {kind === "cover"
                  ? "Cover letter"
                  : kind === "json"
                    ? "JSON"
                    : "Resume"}
              </button>
            ))}
          </div>
          {preview === "json" ? (
            <pre className="career-json">
              {JSON.stringify(d.result, null, 2)}
            </pre>
          ) : (
            <iframe
              title="Generated document preview"
              sandbox=""
              className="career-preview"
              srcDoc={
                '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:;">' +
                DOMPurify.sanitize(
                  preview === "resume" ? d.resumeHtml : d.coverHtml,
                  { ADD_TAGS: ["style"] },
                )
              }
            />
          )}
          <div className="career-actions">
            {(preview === "json" ? ["json"] : ["html", "pdf", "json"]).map(
              (format) => (
                <button
                  key={format}
                  disabled={busy}
                  onClick={() =>
                    void perform("", async () => {
                      const path = await window.desktop.careerExport(
                        d.id,
                        preview === "cover" ? "cover" : "resume",
                        format as "html" | "pdf" | "json",
                      );
                      return path ? "Document exported." : undefined;
                    })
                  }
                >
                  <FileDown size={14} />
                  Export {format.toUpperCase()}
                </button>
              ),
            )}
            <button
              disabled={busy || !googleConnected}
              title={
                googleConnected
                  ? "Upload both PDFs and fill their Drive links"
                  : "Connect Google in Connections first"
              }
              onClick={() =>
                void perform("", async () => {
                  const uploaded = await window.desktop.careerUploadDocuments(
                    d.id,
                  );
                  await refresh();
                  return uploaded.syncError
                    ? "PDFs uploaded and links saved. Synchronization warning: " +
                        uploaded.syncError
                    : "PDFs uploaded to Drive and document links saved.";
                })
              }
            >
              Upload PDFs to Drive
            </button>
          </div>
        </div>
      )}
    </>
  );
}
