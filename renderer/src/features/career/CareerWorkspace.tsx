import {BidProofPanel} from "./BidProofPanel";
import { UrlCleanerPanel } from "./UrlCleanerPanel";
import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { workflowMissing, activeBatchProfiles, profileReadOnly } from "../../../../shared/careerReadiness";
import { ChevronDown, GripVertical, TriangleAlert, X } from "lucide-react";
import {
  startTransition,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  CareerBatchSnapshot,
  CareerJobScope,
  CareerFormattingUpdate,
  CareerSnapshot,
  CareerProfile,
  CareerChoices,
} from "../../../../shared/career";
import { CompanyListEditor } from "./CompanyListEditor";
import { uniqueCompanies } from "../../../../shared/careerCompanies";
import { defaultResumeTypes, applyStatuses, profileStates } from "../../../../shared/career";
import type { DesktopState } from "../../hooks/useDesktop";
import { SheetSetup, type Perform } from "./SheetSetup";
import { ProfileEditor } from "./ProfileEditor";
import { ProfileNotifications } from "./ProfileNotifications";
import { BatchWorkspace } from "./BatchWorkspace";
import { profileToday } from "../../../../shared/careerWorkbook";
import { SheetJobs } from "./SheetJobs";
import { SheetBlacklists, SheetAI } from "./SheetEditors";
import { leaveSheetEditor, useUnsavedSheet } from "./useUnsavedSheet";
import "../../styles/career.css";
const sections = [
  ["links", "Links"],
  ["overview", "Overview"],
  ["bid-proof", "Bid proof"],
  ["blacklist", "Blacklist & eligibility"],
  ["profile", "Profile"],
  ["fields", "Template fields"],
  ["ai", "AI & templates"],
  ["notifications", "Notifications"],
];
export function CareerWorkspace({
  state,
  visible = true,
}: {
  state: DesktopState;
  visible?: boolean;
}) {
  const [snapshot, setSnapshot] = useState<CareerSnapshot>(),
    [batch, setBatch] = useState<CareerBatchSnapshot>(),
    [dismissedRateLimitWarning, setDismissedRateLimitWarning] = useState<number | null>(null),
    [activityExpanded, setActivityExpanded] = useState(false),
    [current, setCurrent] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [mode, setMode] = useState("batch"),
    [section, setSection] = useState("links"),
    [busyViews, setBusyViews] = useState<Record<string, string>>({}),
    [overviewRows, setOverviewRows] = useState<Record<string, string[][]>>({}),
    [editing, setEditing] = useState<CareerProfile | null | undefined>(),
    [results, setResults] = useState<string[]>([]),
    [editorEpochs, setEditorEpochs] = useState<Record<string, number>>({}),
    [linksDate, setLinksDate] = useState(() =>
      profileToday({
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    );
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const chooseProfiles = (next: string[]) => {
    setSelected(next);
    selectedRef.current = next;
    void window.desktop
      .careerSaveWorkspacePreferences({ selectedProfiles: next })
      .catch((error) =>
        state.setError(
          "Could not save batch profile selection: " + error.message,
        ),
      );
  };
  const activityId = useId();
  const [draggingProfile, setDraggingProfile] = useState("");
  const [profileDropTarget, setProfileDropTarget] = useState("");
  const [savingProfileOrder, setSavingProfileOrder] = useState(false);
  const draggedProfile = useRef("");
  const lastProfileDrop = useRef(0);
  const reorderProfileTabs = async (source: string, target: string) => {
    if (!snapshot || savingProfileOrder || source === target) return;
    const original = snapshot.profiles.map(profile => profile.id), from = original.indexOf(source), to = original.indexOf(target);
    if (from < 0 || to < 0) return;
    const next = [...original]; next.splice(from, 1); next.splice(to, 0, source);
    const showOrder = (ids: string[]) => setSnapshot(previous => {
      if (!previous) return previous;
      const ranks = new Map(ids.map((id, index) => [id, index]));
      return { ...previous, profiles: [...previous.profiles].sort((a, b) => (ranks.get(a.id) ?? ids.length) - (ranks.get(b.id) ?? ids.length)) };
    });
    setSavingProfileOrder(true); showOrder(next);
    try { await window.desktop.careerSaveWorkspacePreferences({ profileOrder: next }); }
    catch (error) { showOrder(original); state.setError("Could not save profile tab order: " + (error as Error).message); }
    finally { setSavingProfileOrder(false); }
  };
  const viewKey = mode + ":" + current + ":" + section;
  const [mountedView, setMountedView] = useState("");
  const contentReady = mountedView === viewKey;
  useEffect(() => {
    // Paint the selected tab and loading state before mounting its editor/table.
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(
        () => startTransition(() => setMountedView(viewKey)),
        0,
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [viewKey]);
  const targets = useMemo(
    () => snapshot?.profiles.filter((p) => selected.includes(p.id) && !workflowMissing(snapshot.config.readiness?.[p.id]).length) || [],
    [snapshot, selected],
  );
  const currentProfiles = useMemo(
    () => snapshot?.profiles.filter((p) => p.id === current) || [],
    [snapshot?.profiles, current],
  );
  const targetJobs = useMemo(
    () =>
      (batch?.applications || []).filter((a) => selected.includes(a.profileId)),
    [batch?.applications, selected],
  );
  const currentJobs = useMemo(
    () => (batch?.applications || []).filter((a) => a.profileId === current),
    [batch?.applications, current],
  );
  const busy = !!busyViews[viewKey],
    busyView = viewKey,
    loading = busyViews[viewKey] || "",
    editorEpoch = editorEpochs[viewKey] || 0;
  const viewRef = useRef(viewKey);
  viewRef.current = viewKey;
  const currentRef = useRef(""),
    alive = useRef(true),
    working = useRef(new Set<string>()),
    operationLabels = useRef(new Map<string, string>()),
    initialized = useRef(false);
  const updateFormatting = useCallback((updates: CareerFormattingUpdate[]) => {
    if (!alive.current || !updates.length) return;
    const byId = new Map(updates.map((update) => [update.id, update]));
    setBatch((previous) =>
      previous
        ? {
            ...previous,
            applications: previous.applications.map((app) => {
              const update = byId.get(app.id);
              return update && update.updatedAt >= app.updatedAt
                ? { ...app, ...update }
                : app;
            }),
          }
        : previous,
    );
  }, []);
  const jobScope = useRef<CareerJobScope | undefined>(undefined);
  const jobReadSequence = useRef(0);
  const loadJobScope = useCallback(async (scope: CareerJobScope, read = true) => {
    jobScope.current = scope;
    const sequence = ++jobReadSequence.current;
    if (!read) return;
    const queue = await window.desktop.careerBatchSnapshot(true, scope);
    if (alive.current && sequence === jobReadSequence.current)
      setBatch(queue);
  }, []);
  const refresh = useCallback(async (includeJobs?: boolean) => {
    const withJobs =
      includeJobs ??
      (viewRef.current.startsWith("batch:") ||
        viewRef.current.endsWith(":links"));
    const requested = currentRef.current;
    const scope = jobScope.current;
    const loadJobs = withJobs && !!scope;
    const sequence = loadJobs ? ++jobReadSequence.current : jobReadSequence.current;
    const [snap, queue] = await Promise.all([
      window.desktop.careerSnapshot(requested || undefined, {
        includeApplications: false,
      }),
      window.desktop.careerBatchSnapshot(loadJobs, loadJobs ? scope : undefined),
    ]);
    if (!alive.current || requested !== currentRef.current) return;
    if (!initialized.current) {
      initialized.current = true;
      const saved = snap.config.workspace;
      const ids = new Set(snap.profiles.map((p) => p.id));
      setSelected(
        saved?.selectedProfiles === undefined
          ? activeBatchProfiles(snap.profiles, snap.config.readiness).map((p) => p.id)
          : saved.selectedProfiles.filter((id) => ids.has(id)),
      );
      setActivityExpanded(saved?.activityExpanded ?? false);
    }
    const id = snap.profiles.some((p) => p.id === requested)
      ? requested
      : snap.profiles[0]?.id || "";
    currentRef.current = id;
    setCurrent(id);
    setSnapshot(
      id !== requested
        ? await window.desktop.careerSnapshot(id || undefined, {
            includeApplications: false,
          })
        : snap,
    );
    setBatch((previous) => ({
      ...queue,
      otherDateJobs: loadJobs && sequence === jobReadSequence.current ? queue.otherDateJobs : previous?.otherDateJobs,
      applications: loadJobs && sequence === jobReadSequence.current
        ? queue.applications
        : previous?.applications || [],
    }));
  }, []);
  const perform: Perform = useCallback(
    async (message, action, operationKey = viewRef.current, loadingLabel) => {
      if (working.current.has(operationKey)) return;
      working.current.add(operationKey);
      setBusyViews((previous) => ({
        ...previous,
        [operationKey]:
          loadingLabel || operationLabels.current.get(operationKey) || "Saving changes...",
      }));
      try {
        state.setError("");
        const result = await action();
        if (typeof result === "string" && result) state.setNotice(result);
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
        working.current.delete(operationKey);
        operationLabels.current.delete(operationKey);
        if (alive.current)
          setBusyViews((previous) => {
            const next = { ...previous };
            delete next[operationKey];
            return next;
          });
      }
    },
    [refresh],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (visible) void refresh().catch((e) => state.setError(e.message));
  }, [refresh, visible]);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let polling = false,
      previousPoll = "";
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void window.desktop
        .careerBatchSnapshot(false)
        .then((queue) => {
          if (!alive.current || !active) return;
          const signature = JSON.stringify(queue);
          if (signature === previousPoll) return;
          previousPoll = signature;
          setBatch((previous) => {
            const membershipsChanged =
              previous &&
              JSON.stringify(
                Object.entries(previous.sheets || {}).map(([id, sheet]) => [
                  id,
                  sheet.applicationIds,
                ]),
              ) !==
                JSON.stringify(
                  Object.entries(queue.sheets || {}).map(([id, sheet]) => [
                    id,
                    sheet.applicationIds,
                  ]),
                );
            if ((previous?.running && !queue.running) || membershipsChanged)
              void refresh();
            const updates = new Map(
              (queue.updatedApplications || []).map((a) => [a.id, a]),
            );
            return {
              ...queue,
              otherDateJobs: previous?.otherDateJobs,
              applications: (previous?.applications || []).map(
                (a) => updates.get(a.id) || a,
              ),
            };
          });
        })
        .catch(() => {})
        .finally(() => {
          polling = false;
        });
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refresh, visible]);
  useEffect(() => {
    if (visible && snapshot && mode === "profile" && section === "overview")
      freshOverview(currentRef.current);
  }, [visible, mode, current, section]);
  const showingLinks = mode === "batch" || (mode === "profile" && section === "links");
  if (!visible && !showingLinks) return null;
  if (!snapshot) return <section className="card">Loading profiles...</section>;
  const profile = snapshot.profiles.find((p) => p.id === current),
    disabled =
      busy ||
      !!batch?.tasks.some(
        (task) =>
          task.profileId === current &&
          ["Queued", "Running"].includes(task.state),
      );
  const choices = snapshot.config.choices || {
    resumeTypes: defaultResumeTypes,
    applyStatuses: [...applyStatuses],
  };
  const readOnly = !!profile && profileReadOnly(profile);
  const activeProfiles = activeBatchProfiles(snapshot.profiles, snapshot.config.readiness);
  const activeProfileIds = new Set(activeProfiles.map(profile => profile.id));
  const activeSelectionCount = selected.filter(id => activeProfileIds.has(id)).length;
  const allActiveSelected = activeProfiles.length > 0 && activeSelectionCount === activeProfiles.length;
  const viewName = (profile?.label || profile?.name || "Workspace") + " / " + (mode === "profile" ? section : mode);
  const go = (nextMode: string, id?: string) => {
    if (!leaveSheetEditor()) return;
    setMode(nextMode);
    if (id) {
      currentRef.current = id;
      setCurrent(id);
      const p = snapshot.profiles.find((p) => p.id === id);
      if (p) setLinksDate(profileToday(p));
    }
    if (nextMode === "profile" && section === "overview") {
      // Navigation and the Overview effect use the same operation key. Load both
      // in one operation so the navigation refresh cannot suppress the tab read.
      freshOverview(id || currentRef.current, true);
      return;
    }
    const key = nextMode + ":" + (id || currentRef.current) + ":" + section;
    operationLabels.current.set(
      key,
      "Loading " + (nextMode === "profile" ? section : nextMode),
    );
    void perform(
      "",
      // A newly mounted Links view requests its own profiles and date.
      () => refresh(key === viewRef.current && (nextMode === "batch" || section === "links")),
      key,
    );
  };
  const freshOverview = (id: string, refreshProfile = false) => {
    const key = "profile:" + id + ":overview";
    if (working.current.has(key)) return;
    setOverviewRows((previous) => ({ ...previous, [id]: [] }));
    operationLabels.current.set(key, "Refreshing Overview");
    void perform(
      "",
      async () => {
        const [rows] = await Promise.all([
          window.desktop.careerReadOverview(id),
          refreshProfile ? refresh(false) : Promise.resolve(),
        ]);
        if (alive.current)
          setOverviewRows((previous) => ({ ...previous, [id]: rows }));
      },
      key,
    );
  };
  const syncTab = () => {
    if (!profile || !leaveSheetEditor()) return;
    const tab =
      section === "overview"
        ? "Overview"
        : section === "blacklist"
          ? "Blacklist"
          : section === "links"
            ? "Links"
            : "Info";
    if (tab === "Overview") {
      freshOverview(profile.id);
      return;
    }
    if (section === "fields") {
      void refresh(false);
      return;
    }
    const key = viewKey;
    operationLabels.current.set(
      key,
      "Refreshing " + (profile.label || profile.name) + " / " + tab,
    );
    void perform(
      tab + " refreshed.",
      async () => {
        if (tab === "Links") {
          if (!linksDate) throw new Error("Choose a date to refresh Links.");
          await window.desktop.careerSyncDate(profile.id, linksDate);
        } else await window.desktop.careerRefreshTab(profile.id, tab);
        await refresh();
        setEditorEpochs((previous) => ({
          ...previous,
          [key]: (previous[key] || 0) + 1,
        }));
      },
      key,
    );
  };
  return (
    <div className="native-career" hidden={!visible}>
      <header className="native-workspace-heading">
        <h2>Profiles & jobs</h2>
        <button
          disabled={disabled}
          onClick={() => {
            if (leaveSheetEditor()) setEditing(null);
          }}
        >
          Link profile
        </button>
      </header>
      <nav
        className="native-profile-tabs career-main-tabs"
        aria-label="Workspace views"
      >
        <button
          className={mode === "batch" ? "active" : ""}
          onClick={() => go("batch")}
        >
          Batch workspace
        </button>
        <button
          className={mode === "shared" ? "active" : ""}
          onClick={() => go("shared")}
        >
          Shared lists
        </button>
        {snapshot.profiles.map((p) => (
          <button
            key={p.id}
            aria-label={
              "Open profile " + (p.label || p.preferredName || p.name)
            }
            className={["career-profile-tab", mode === "profile" && current === p.id ? "active" : "", draggingProfile === p.id ? "is-dragging" : "", profileDropTarget === p.id ? (snapshot.profiles.findIndex(profile => profile.id === draggingProfile) < snapshot.profiles.findIndex(profile => profile.id === p.id) ? "drop-after" : "drop-before") : ""].filter(Boolean).join(" ")}
            draggable={!savingProfileOrder}
            title="Drag to reorder. Alt+Left or Alt+Right also moves this tab."
            aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            onDragStart={event => {
              draggedProfile.current = p.id; setDraggingProfile(p.id);
              event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("application/x-workfolio-profile", p.id);
            }}
            onDragOver={event => {
              if (!draggedProfile.current || draggedProfile.current === p.id || savingProfileOrder) return;
              event.preventDefault(); event.dataTransfer.dropEffect = "move"; setProfileDropTarget(p.id);
            }}
            onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setProfileDropTarget(current => current === p.id ? "" : current); }}
            onDrop={event => {
              event.preventDefault(); event.stopPropagation();
              const source = draggedProfile.current; lastProfileDrop.current = Date.now();
              draggedProfile.current = ""; setDraggingProfile(""); setProfileDropTarget("");
              if (source) void reorderProfileTabs(source, p.id);
            }}
            onDragEnd={() => { draggedProfile.current = ""; setDraggingProfile(""); setProfileDropTarget(""); }}
            onKeyDown={event => {
              if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
              event.preventDefault();
              const target = snapshot.profiles[snapshot.profiles.findIndex(profile => profile.id === p.id) + (event.key === "ArrowLeft" ? -1 : 1)];
              if (target) { const tab = event.currentTarget; void reorderProfileTabs(p.id, target.id).then(() => tab.focus({ preventScroll: true })); }
            }}
            onClick={() => { if (!draggedProfile.current && Date.now() - lastProfileDrop.current > 150) go("profile", p.id); }}
          >
            <GripVertical size={13} className="profile-tab-grip" aria-hidden="true"/>{p.label || p.preferredName || p.name}
          </button>
        ))}
      </nav>
      {batch?.rateLimitWarning && dismissedRateLimitWarning !== (batch.rateLimitWarningId ?? 0) && (
        <div className="alert warning-text">
          <span role="alert">{batch.rateLimitWarning}</span>
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss rate-limit notice"
            title="Dismiss rate-limit notice"
            onClick={() => setDismissedRateLimitWarning(batch.rateLimitWarningId ?? 0)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <div
        className="career-sheet-surface"
        aria-busy={busy && busyView === viewKey}
      >
        {((busy && busyView === viewKey) || !contentReady) && (
          <div
            className="career-sheet-loading"
            role="status"
            aria-live="polite"
          >
            <div className="career-loading-message">
              <span className="career-spinner" />
              <strong>
                {!contentReady
                  ? "Loading tab..."
                  : loading || "Saving changes..."}
              </strong>
              {mode === "profile" && section === "ai" ? (
                <p>Opening this profile’s generation settings.</p>
              ) : (
                <p>{batch?.tasks.find(t => t.state === "Running" && t.stage && (mode === "batch" ? selected.includes(t.profileId) : current === t.profileId))?.stage || "You can view another tab or profile."}</p>
              )}
            </div>
          </div>
        )}
        <fieldset className="career-content-lock">
          {mode === "batch" && contentReady && (
            <>
              <section className="card career-batch-profiles">
                <h3>Profiles included in batch actions</h3>
                <div className="button-row">
                  <label className="native-check">
                    <input
                      type="checkbox"
                      aria-label="Select all profiles"
                      disabled={busy || !activeProfiles.length}
                      checked={allActiveSelected}
                      title="Select Active profiles with complete workflow setup"
                      ref={input => { if (input) input.indeterminate = activeSelectionCount > 0 && !allActiveSelected; }}
                      onChange={(e) => {
                        const manuallySelected = selectedRef.current.filter(id => !activeProfileIds.has(id));
                        chooseProfiles(e.target.checked ? [...manuallySelected, ...activeProfileIds] : manuallySelected);
                      }}
                    />
                    All active profiles
                  </label>
                  {snapshot.profiles.map((p) => (
                    <label className="native-check" key={p.id} title={workflowMissing(snapshot.config.readiness?.[p.id]).join("\n")}>
                      <input
                        type="checkbox"
                        aria-label={
                          "Select profile " +
                          (p.label || p.preferredName || p.name)
                        }
                        disabled={busy || !!workflowMissing(snapshot.config.readiness?.[p.id]).length}
                        checked={selected.includes(p.id) && !workflowMissing(snapshot.config.readiness?.[p.id]).length}
                        onChange={(e) =>
                          chooseProfiles(
                            e.target.checked
                              ? [...selectedRef.current, p.id]
                              : selectedRef.current.filter((id) => id !== p.id),
                          )
                        }
                      />
                      {p.label || p.preferredName || p.name}
                      <span className="career-profile-status">{p.status}</span>
                      {!!workflowMissing(snapshot.config.readiness?.[p.id]).length && <small> (Setup incomplete)</small>}
                    </label>
                  ))}
                </div>
              </section>
              <RenderErrorBoundary key={viewKey + ":" + editorEpoch} name={viewName}>
<BatchWorkspace
                visible={visible}
                protectDuringGeneration={snapshot.config.lockSheetsDuringGeneration}
                generationProtectionByProfile={snapshot.config.generationProtectionByProfile}
                syncOnDateChange={snapshot.config.syncOnDateChange}
                readiness={snapshot.config.readiness}
                profiles={targets}
                onFormatting={updateFormatting}
                onJobScope={loadJobScope}
                otherDateJobs={batch?.otherDateJobs}
                applications={targetJobs}
                tasks={batch?.tasks || []}
                busy={busy}
                perform={perform}
                refresh={refresh}
                autoWorkflowAfterCopy={
                  snapshot.config.batchAutoWorkflowAfterCopy
                }
              />
</RenderErrorBoundary>
            </>
          )}
          {mode === "shared" && contentReady && (
            <RenderErrorBoundary key={viewKey + ":" + editorEpoch} name={viewName}>
<SharedLists
              profiles={snapshot.profiles}
              choices={choices}
              busy={disabled}
              perform={perform}
              refresh={refresh}
              onResults={setResults}
            />
</RenderErrorBoundary>
          )}
          {mode === "profile" && profile && (
            <>
              <div className="native-section-heading career-profile-header">
                <div className="career-profile-heading">
                  <h3>{profile.label || profile.preferredName || profile.name}</h3>
                    <select className="career-profile-status-select" aria-label="Profile status" title="Profile status" value={profile.status} disabled={disabled}
                      onChange={event => {
                        if (!leaveSheetEditor()) return;
                        const status = event.target.value as CareerProfile["status"];
                        void perform("Profile status updated.", async () => {
                          await window.desktop.careerSaveProfileStatus(profile.id, status);
                          await refresh();
                        });
                      }}>
                      {profileStates.map(status => <option key={status} value={status}>{status}</option>)}
                    </select>
                </div>
                <div className="button-row">
                  {section !== "notifications" && <button
                    disabled={disabled || (section === "links" && !linksDate)}
                    onClick={syncTab}
                  >
                    Refresh{" "}
                    {section === "overview"
                      ? "Overview"
                      : section === "links"
                        ? linksDate
                          ? "Links for " + linksDate
                          : "Links (choose a date)"
                        : section === "blacklist"
                          ? "Blacklist"
                          : section === "fields"
                            ? "template fields"
                            : "Info"}
                  </button>}
                  <button
                    disabled={disabled || readOnly}
                    title="Write saved common and temporary company lists to this profile's Google Sheet"
                    onClick={() => {
                      if (!leaveSheetEditor()) return;
                      operationLabels.current.set(
                        viewKey,
                        "Syncing shared lists",
                      );
                      void perform(
                        "Shared lists synced to this profile's Google Sheet.",
                        async () => {
                          await window.desktop.careerSyncSharedLists(
                            profile.id,
                          );
                          await refresh(false);
                        },
                      );
                    }}
                  >
                    Sync shared lists to this profile
                  </button>
                  <button
                    disabled={disabled || readOnly}
                    onClick={() => {
                      if (leaveSheetEditor()) setEditing(profile);
                    }}
                  >
                    Edit connection
                  </button>
                  <button
                    onClick={() =>
                      void perform("", () =>
                        window.desktop.careerOpenUrl(
                          "https://docs.google.com/spreadsheets/d/" +
                            profile.sheetId +
                            "/edit",
                        ),
                      )
                    }
                  >
                    Open Google Sheet
                  </button>
                </div>
              </div>
              {readOnly && <p className="muted" role="status">{profile.status} profile: editing and job actions are disabled. Change its status above to enable them.</p>}
              <nav
                className="native-profile-tabs"
                aria-label="Google Sheet profile sections"
              >
                {sections.map(([id, label]) => (
                  <button
                    key={id}
                    aria-label={
                      id === "fields"
                        ? "Template fields for this profile"
                        : undefined
                    }
                    className={section === id ? "active" : ""}
                    onClick={() => {
                      if (leaveSheetEditor()) {
                        setSection(id);
                        if (id === "links") {
                          const key = "profile:" + profile.id + ":links";
                          operationLabels.current.set(key, "Loading Links");
                          void perform("", () => refresh(true), key);
                        }
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              {profile.syncError && <p role="alert">{profile.syncError}</p>}
              {!!snapshot.config.dataWarnings?.[profile.id]?.length && (
                <section className="career-readiness-alert" role="alert">
                  <TriangleAlert size={17} aria-hidden="true" />
                  <div>
                    <strong>Some profile data needs attention</strong>
                    <ul>{snapshot.config.dataWarnings[profile.id].map((message) => <li key={message}>{message}</li>)}</ul>
                    <div className="button-row">
                      <button type="button" onClick={() => { if (leaveSheetEditor()) setSection("profile"); }}>Review profile</button>
                      <button type="button" disabled={busy || !profile.sheetId} onClick={() => {
                        if (!leaveSheetEditor()) return;
                        operationLabels.current.set(viewKey, "Refreshing Info");
                        void perform("Info refreshed.", async () => {
                          await window.desktop.careerRefreshTab(profile.id, "Info");
                          await refresh(false);
                        });
                      }}>Refresh Info from Sheets</button>
                    </div>
                  </div>
                </section>
              )}
              {!readOnly && !!workflowMissing(snapshot.config.readiness?.[profile.id]).length && (
                <section className="career-readiness-alert" role="alert">
                  <TriangleAlert size={17} aria-hidden="true" />
                  <div>
                    <strong>Complete workflow setup</strong>
                    <ul>{workflowMissing(snapshot.config.readiness?.[profile.id]).map(message => <li key={message}>{message}</li>)}</ul>
                  </div>
                </section>
              )}
              {contentReady && section === "links" && (
                <RenderErrorBoundary key={viewKey + ":" + editorEpoch} name={viewName}>
<SheetJobs
                  visible={visible}
                  readiness={snapshot.config.readiness}
                  syncOnDateChange={snapshot.config.syncOnDateChange}
                  key={profile.id}
                  batchMode={false}
                  protectDuringGeneration={snapshot.config.lockSheetsDuringGeneration}
                  generationProtectionByProfile={snapshot.config.generationProtectionByProfile}
                  selectedDate={linksDate}
                  onDateChange={setLinksDate}
                  profiles={currentProfiles}
                  onFormatting={updateFormatting}
                  onJobScope={loadJobScope}
                  otherDateJobs={batch?.otherDateJobs}
                  applications={currentJobs}
                  tasks={batch?.tasks || []}
                  busy={busy}
                  perform={perform}
                  refresh={refresh}
                />
</RenderErrorBoundary>
              )}
              {contentReady && section === "bid-proof" && <RenderErrorBoundary key={viewKey} name={viewName}>
                <BidProofPanel key={profile.id} profile={profile} busy={busy} perform={perform} defaultModel={snapshot.config.model||state.settings.notesModel}/>
              </RenderErrorBoundary>}
              {contentReady && section === "overview" && (
                <section className="card">
                  <h3>Overview</h3>
                  {overviewRows[profile.id]?.length ? (
                    <div className="native-table-scroll">
                      <table className="native-overview">
                        <tbody>
                          {overviewRows[profile.id].map((row, i) => (
                            <tr key={i}>
                              {row.map((cell, j) => (
                                <td key={j}>{cell}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p>Refresh Overview to load this tab.</p>
                  )}
                </section>
              )}
              {contentReady && section === "blacklist" && (
                <RenderErrorBoundary key={viewKey + ":" + editorEpoch} name={viewName}>
<SheetBlacklists
                  key={profile.id + ":" + editorEpoch}
                  profile={profile}
                  resumeTypes={choices.resumeTypes}
                  busy={disabled || readOnly}
                  perform={perform}
                  refresh={refresh}
                />
</RenderErrorBoundary>
              )}
              {contentReady &&
                (section === "profile" || section === "fields") && (
                  <RenderErrorBoundary key={viewKey + ":" + editorEpoch} name={viewName}>
<ProfileEditor
                    key={profile.id + ":" + section + ":" + editorEpoch}
                    profile={profile}
                    readOnly={readOnly}
                    initialSection={
                      section === "fields" ? "Template fields" : "Contact"
                    }
                    choices={choices}
                    busy={disabled}
                    perform={perform}
                    refresh={refresh}
                  />
</RenderErrorBoundary>
                )}
              {contentReady && section === "ai" && (
                <RenderErrorBoundary key={viewKey + ":" + editorEpoch} name={viewName}>
<SheetAI
                  key={profile.id + ":" + editorEpoch}
                  profile={profile}
                  templates={snapshot.templates}
                  busy={disabled || readOnly}
                  perform={perform}
                  refresh={refresh}
                />
</RenderErrorBoundary>
              )}
              {contentReady && section === "notifications" && (
                <RenderErrorBoundary key={viewKey} name={viewName}>
                  <ProfileNotifications key={profile.id} profile={profile} />
                </RenderErrorBoundary>
              )}
              {contentReady && section === "profile" && (
                <button
                  className="native-unlink"
                  disabled={disabled || readOnly}
                  onClick={() =>
                    void perform("", async () => {
                      if (
                        await window.desktop.careerDeleteProfile(profile.id)
                      ) {
                        chooseProfiles(
                          selectedRef.current.filter((id) => id !== profile.id),
                        );
                        currentRef.current = "";
                        setCurrent("");
                        setMode("batch");
                        await refresh();
                        return "Profile unlinked. Google Sheet and Drive files were preserved.";
                      }
                    })
                  }
                >
                  Unlink profile
                </button>
              )}
            </>
          )}
          {!!results.length && (
            <details className="card">
              <summary>Operation results</summary>
              {results.map((r, i) => (
                <p key={i}>{r}</p>
              ))}
            </details>
          )}
          {batch?.stopReason && (
            <p className="warning-text" role="alert">
              {batch.stopReason}
            </p>
          )}
          {!!batch?.tasks.length && (
            <details className="card career-activity" open={activityExpanded} onToggle={event => {
              const next = event.currentTarget.open;
              if (next === activityExpanded) return;
              setActivityExpanded(next);
              void window.desktop.careerSaveWorkspacePreferences({ activityExpanded: next }).catch(error =>
                state.setError("Could not save batch activity preference: " + error.message),
              );
            }}>
              <summary className="native-section-heading career-activity-summary">
                <span className="career-activity-toggle"><ChevronDown size={18} aria-hidden="true" />Batch activity</span>
                <span className="muted" role="status">{batch.running ? "Running" : "Finished"}</span>
              </summary>
              {batch.running && <div className="button-row"><button onClick={() => void perform("", () => window.desktop.careerBatchCancel())}>Cancel running batch</button></div>}
              <div id={activityId}>
                {activityExpanded &&
                  batch.tasks
                    .filter((t) =>
                      mode === "batch"
                        ? selected.includes(t.profileId)
                        : t.profileId === current,
                    )
                    .slice(-50)
                    .reverse()
                    .map((t) => (
                      <div className="native-task" key={t.id}>
                        <b>
                          {
                            snapshot.profiles.find((p) => p.id === t.profileId)
                              ?.label
                          }
                        </b>
                        <span>
                          {(batch.applications || []).find(
                            (a) => a.id === t.applicationId,
                          )?.title || batch.otherDateJobs?.find(a => a.id === t.applicationId)?.title || batch.updatedApplications?.find(a => a.id === t.applicationId)?.title || "Job"}
                          {" / "}
                          {t.action === "tailor"
                            ? "Resume & cover letter"
                            : t.action === "salary"
                              ? "Salary"
                              : t.action}
                          {" / "}
                          {t.stage || t.state} ({t.state})
                          {t.attempt ? ` - attempt ${t.attempt}/4` : ""}
                          {t.retryCycle
                            ? ` - aggressive pass ${t.retryCycle}`
                            : ""}
                        </span>
                        {t.error && <small>{t.error}</small>}
                      </div>
                    ))}
              </div>
            </details>
          )}
        </fieldset>
      </div>
      {editing !== undefined && (
        <SheetSetup
          profile={editing || undefined}
          busy={disabled}
          onClose={() => setEditing(undefined)}
          onSave={(p) =>
            void perform("Profile linked.", async () => {
              await window.desktop.careerSaveProfile(p);
              setEditing(undefined);
              currentRef.current = p.id;
              setCurrent(p.id);
              if (!snapshot.profiles.some((profile) => profile.id === p.id))
                chooseProfiles([...new Set([...selectedRef.current, p.id])]);
              await refresh();
            })
          }
        />
      )}
    </div>
  );
}
function SharedLists({
  profiles,
  choices,
  busy,
  perform,
  refresh,
  onResults,
}: {
  profiles: CareerProfile[];
  choices: CareerChoices;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  onResults: (values: string[]) => void;
}) {
  const [common, setCommon] = useState(
      (profiles[0]?.globalBlacklist || []).join("\n"),
    ),
    [temporary, setTemporary] = useState(
      (profiles[0]?.blacklist || [])
        .filter((b) => b.scope === "temporary")
        .map((b) => b.company)
        .join("\n"),
    ),
    [catalog, setCatalog] = useState(choices),
    [commonDirty, setCommonDirty] = useState(false),
    [catalogDirty, setCatalogDirty] = useState(false);
  const [editingEnabled, setEditingEnabled] = useState(false);
  const [sharedTab, setSharedTab] = useState("companies");
  const [savingCommon, setSavingCommon] = useState(false);
  useUnsavedSheet((commonDirty && !savingCommon) || catalogDirty);
  const lines = (text: string) => [
    ...new Set(
      text
        .split("\n")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  return (
    <>
      <nav className="native-profile-tabs" aria-label="Shared settings tabs">
        {[
          ["companies", "Common company restrictions"],
          ["catalogs", "Shared choice catalogs"],
          ["urls", "URL cleaning rules"],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={sharedTab === key ? "active" : ""}
            onClick={() => {
              if (key === sharedTab || !leaveSheetEditor()) return;
              if (commonDirty && !savingCommon) {
                setCommon((profiles[0]?.globalBlacklist || []).join("\n"));
                setTemporary(
                  (profiles[0]?.blacklist || [])
                    .filter((block) => block.scope === "temporary")
                    .map((block) => block.company)
                    .join("\n"),
                );
                setCommonDirty(false);
              }
              if (catalogDirty) {
                setCatalog(choices);
                setCatalogDirty(false);
              }
              setEditingEnabled(false);
              setSharedTab(key);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {sharedTab !== "urls" && (
        <label className="native-check career-edit-toggle">
          <input
            type="checkbox"
            aria-label={
              sharedTab === "companies"
                ? "Enable shared blacklist editing"
                : "Enable shared catalog editing"
            }
            disabled={busy}
            checked={editingEnabled}
            onChange={(e) => setEditingEnabled(e.target.checked)}
          />
          Enable editing
        </label>
      )}
      <div className="career-edit-lock">
        {sharedTab === "companies" && (
          <section className="card">
            <h3>Common company restrictions</h3>
            <p>
              These shared lists are managed in the app and saved to columns A
              and B in each profile's Sheet. Sheet refreshes do not replace
              them. Column C is managed in each profile's Blacklist tab.
            </p>
            <div className="native-info-grid">
              <CompanyListEditor
                label="Common blacklist (column A)"
                name="Common blacklist companies"
                disabled={busy || !editingEnabled}
                value={common}
                onChange={(text) => {
                  setCommon(text);
                  setCommonDirty(true);
                }}
              />
              <CompanyListEditor
                label="Common temporary blacklist (column B)"
                name="Common temporary blacklist companies"
                disabled={busy || !editingEnabled}
                value={temporary}
                onChange={(text) => {
                  setTemporary(text);
                  setCommonDirty(true);
                }}
              />
            </div>
            <button
              className="primary"
              disabled={busy || !editingEnabled || !profiles.length}
              onClick={() => {
                setSavingCommon(true);
                void perform("Common blacklists updated.", async () => {
                  const results =
                    await window.desktop.careerWriteCommonBlacklist(
                      profiles.map((p) => p.id),
                      uniqueCompanies(lines(common)),
                      uniqueCompanies(lines(temporary)),
                    );
                  onResults(
                    results.map(
                      (r) =>
                        (profiles.find((p) => p.id === r.profileId)?.name ||
                          "Profile") +
                        ": " +
                        r.message,
                    ),
                  );
                  setCommonDirty(false);
                  setEditingEnabled(false);
                  await refresh();
                }).finally(() => setSavingCommon(false));
              }}
            >
              Save common blacklists to all profiles
            </button>
          </section>
        )}
        {sharedTab === "catalogs" && (
          <fieldset
            className="career-edit-lock"
            disabled={busy || !editingEnabled}
          >
            <section className="card">
              <h3>Shared choice catalogs</h3>
              <p>
                Add choices here once. Each profile selects its eligible resume
                types and available apply statuses.
              </p>
              <div className="native-info-grid">
                {(["resumeTypes", "applyStatuses"] as const).map((key) => (
                  <label key={key}>
                    {key === "resumeTypes" ? "Resume types" : "Apply statuses"}
                    <textarea
                      aria-label={
                        "Shared " +
                        (key === "resumeTypes"
                          ? "resume types"
                          : "apply statuses")
                      }
                      rows={12}
                      value={catalog[key].join("\n")}
                      onChange={(e) => {
                        setCatalog({
                          ...catalog,
                          [key]: e.target.value.split("\n"),
                        });
                        setCatalogDirty(true);
                      }}
                    />
                  </label>
                ))}
              </div>
              <button
                disabled={busy || !catalogDirty}
                onClick={() =>
                  void perform("Shared choices saved.", async () => {
                    await window.desktop.careerSaveChoices({
                      resumeTypes: lines(catalog.resumeTypes.join("\n")),
                      applyStatuses: lines(catalog.applyStatuses.join("\n")),
                    });
                    setCatalogDirty(false);
                    await refresh();
                  })
                }
              >
                Save shared choices
              </button>
            </section>
          </fieldset>
        )}
        {sharedTab === "urls" && (
          <UrlCleanerPanel busy={busy} perform={perform} />
        )}
      </div>
    </>
  );
}
