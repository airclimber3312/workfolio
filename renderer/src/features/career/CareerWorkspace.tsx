import { leaveSheetEditor } from "./useUnsavedSheet";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Plus, ExternalLink, Square } from "lucide-react";
import type {
  CareerBatchSnapshot,
  CareerSnapshot,
  CareerProfile,
  SheetActionResult,
} from "../../../../shared/career";
import type { DesktopState } from "../../hooks/useDesktop";
import { GoogleAccount, SheetSetup, type Perform } from "./SheetSetup";
import { SheetJobs } from "./SheetJobs";
import { SheetInfo, SheetBlacklists, SheetAI } from "./SheetEditors";
import "../../styles/career.css";
const tabs = [
  ["jobs", "Jobs & generation"],
  ["overview", "Overview"],
  ["blacklists", "Blacklists"],
  ["info", "Profile info"],
  ["ai", "AI & templates"],
] as const;
export function CareerWorkspace({ state }: { state: DesktopState }) {
  const [snapshot, setSnapshot] = useState<CareerSnapshot>(),
    [batch, setBatch] = useState<CareerBatchSnapshot>(),
    [current, setCurrent] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [tab, setTab] = useState("jobs"),
    [busy, setBusy] = useState(false),
    [editing, setEditing] = useState<CareerProfile | null | undefined>(),
    [results, setResults] = useState<SheetActionResult[]>([]),
    [common, setCommon] = useState(""),
    [commonDirty, setCommonDirty] = useState(false);
  const currentRef = useRef(""),
    initialized = useRef(false),
    alive = useRef(true),
    working = useRef(false),
    autoRead = useRef(false);
  const refresh = useCallback(async () => {
    const requested = currentRef.current;
    const [all, summary] = await Promise.all([
      window.desktop.careerSnapshot(currentRef.current || undefined),
      window.desktop.careerBatchSnapshot(),
    ]);
    if (!alive.current || requested !== currentRef.current) return;
    if (!initialized.current) {
      initialized.current = true;
      setSelected(all.profiles.filter((p) => p.sheetId).map((p) => p.id));
    }
    const id = all.profiles.some((p) => p.id === currentRef.current)
      ? currentRef.current
      : all.profiles[0]?.id || "";
    if (id !== currentRef.current) {
      currentRef.current = id;
      setCurrent(id);
      const next = await window.desktop.careerSnapshot(id || undefined);
      if (!alive.current || currentRef.current !== id) return;
      setSnapshot(next);
    } else setSnapshot(all);
    setBatch(summary);
  }, []);
  const perform: Perform = useCallback(
    async (message, action) => {
      if (working.current) return;
      working.current = true;
      setBusy(true);
      try {
        state.setError("");
        const value = await action();
        if (typeof value === "string" && value) state.setNotice(value);
        else if (message) state.setNotice(message);
      } catch (error) {
        state.setError(
          (error as Error).message.replace(
            /^Error invoking remote method '[^']+': Error: /,
            "",
          ),
        );
        await refresh().catch(() => {});
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [refresh],
  );
  useEffect(() => {
    alive.current = true;
    void refresh().catch((e) => state.setError(e.message));
    return () => {
      alive.current = false;
    };
  }, [refresh]);
  useEffect(() => {
    const timer = setInterval(() => {
      void window.desktop
        .careerBatchSnapshot()
        .then((value) => {
          if (!alive.current) return;
          setBatch((previous) => {
            if (previous?.running && !value.running) void refresh();
            return value;
          });
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    if (!commonDirty)
      setCommon((snapshot?.profiles[0]?.globalBlacklist || []).join("\n"));
  }, [snapshot?.profiles[0]?.globalBlacklist.join("\n"), commonDirty]);
  const linked = snapshot?.profiles.filter((p) => p.sheetId) || [],
    targets = (snapshot?.profiles || []).filter(
      (p) => selected.includes(p.id) && p.sheetId,
    ),
    profile = snapshot?.profiles.find((p) => p.id === current),
    disabled = busy || !!batch?.running;
  const read = async (ids: string[]) => {
    const result = await window.desktop.careerRefreshSheets(ids);
    setResults(result);
    await refresh();
    return result.some((r) => r.error)
      ? "Some Google Sheets could not be read. See the per-profile results."
      : "Selected Google Sheets refreshed.";
  };
  useEffect(() => {
    if (
      snapshot?.config.serviceAccountEmail &&
      linked.length &&
      !autoRead.current
    ) {
      autoRead.current = true;
      void perform("", () => read(linked.map((p) => p.id)));
    }
  }, [snapshot?.config.serviceAccountEmail, linked.length]);
  if (!snapshot)
    return <section className="card">Loading Google Sheet profiles...</section>;
  return (
    <div className="native-career">
      <header className="native-workspace-heading">
        <div>
          <span className="eyebrow">GOOGLE SHEETS WORKSPACE</span>
          <h2>One workflow. Every profile.</h2>
          <p>
            Your four-tab Google Sheets are the source of truth. Resume and
            cover-letter files go to Google Drive.
          </p>
        </div>
        <button
          className="primary"
          disabled={disabled}
          onClick={() => {
            if (leaveSheetEditor()) setEditing(null);
          }}
        >
          <Plus size={16} />
          Link profile
        </button>
      </header>
      <GoogleAccount
        config={snapshot.config}
        busy={disabled}
        perform={perform}
        refresh={refresh}
      />
      <section className="card native-profile-list">
        <div className="native-section-heading">
          <div>
            <h2>Profiles</h2>
            <p>
              Select every sheet that should receive links or batch actions.
            </p>
          </div>
          <div className="button-row">
            <button
              disabled={disabled || !linked.length}
              onClick={() => setSelected(linked.map((p) => p.id))}
            >
              Select all profiles
            </button>
            <button
              disabled={disabled || !selected.length}
              onClick={() => void perform("", () => read(selected))}
            >
              <RefreshCw size={15} />
              Read selected Google Sheets
            </button>
          </div>
        </div>
        {!snapshot.profiles.length && (
          <div className="native-empty">
            <h3>Link your first Google Sheet</h3>
            <p>
              Import the service-account key, then provide this profile's sheet
              and Drive folder.
            </p>
            <button
              disabled={disabled}
              onClick={() => {
                if (leaveSheetEditor()) setEditing(null);
              }}
            >
              Link first profile
            </button>
          </div>
        )}
        {snapshot.profiles.map((p) => (
          <div
            className={
              "native-profile-row " + (p.id === current ? "current" : "")
            }
            key={p.id}
          >
            <label className="native-check">
              <input
                aria-label={"Select profile " + (p.preferredName || p.name)}
                type="checkbox"
                disabled={disabled || !p.sheetId}
                checked={selected.includes(p.id)}
                onChange={(e) =>
                  setSelected((previous) =>
                    e.target.checked
                      ? [...previous, p.id]
                      : previous.filter((id) => id !== p.id),
                  )
                }
              />
              <b>{p.preferredName || p.name}</b>
            </label>
            <span className="native-profile-source">
              {p.sheetId
                ? "Google Sheet linked"
                : "Link a Google Sheet to continue"}
              {p.syncError && (
                <small className="warning-text">{p.syncError}</small>
              )}
            </span>
            <button
              disabled={disabled}
              onClick={() => {
                if (!leaveSheetEditor()) return;
                currentRef.current = p.id;
                setCurrent(p.id);
                void refresh();
              }}
            >
              View profile
            </button>
            <button
              disabled={disabled}
              onClick={() => {
                if (leaveSheetEditor()) setEditing(p);
              }}
            >
              Edit links
            </button>
            {p.sheetId && snapshot.config.googleClientId && (
              <button
                disabled={disabled}
                onClick={() =>
                  void perform("Google user connected.", async () => {
                    await window.desktop.careerSheet(p.id, "connect");
                    await refresh();
                  })
                }
              >
                Connect Google user
              </button>
            )}
            {p.sheetId && (
              <button
                onClick={() =>
                  void perform("", () =>
                    window.desktop.careerOpenUrl(
                      "https://docs.google.com/spreadsheets/d/" +
                        p.sheetId +
                        "/edit",
                    ),
                  )
                }
              >
                <ExternalLink size={14} />
                Open Sheet
              </button>
            )}
          </div>
        ))}
      </section>
      {!!results.length && (
        <section
          className="card native-operation-results"
          aria-label="Google Sheets results"
        >
          {results.map((result) => (
            <p
              key={result.profileId}
              className={result.error ? "warning-text" : ""}
            >
              <b>
                {snapshot.profiles.find((p) => p.id === result.profileId)
                  ?.preferredName ||
                  snapshot.profiles.find((p) => p.id === result.profileId)
                    ?.name}
                :
              </b>{" "}
              {result.message}
            </p>
          ))}
        </section>
      )}
      <nav
        className="native-profile-tabs"
        aria-label="Google Sheet profile sections"
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => {
              if (leaveSheetEditor()) setTab(id);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "jobs" && (
        <SheetJobs
          profiles={targets}
          applications={(batch?.applications || []).filter((a) =>
            selected.includes(a.profileId),
          )}
          tasks={batch?.tasks || []}
          busy={disabled}
          perform={perform}
          refresh={refresh}
        />
      )}
      <div className="native-profile-context">
        {tab !== "jobs" && (
          <label>
            Editing profile
            <select
              aria-label="Current Google Sheet profile"
              value={current}
              disabled={disabled}
              onChange={(e) => {
                if (!leaveSheetEditor()) return;
                currentRef.current = e.target.value;
                setCurrent(e.target.value);
                void refresh();
              }}
            >
              {snapshot.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.preferredName || p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {tab !== "jobs" && profile?.driveFolderId && (
          <button
            onClick={() =>
              void perform("", () =>
                window.desktop.careerOpenUrl(
                  "https://drive.google.com/drive/folders/" +
                    profile.driveFolderId,
                ),
              )
            }
          >
            Open output folder
          </button>
        )}
      </div>
      {tab === "overview" && profile && (
        <section className="card">
          <div className="native-section-heading">
            <div>
              <h2>{profile.preferredName || profile.name} / Overview</h2>
              <p>
                Values from the first tab. Bidder-fee formulas remain in your
                Google Sheet.
              </p>
            </div>
            <button
              disabled={disabled}
              onClick={() => void perform("", () => read([profile.id]))}
            >
              Refresh Overview
            </button>
          </div>
          {snapshot.sheet ? (
            <div className="native-table-scroll">
              <table className="native-overview">
                <tbody>
                  {snapshot.sheet.overview.map((row, index) => (
                    <tr key={index}>
                      {row.map((cell, column) => (
                        <td key={column}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>Read this Google Sheet to load its Overview.</p>
          )}
        </section>
      )}
      {tab === "blacklists" && (
        <>
          <section className="card">
            <div className="native-section-heading">
              <div>
                <h2>Common blacklist</h2>
                <p>
                  Column A, updated together in every selected profile sheet.
                  Columns B, C and E remain profile-specific.
                </p>
              </div>
              <button
                className="primary"
                disabled={disabled || !targets.length}
                onClick={() =>
                  void perform("", async () => {
                    const result =
                      await window.desktop.careerWriteCommonBlacklist(
                        targets.map((p) => p.id),
                        common
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      );
                    setResults(result);
                    setCommonDirty(false);
                    await refresh();
                    return "Common blacklist update finished. See per-profile results.";
                  })
                }
              >
                Write common blacklist to {targets.length} Sheets
              </button>
            </div>
            <textarea
              aria-label="Common blacklist companies"
              rows={9}
              value={common}
              onChange={(e) => {
                setCommon(e.target.value);
                setCommonDirty(true);
              }}
            />
          </section>
          {profile?.sheetId && (
            <SheetBlacklists
              key={profile.id}
              profile={profile}
              busy={disabled}
              perform={perform}
              refresh={refresh}
            />
          )}
        </>
      )}
      {tab === "info" && profile?.sheetId && (
        <SheetInfo
          key={profile.id}
          profile={profile}
          busy={disabled}
          perform={perform}
          refresh={refresh}
        />
      )}{" "}
      {tab === "ai" && profile?.sheetId && (
        <SheetAI
          key={profile.id}
          profile={profile}
          templates={snapshot.templates}
          busy={disabled}
          perform={perform}
          refresh={refresh}
        />
      )}{" "}
      {profile && tab !== "jobs" && !profile.sheetId && (
        <section className="card">
          <p>This saved profile needs a Google Sheet connection.</p>
          <button onClick={() => setEditing(profile)}>Link Google Sheet</button>
        </section>
      )}
      {!!batch?.tasks.length && (
        <section className="card native-batch-activity">
          <div className="native-section-heading">
            <div>
              <h2>Batch activity</h2>
              <p>
                Each profile writes to its own Google Sheet and Drive folder. A
                failed job does not stop other profiles.
              </p>
            </div>
            {batch.running && (
              <button
                onClick={() =>
                  void perform("Stopping after current requests finish.", () =>
                    window.desktop.careerBatchCancel(),
                  )
                }
              >
                <Square size={14} />
                Stop pending jobs
              </button>
            )}
          </div>
          {batch.tasks
            .slice(-80)
            .reverse()
            .map((task) => (
              <div className="native-task" key={task.id}>
                <b>
                  {snapshot.profiles.find((p) => p.id === task.profileId)
                    ?.preferredName ||
                    snapshot.profiles.find((p) => p.id === task.profileId)
                      ?.name}
                </b>
                <span>
                  {task.action} / {task.state}
                </span>
                {task.error && (
                  <small className="warning-text">{task.error}</small>
                )}
              </div>
            ))}
        </section>
      )}
      {profile && tab !== "jobs" && (
        <button
          className="native-unlink"
          disabled={disabled}
          onClick={() =>
            void perform("", async () => {
              if (await window.desktop.careerDeleteProfile(profile.id)) {
                setSelected((previous) =>
                  previous.filter((id) => id !== profile.id),
                );
                currentRef.current = "";
                await refresh();
                return "Profile unlinked. Google Sheet and Drive files were preserved.";
              }
            })
          }
        >
          Unlink this profile
        </button>
      )}
      {editing !== undefined && (
        <SheetSetup
          profile={editing || undefined}
          busy={disabled}
          onClose={() => setEditing(undefined)}
          onSave={(p) =>
            void perform("Google Sheet linked and loaded.", async () => {
              await window.desktop.careerSaveProfile(p);
              setEditing(undefined);
              setSelected((previous) => [...new Set([...previous, p.id])]);
              currentRef.current = p.id;
              setCurrent(p.id);
              await refresh();
            })
          }
        />
      )}
    </div>
  );
}
