import { useMemo, useState } from "react";
import {
  applyStatuses,
  type CareerApplication,
  type CareerBatchTask,
  type CareerProfile,
} from "../../../../shared/career";
import { jobRuleReasons } from "../../../../shared/careerRules";
import { displayDate } from "../../../../shared/careerWorkbook";
import type { Perform } from "./SheetSetup";
export function SheetJobs({
  profiles,
  applications,
  tasks,
  busy,
  perform,
  refresh,
}: {
  profiles: CareerProfile[];
  applications: CareerApplication[];
  tasks: CareerBatchTask[];
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
}) {
  const [date, setDate] = useState(""),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [paste, setPaste] = useState(false),
    [text, setText] = useState(""),
    [editing, setEditing] = useState<CareerApplication>(),
    [onlyFailed, setOnlyFailed] = useState(false),
    [page, setPage] = useState(0),
    [importErrors, setImportErrors] = useState<string[]>([]);
  const ids = profiles.map((p) => p.id),
    rules = useMemo(
      () =>
        new Map(
          profiles.flatMap((p) => [
            ...jobRuleReasons(
              p,
              applications.filter((a) => a.profileId === p.id),
            ),
          ]),
        ),
      [profiles, applications],
    );
  const rows = applications.filter(
    (a) =>
      (!date || a.date === date) &&
      (!onlyFailed || a.processingStatus === "Error") &&
      [a.title, a.company, a.stack, a.url]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const visible = rows.slice(page * 75, (page + 1) * 75),
    days = [...new Set(visible.map((a) => a.date))].sort().reverse(),
    selection = selected.length
      ? rows.filter((a) => selected.includes(a.id)).map((a) => a.id)
      : rows.map((a) => a.id);
  const start = (
    action: "prepare" | "salary" | "tailor" | "workflow",
    failed = false,
  ) =>
    void perform("Google Sheets batch queued.", async () => {
      const targets = failed
        ? tasks
            .filter(
              (t) =>
                t.state === "Error" &&
                ids.includes(t.profileId) &&
                t.applicationId,
            )
            .map((t) => t.applicationId)
        : selection;
      if (!targets.length) throw new Error("No matching job rows.");
      await window.desktop.careerBatchStart(failed ? "retry" : action, ids, [
        ...new Set(targets),
      ]);
      await refresh();
    });
  const importRows = async (value: string, html = "") => {
    const result = await window.desktop.careerBatchImport(ids, value, html);
    setImportErrors(
      (result.errors || []).map(
        (error) =>
          (profiles.find((p) => p.id === error.profileId)?.preferredName ||
            profiles.find((p) => p.id === error.profileId)?.name) +
          ": " +
          error.message,
      ),
    );
    if (!result.errors?.length) {
      setPaste(false);
      setText("");
    }
    await refresh();
    return (
      result.imported +
      " jobs added directly to the selected Google Sheets; " +
      result.skipped +
      " existing links skipped."
    );
  };
  return (
    <>
      {!!importErrors.length && (
        <section className="card" role="alert">
          <h3>Some profile sheets could not receive links</h3>
          {importErrors.map((error) => (
            <p key={error}>{error}</p>
          ))}
          <p>
            Retry the paste after resolving access. Existing links are skipped.
          </p>
        </section>
      )}
      <section className="card native-jobs-actions">
        <div className="native-section-heading">
          <div>
            <h2>Jobs across selected profiles</h2>
            <p>
              Paste once, write to the selected Google Sheets, then run the
              workflow across profiles. Generated links return to each sheet.
            </p>
          </div>
          <button
            className="primary"
            disabled={busy || !ids.length}
            onClick={() => setPaste(true)}
          >
            Paste links to selected profiles
          </button>
        </div>
        <div className="button-row">
          <button
            disabled={busy || !selection.length}
            onClick={() => start("prepare")}
          >
            1. Check postings
          </button>
          <button
            disabled={busy || !selection.length}
            onClick={() => start("salary")}
          >
            2. Generate salaries
          </button>
          <button
            disabled={busy || !selection.length}
            onClick={() => start("tailor")}
          >
            3. Generate resumes & covers
          </button>
          <button
            className="primary"
            disabled={busy || !selection.length}
            onClick={() => start("workflow")}
          >
            Run complete workflow
          </button>
          <button
            disabled={
              busy ||
              !tasks.some(
                (t) => t.state === "Error" && ids.includes(t.profileId),
              )
            }
            onClick={() => start("workflow", true)}
          >
            Retry failed jobs
          </button>
        </div>
      </section>
      <section className="card">
        <div className="native-job-filters">
          <label>
            Date
            <select
              aria-label="Job date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setPage(0);
                setSelected([]);
              }}
            >
              <option value="">All dates</option>
              {[...new Set(applications.map((a) => a.date))]
                .sort()
                .reverse()
                .map((day) => (
                  <option key={day} value={day}>
                    {displayDate(day)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Search jobs
            <input
              aria-label="Search Google Sheet jobs"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Title, company, stack or link"
            />
          </label>
          <label className="native-check">
            <input
              type="checkbox"
              checked={onlyFailed}
              onChange={(e) => {
                setOnlyFailed(e.target.checked);
                setPage(0);
              }}
            />
            Failed jobs only
          </label>
        </div>
        <div className="native-section-heading">
          <span>
            {rows.length} jobs / {profiles.length} selected profiles
          </span>
          <div className="button-row">
            <button onClick={() => setSelected(rows.map((a) => a.id))}>
              Select filtered rows
            </button>
            <button onClick={() => setSelected([])}>Clear selection</button>
            <button
              disabled={busy || !selection.length}
              onClick={() => {
                if (
                  window.confirm(
                    "Remove red or struck-through application-link rows in the current date/selection from Google Sheets?",
                  )
                )
                  void perform("", async () => {
                    const results = await window.desktop.careerRemoveRed(
                      ids,
                      selection,
                    );
                    await refresh();
                    return results
                      .map(
                        (r) =>
                          (profiles.find((p) => p.id === r.profileId)
                            ?.preferredName ||
                            profiles.find((p) => p.id === r.profileId)?.name) +
                          ": " +
                          r.message,
                      )
                      .join("\n");
                  });
              }}
            >
              Remove red rows from Sheets
            </button>
            <button
              disabled={busy || !selected.length}
              onClick={() => {
                if (
                  window.confirm(
                    "Delete the selected job rows from the Google Sheets?",
                  )
                )
                  void perform("", async () => {
                    const count = await window.desktop.careerBatchRemove(
                      ids,
                      selected,
                    );
                    setSelected([]);
                    await refresh();
                    return count + " rows deleted from Google Sheets.";
                  });
              }}
            >
              Delete selected rows
            </button>
          </div>
        </div>
        {!rows.length && (
          <div className="native-empty">
            <h3>No jobs in this view</h3>
            <p>
              Read your Google Sheets or paste job links into the selected
              profiles.
            </p>
          </div>
        )}
        {days.map((day) => (
          <div className="native-day" key={day}>
            <h3>{displayDate(day)}</h3>
            <div className="native-table-scroll">
              <table className="native-job-table">
                <thead>
                  <tr>
                    {[
                      "",
                      "Profile",
                      "Job / company",
                      "Stack",
                      "Apply status",
                      "Generation",
                      "Resume",
                      "Cover",
                      "",
                    ].map((name, index) => (
                      <th key={index}>{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible
                    .filter((a) => a.date === day)
                    .map((a) => (
                      <tr
                        key={a.id}
                        className={a.excluded ? "native-red-row" : ""}
                      >
                        <td>
                          <input
                            aria-label={
                              "Select job " + a.company + " " + a.title
                            }
                            type="checkbox"
                            checked={selected.includes(a.id)}
                            onChange={(e) =>
                              setSelected((previous) =>
                                e.target.checked
                                  ? [...previous, a.id]
                                  : previous.filter((id) => id !== a.id),
                              )
                            }
                          />
                        </td>
                        <td>
                          {profiles.find((p) => p.id === a.profileId)
                            ?.preferredName ||
                            profiles.find((p) => p.id === a.profileId)?.name}
                        </td>
                        <td>
                          <a
                            href={a.url}
                            onClick={(e) => {
                              e.preventDefault();
                              void perform("", () =>
                                window.desktop.careerOpenUrl(a.url),
                              );
                            }}
                          >
                            {a.title}
                          </a>
                          <small>{a.company}</small>
                          {!!rules.get(a.id)?.length && (
                            <small className="warning-text">
                              {rules.get(a.id)!.join("; ")}
                            </small>
                          )}
                        </td>
                        <td>{a.stack || "-"}</td>
                        <td>{a.status}</td>
                        <td>
                          <span
                            className={
                              "native-generation " +
                              a.processingStatus.toLowerCase()
                            }
                          >
                            {a.processingStatus}
                          </span>
                          {a.error && (
                            <small role="status" className="warning-text">
                              {a.error}
                            </small>
                          )}
                        </td>
                        <td>
                          {a.resumeUrl && /^https:\/\//.test(a.resumeUrl) && (
                            <button
                              onClick={() =>
                                void perform("", () =>
                                  window.desktop.careerOpenUrl(a.resumeUrl),
                                )
                              }
                            >
                              Open resume
                            </button>
                          )}
                        </td>
                        <td>
                          {a.coverUrl && /^https:\/\//.test(a.coverUrl) && (
                            <button
                              onClick={() =>
                                void perform("", () =>
                                  window.desktop.careerOpenUrl(a.coverUrl),
                                )
                              }
                            >
                              Open cover
                            </button>
                          )}
                        </td>
                        <td>
                          <button disabled={busy} onClick={() => setEditing(a)}>
                            Edit row
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
        {rows.length > 75 && (
          <div className="button-row">
            <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <span>
              Page {page + 1} of {Math.ceil(rows.length / 75)}
            </span>
            <button
              disabled={(page + 1) * 75 >= rows.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
      {paste && (
        <div className="modal-backdrop">
          <div className="modal native-profile-dialog">
            <h2>Paste into {profiles.length} Google Sheets</h2>
            {!!importErrors.length && (
              <div role="alert">
                {importErrors.map((error) => (
                  <p key={error}>{error}</p>
                ))}
              </div>
            )}
            <p>
              Paste links or copied Logs rows. Duplicate links are skipped per
              profile.
            </p>
            <textarea
              aria-label="Job links to Google Sheets"
              rows={12}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const html = e.clipboardData.getData("text/html");
                if (html) {
                  e.preventDefault();
                  const plain = e.clipboardData.getData("text/plain");
                  void perform("", () => importRows(plain, html));
                }
              }}
            />
            <div className="button-row">
              <button disabled={busy} onClick={() => setPaste(false)}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy || !text.trim()}
                onClick={() => void perform("", () => importRows(text))}
              >
                Add to selected Google Sheets
              </button>
            </div>
          </div>
        </div>
      )}
      {editing && (
        <div className="modal-backdrop">
          <form
            className="modal native-profile-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              void perform("Job row saved to Google Sheets.", async () => {
                await window.desktop.careerSaveApplication(editing);
                setEditing(undefined);
                await refresh();
              });
            }}
          >
            <h2>Edit Google Sheet job row</h2>
            <div className="native-form-grid">
              {(["title", "company", "url", "stack", "comment"] as const).map(
                (field) => (
                  <label key={field}>
                    {
                      {
                        title: "Job title",
                        company: "Company",
                        url: "Application link",
                        stack: "Resume type",
                        comment: "Comment",
                      }[field]
                    }
                    <input
                      required={
                        field === "url" ||
                        field === "title" ||
                        field === "company"
                      }
                      value={editing[field]}
                      onChange={(e) =>
                        setEditing({ ...editing, [field]: e.target.value })
                      }
                    />
                  </label>
                ),
              )}
              <label>
                Posting check
                <select
                  value={editing.validity}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      validity: e.target.value as CareerApplication["validity"],
                      validityReason: "Manually reviewed",
                    })
                  }
                >
                  {["Unchecked", "Valid", "Invalid", "Uncertain"].map(
                    (value) => (
                      <option key={value}>{value}</option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Apply status
                <select
                  value={editing.status}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      status: e.target.value as CareerApplication["status"],
                    })
                  }
                >
                  {[...new Set([editing.status, ...applyStatuses])].map(
                    (status) => (
                      <option key={status}>{status}</option>
                    ),
                  )}
                </select>
              </label>
            </div>
            <label>
              Job description
              <textarea
                rows={8}
                value={editing.description}
                onChange={(e) =>
                  setEditing({ ...editing, description: e.target.value })
                }
              />
            </label>
            <div className="button-row">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(undefined)}
              >
                Cancel
              </button>
              <button className="primary" disabled={busy} type="submit">
                Save row to Google Sheets
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
