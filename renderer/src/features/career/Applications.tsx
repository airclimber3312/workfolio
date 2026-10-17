import { useMemo, useState } from "react";
import DOMPurify from "dompurify";
import {
  Plus,
  Search,
  Trash2,
  ExternalLink,
  Sparkles,
  CheckCheck,
  FileDown,
  Clipboard,
  Upload,
  ArrowLeft,
  ArrowRight,
  Save,
} from "lucide-react";
import {
  applicationStates,
  blankApplication,
  type CareerApplication,
  type CareerProfile,
  type CareerDocument,
  type CareerTemplate,
} from "../../../../shared/career";
import {
  adjustedSalary,
  salaryFromDescription,
} from "../../../../shared/careerSalary";
import { DateFilter } from "../../components/DateFilter";
import { Field } from "./ProfileEditor";

type Perform = (
  message: string,
  action: () => Promise<unknown>,
) => Promise<void>;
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
  googleConnected: boolean;
  profile: CareerProfile;
  applications: CareerApplication[];
  documents: CareerDocument[];
  templates: CareerTemplate[];
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const [query, setQuery] = useState(""),
    [date, setDate] = useState(""),
    [status, setStatus] = useState(""),
    [validOnly, setValidOnly] = useState(false),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState(""),
    [checks, setChecks] = useState<string[]>([]),
    [paste, setPaste] = useState<string | null>(null),
    [dirty, setDirty] = useState(false);
  const filtered = useMemo(
      () =>
        applications.filter(
          (a) =>
            (!date || a.date === date) &&
            (!status || a.status === status) &&
            (!validOnly || a.validity === "Valid") &&
            [a.title, a.company, a.stack, a.url, a.comment]
              .join(" ")
              .toLowerCase()
              .includes(query.toLowerCase()),
        ),
      [applications, date, status, validOnly, query],
    ),
    pages = Math.max(1, Math.ceil(filtered.length / 25)),
    currentPage = Math.min(page, pages - 1),
    visible = filtered.slice(currentPage * 25, (currentPage + 1) * 25);
  const choose = (id: string) => {
    if (dirty && !window.confirm("Discard unsaved application changes?"))
      return;
    setSelected(id);
    setDirty(false);
    onDirty(false);
  };
  const changeDirty = (value: boolean) => {
    setDirty(value);
    onDirty(value);
  };
  const selectedJob = applications.find((a) => a.id === selected);
  return (
    <div className="career-applications">
      <section className="card career-job-list">
        <div className="card-heading">
          <div className="section-title">
            <h2>Applications</h2>
            <DateFilter
              value={date}
              label="applications"
              onChange={(v) => {
                setDate(v);
                setPage(0);
              }}
            />
          </div>
          <button
            disabled={busy}
            title="Add application"
            aria-label="Add application"
            onClick={() =>
              void perform("Application added.", async () => {
                if (
                  dirty &&
                  !window.confirm("Discard unsaved application changes?")
                )
                  return;
                const draft = blankApplication(profile.id);
                draft.title = "New application";
                draft.company = "Company";
                const a = await window.desktop.careerSaveApplication(draft);
                setSelected(a.id);
                changeDirty(false);
                await refresh();
              })
            }
          >
            <Plus size={16} />
          </button>
        </div>
        <div className="search-box">
          <Search size={15} />
          <input
            aria-label="Search applications"
            placeholder="Search company, title or stack…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </div>
        <div className="career-filters">
          <select
            aria-label="Filter application status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All statuses</option>
            {applicationStates.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <label className="check-row">
            <input
              type="checkbox"
              checked={validOnly}
              onChange={(e) => {
                setValidOnly(e.target.checked);
                setPage(0);
              }}
            />
            Valid links only
          </label>
        </div>
        <div className="career-actions">
          <button
            disabled={busy || !visible.length}
            onClick={() =>
              setChecks([...new Set([...checks, ...visible.map((a) => a.id)])])
            }
          >
            Select shown
          </button>
          <button
            disabled={busy || !checks.length}
            onClick={() =>
              void perform("Selected job links checked.", async () => {
                await window.desktop.careerValidate(profile.id, checks);
                await refresh();
              })
            }
          >
            <CheckCheck size={14} />
            Check ({checks.length})
          </button>
          <button
            title="Delete selected applications"
            disabled={busy || !checks.length}
            onClick={() => {
              if (
                window.confirm(
                  "Delete " +
                    checks.length +
                    " selected applications and their local generated documents? Exported files and Google Sheet rows are kept.",
                )
              )
                void perform("Selected applications deleted.", async () => {
                  await window.desktop.careerDeleteApplications(
                    profile.id,
                    checks,
                  );
                  setChecks([]);
                  changeDirty(false);
                  await refresh();
                });
            }}
          >
            <Trash2 size={14} />
          </button>
          {checks.length > 0 && (
            <button onClick={() => setChecks([])}>Clear selection</button>
          )}
        </div>
        <small>{filtered.length} jobs</small>
        <div className="career-job-scroll">
          {visible.map((a, i) => (
            <div key={a.id}>
              {(i === 0 || visible[i - 1].date !== a.date) && (
                <div className="career-date-group">
                  {new Date(a.date + "T12:00:00").toLocaleDateString("en-US", {
                    dateStyle: "medium",
                  })}
                </div>
              )}
              <div
                className={
                  "career-job-row" + (selected === a.id ? " selected" : "")
                }
              >
                <input
                  type="checkbox"
                  aria-label={"Select " + a.title}
                  checked={checks.includes(a.id)}
                  onChange={(e) =>
                    setChecks(
                      e.target.checked
                        ? [...checks, a.id]
                        : checks.filter((id) => id !== a.id),
                    )
                  }
                />
                <button onClick={() => choose(a.id)}>
                  <b>{a.title}</b>
                  <span>{a.company}</span>
                  <small>
                    {a.stack || "No stack"} · {a.status}{" "}
                    <i
                      className={"career-validity " + a.validity.toLowerCase()}
                    >
                      {a.validity}
                    </i>
                  </small>
                </button>
              </div>
            </div>
          ))}
          {!visible.length && (
            <div className="career-empty">
              Add a job or paste rows copied from your sheet.
            </div>
          )}
        </div>
        <div className="career-pagination">
          <button
            aria-label="Previous application page"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            <ArrowLeft size={14} />
          </button>
          <small>
            {currentPage + 1} / {pages}
          </small>
          <button
            aria-label="Next application page"
            disabled={currentPage + 1 === pages}
            onClick={() => setPage(currentPage + 1)}
          >
            <ArrowRight size={14} />
          </button>
        </div>
        <div className="career-actions">
          <button disabled={busy} onClick={() => setPaste("")}>
            <Upload size={13} />
            Paste sheet rows
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void perform("Job rows copied, including headers.", () =>
                window.desktop.careerCopyRows(profile.id),
              )
            }
          >
            <Clipboard size={13} />
            Copy to sheet
          </button>
        </div>
      </section>
      <section className="card career-job-detail">
        {selectedJob ? (
          <ApplicationEditor
            key={selectedJob.id + ":" + selectedJob.updatedAt}
            profile={profile}
            application={selectedJob}
            documents={documents.filter(
              (d) => d.applicationId === selectedJob.id,
            )}
            templates={templates}
            googleConnected={googleConnected}
            busy={busy}
            perform={perform}
            refresh={refresh}
            onDirty={changeDirty}
          />
        ) : (
          <div className="career-empty">
            <Sparkles size={30} />
            <h2>A focused application, every time.</h2>
            <p>
              Select a job to check its link, tailor documents and track your
              next step.
            </p>
          </div>
        )}
      </section>
      {paste !== null && (
        <div className="modal-backdrop">
          <div
            className="modal career-import"
            role="dialog"
            aria-label="Import sheet rows"
          >
            <h2>Paste rows from Google Sheets</h2>
            <p>
              Include the header row. Multiline and quoted cells are supported.
              Existing rows match by Workfolio ID or link, title and date;
              imports update matches.
            </p>
            <textarea
              rows={12}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              placeholder="Num&#9;Date&#9;Job Title&#9;Company Name&#9;Application Link…"
            />
            <div className="career-actions">
              <button disabled={busy} onClick={() => setPaste(null)}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy || !paste.trim()}
                onClick={() =>
                  void perform("", async () => {
                    const n = await window.desktop.careerImportRows(
                      profile.id,
                      paste,
                    );
                    setPaste(null);
                    await refresh();
                    return n + " job rows imported.";
                  })
                }
              >
                Import rows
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
                    ? "Documents saved locally. Sheet sync failed: " +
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
                    ? "PDFs uploaded and links saved. Sheet sync failed: " +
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
