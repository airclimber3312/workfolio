import { bidSalaryLabel } from "../../../../shared/careerSalary";
import { profileToday } from "../../../../shared/careerWorkbook";
import { DateFilter } from "../../components/DateFilter";
import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Square, ClipboardPaste, Trash2, RefreshCw } from "lucide-react";
import type { CareerBatchSnapshot } from "../../../../shared/career";
import { jobRuleReasons } from "../../../../shared/careerRules";
type Perform = (
  message: string,
  action: () => Promise<unknown>,
) => Promise<void>;
export function BatchWorkspace({
  perform,
  onUpdated,
}: {
  perform: Perform;
  onUpdated: () => Promise<void>;
}) {
  const [data, setData] = useState<CareerBatchSnapshot>(),
    [profiles, setProfiles] = useState<string[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [query, setQuery] = useState(""),
    [date, setDate] = useState(""),
    [flagged, setFlagged] = useState(false),
    [text, setText] = useState(""),
    [pasteOpen, setPasteOpen] = useState(false),
    [page, setPage] = useState(0);
  const anchor = useRef(""),
    initialized = useRef(false),
    alive = useRef(true);
  const refresh = async () => {
    const next = await window.desktop.careerBatchSnapshot();
    if (!alive.current) return;
    setData(next);
    if (!initialized.current) {
      setProfiles(
        next.profiles
          .filter((p) => !["Archived", "Retired"].includes(p.status))
          .map((p) => p.id),
      );
      initialized.current = true;
      if (next.profiles[0]) setDate(profileToday(next.profiles[0]));
    }
  };
  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = setInterval(() => void refresh().catch(() => {}), 1500);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, []);
  const reasons = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const p of data?.profiles || [])
      for (const [id, why] of jobRuleReasons(
        p,
        data!.applications.filter((a) => a.profileId === p.id),
      ))
        result.set(id, why);
    return result;
  }, [data]);
  const rows = (data?.applications || []).filter(
      (a) =>
        profiles.includes(a.profileId) &&
        (!date || a.date === date) &&
        (!flagged || !!reasons.get(a.id)?.length) &&
        [a.title, a.company, a.stack, a.url]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    ),
    pages = Math.max(1, Math.ceil(rows.length / 50)),
    visible = rows.slice(
      Math.min(page, pages - 1) * 50,
      (Math.min(page, pages - 1) + 1) * 50,
    ),
    active = data?.running || false;
  const changeSelection = (id: string, shift: boolean, checked: boolean) => {
    const from = rows.findIndex((a) => a.id === anchor.current),
      to = rows.findIndex((a) => a.id === id),
      ids =
        shift && from >= 0
          ? rows
              .slice(Math.min(from, to), Math.max(from, to) + 1)
              .map((a) => a.id)
          : [id];
    setSelected((old) =>
      checked
        ? [...new Set([...old, ...ids])]
        : old.filter((x) => !ids.includes(x)),
    );
    anchor.current = id;
  };
  const paste = async (value: string, html = "") => {
    const result = await window.desktop.careerBatchImport(
      profiles,
      value,
      html,
    );
    setPasteOpen(false);
    setText("");
    await refresh();
    await onUpdated();
    if (result.imported)
      await window.desktop.careerBatchStart(
        "prepare",
        profiles,
        result.applications,
      );
    return `${result.imported} jobs added; ${result.skipped} existing links skipped. Posting checks started.`;
  };
  const start = (
    action: "prepare" | "salary" | "tailor" | "sync" | "workflow",
    onlyFailed = false,
  ) =>
    void perform("Batch queued.", async () => {
      const failed = data?.tasks
        .filter(
          (t) =>
            t.state === "Error" &&
            t.action === action &&
            profiles.includes(t.profileId),
        )
        .map((t) => t.applicationId);
      await window.desktop.careerBatchStart(
        action,
        profiles,
        onlyFailed
          ? failed
          : selected.length
            ? selected
            : rows.map((a) => a.id),
      );
      await refresh();
    });
  const remove = (onlyFlagged: boolean) => {
    const targets = onlyFlagged
      ? rows.filter((a) => reasons.get(a.id)?.length)
      : rows.filter((a) => selected.includes(a.id));
    if (!targets.length) return;
    if (
      !confirm(
        `Remove ${targets.length} ${onlyFlagged ? "flagged" : "selected"} job rows across selected profiles? Exported files are kept.`,
      )
    )
      return;
    void perform("", async () => {
      const count = await window.desktop.careerBatchRemove(
        profiles,
        targets.map((a) => a.id),
        onlyFlagged,
      );
      setSelected([]);
      await refresh();
      await onUpdated();
      return `${count} job rows removed.`;
    });
  };
  return (
    <section className="career-batch">
      <div className="career-batch-heading">
        <div>
          <div className="eyebrow">AUTOMATION WORKSPACE</div>
          <h2>One workflow. Every selected profile.</h2>
          <p>
            Paste once, check and filter each profile, then generate salaries
            and tailored documents.
          </p>
        </div>
        <span className="badge">{active ? "Batch running" : "Ready"}</span>
      </div>
      <div className="card">
        <div className="career-actions">
          <strong>Profiles</strong>
          <button
            onClick={() => setProfiles((data?.profiles || []).map((p) => p.id))}
          >
            Select all
          </button>
          <button onClick={() => setProfiles([])}>Clear</button>
        </div>
        <div className="career-profile-chips">
          {data?.profiles.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={profiles.includes(p.id)}
                onChange={(e) => {
                  setProfiles((old) =>
                    e.target.checked
                      ? [...old, p.id]
                      : old.filter((id) => id !== p.id),
                  );
                  setSelected([]);
                }}
              />
              {p.preferredName || p.name}
              <small>{p.generationModel || "Default model"}</small>
            </label>
          ))}
        </div>
      </div>
      <div className="card">
        <div className="career-batch-steps">
          <button
            className="primary"
            disabled={active || !profiles.length || !rows.length}
            onClick={() => start("workflow")}
          >
            Run complete workflow
          </button>
          <button
            className="primary"
            disabled={active || !profiles.length}
            onClick={() => setPasteOpen((v) => !v)}
          >
            <ClipboardPaste size={16} />
            Paste to selected profiles
          </button>
          <button
            disabled={active || !profiles.length}
            onClick={() => start("prepare")}
          >
            1. Check postings
          </button>
          <button
            disabled={active || !profiles.length}
            onClick={() => start("salary")}
          >
            2. Generate salaries
          </button>
          <button
            disabled={active || !profiles.length}
            onClick={() => start("tailor")}
          >
            <Play size={14} />
            3. Tailor resume + cover
          </button>
          <button
            disabled={active || !profiles.length}
            onClick={() => start("sync")}
          >
            4. Sync workbooks
          </button>
          <button
            disabled={!active}
            onClick={() =>
              void perform(
                "Stopping after current requests finish.",
                async () => {
                  await window.desktop.careerBatchCancel();
                  await refresh();
                },
              )
            }
          >
            <Square size={14} />
            Stop
          </button>
        </div>
        {pasteOpen && (
          <div className="career-paste">
            <textarea
              autoFocus
              aria-label="Paste jobs for profiles"
              placeholder="Paste spreadsheet rows or one HTTPS job link per line. Ctrl+V preserves red/struck-through exclusions."
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                e.preventDefault();
                void perform("", () =>
                  paste(
                    e.clipboardData.getData("text/plain"),
                    e.clipboardData.getData("text/html"),
                  ),
                );
              }}
            />
            <button
              disabled={!text.trim()}
              onClick={() => void perform("", () => paste(text))}
            >
              Import and check
            </button>
          </div>
        )}
        <div className="career-grid-toolbar">
          <DateFilter
            value={date}
            label="batch jobs"
            onChange={(value) => {
              setDate(value);
              setPage(0);
              setSelected([]);
            }}
          />
          <input
            aria-label="Search batch jobs"
            placeholder="Search all selected profiles"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          <label className="check-row">
            <input
              type="checkbox"
              checked={flagged}
              onChange={(e) => {
                setFlagged(e.target.checked);
                setPage(0);
              }}
            />
            Flagged only
          </label>
          <span>
            {rows.length} jobs · {selected.length} selected
          </span>
          <button onClick={() => setSelected(rows.map((a) => a.id))}>
            Select all results
          </button>
          <button onClick={() => setSelected([])}>Clear selection</button>
          <button disabled={active} onClick={() => remove(true)}>
            <Trash2 size={14} />
            Remove flagged
          </button>
          <button
            disabled={active || !selected.length}
            onClick={() => remove(false)}
          >
            Remove selected
          </button>
        </div>
        <div
          className="career-batch-grid"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "a") {
              e.preventDefault();
              setSelected(rows.map((a) => a.id));
            }
            if (e.key === "Delete" && !active) remove(false);
          }}
        >
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select visible batch rows"
                    checked={
                      !!visible.length &&
                      visible.every((a) => selected.includes(a.id))
                    }
                    onChange={(e) =>
                      setSelected((old) =>
                        e.target.checked
                          ? [...new Set([...old, ...visible.map((a) => a.id)])]
                          : old.filter(
                              (id) => !visible.some((a) => a.id === id),
                            ),
                      )
                    }
                  />
                </th>
                <th>Profile</th>
                <th>Job</th>
                <th>Resume type</th>
                <th>Salary</th>
                <th>Check / exclusion</th>
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a) => (
                <tr
                  key={a.id}
                  className={
                    (reasons.get(a.id)?.length ? "flagged " : "") +
                    (selected.includes(a.id) ? "selected" : "")
                  }
                  onClick={(e) => {
                    if (
                      (e.target as HTMLElement).closest("button,input,select")
                    )
                      return;
                    changeSelection(a.id, e.shiftKey, !selected.includes(a.id));
                  }}
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(a.id)}
                      aria-label={"Select batch " + a.title}
                      onClick={(e) =>
                        changeSelection(
                          a.id,
                          e.shiftKey,
                          !selected.includes(a.id),
                        )
                      }
                      onChange={() => {}}
                    />
                  </td>
                  <td>
                    {data?.profiles.find((p) => p.id === a.profileId)
                      ?.preferredName ||
                      data?.profiles.find((p) => p.id === a.profileId)?.name}
                  </td>
                  <td>
                    <strong>{a.title}</strong>
                    <small>{a.company}</small>
                  </td>
                  <td>{a.stack || "Not identified"}</td>
                  <td>
                    {bidSalaryLabel(
                      data!.profiles.find((p) => p.id === a.profileId)!,
                      a,
                    ) || "Not generated"}
                  </td>
                  <td title={reasons.get(a.id)?.join("; ") || a.validityReason}>
                    {reasons.get(a.id)?.join("; ") || a.validity}
                  </td>
                  <td>{a.progress}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <p className="career-empty">
              Choose profiles and paste your job rows once to begin.
            </p>
          )}
        </div>
        <div className="career-actions">
          <button disabled={page <= 0} onClick={() => setPage((v) => v - 1)}>
            Previous
          </button>
          <span>
            {Math.min(page, pages - 1) + 1} / {pages}
          </span>
          <button
            disabled={page >= pages - 1}
            onClick={() => setPage((v) => v + 1)}
          >
            Next
          </button>
          <small>
            Shift-click selects a range. Ctrl+A selects all filtered results.
            Delete removes selected rows.
          </small>
        </div>
      </div>
      <div className="card">
        <div className="career-actions">
          <h3>Batch activity</h3>
          <span>
            {data?.tasks.filter((t) => t.state === "Done").length || 0} done ·{" "}
            {data?.tasks.filter((t) => t.state === "Error").length || 0} failed
          </span>
          {(["prepare", "salary", "tailor", "sync", "workflow"] as const).map(
            (action) => (
              <button
                key={action}
                disabled={
                  active ||
                  !data?.tasks.some(
                    (t) => t.state === "Error" && t.action === action,
                  )
                }
                onClick={() => start(action, true)}
              >
                <RefreshCw size={12} />
                Retry {action}
              </button>
            ),
          )}
        </div>
        <div className="career-activity">
          {data?.tasks
            .slice()
            .reverse()
            .slice(0, 100)
            .map((t) => (
              <div key={t.id}>
                <b>{data.profiles.find((p) => p.id === t.profileId)?.name}</b>
                <span>
                  {data.applications.find((a) => a.id === t.applicationId)
                    ?.title || "Workbook"}
                </span>
                <span>
                  {t.action} · {t.state}
                </span>
                {t.error && <small role="status">{t.error}</small>}
              </div>
            ))}
        </div>
      </div>
    </section>
  );
}
