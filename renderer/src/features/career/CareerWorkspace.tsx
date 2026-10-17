import { useCallback, useEffect, useRef, useState } from "react";
import {
  UsersRound,
  Plus,
  Search,
  BriefcaseBusiness,
  FileText,
  Link,
  UserRound,
  LayoutDashboard,
  LoaderCircle,
} from "lucide-react";
import {
  blankProfile,
  privateSchema,
  profileStates,
  type CareerSnapshot,
} from "../../../../shared/career";
import type { DesktopState } from "../../hooks/useDesktop";
import { ProfileEditor } from "./ProfileEditor";
import { Connections } from "./Connections";
import { Applications } from "./Applications";
import { Templates } from "./Templates";
import "../../styles/career.css";

const tabs = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "profile", label: "Profile", icon: UserRound },
  { id: "jobs", label: "Applications", icon: BriefcaseBusiness },
  { id: "templates", label: "Templates", icon: FileText },
  { id: "connections", label: "Connections", icon: Link },
];
export function CareerWorkspace({ state }: { state: DesktopState }) {
  const [data, setData] = useState<CareerSnapshot>(),
    [id, setId] = useState(""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState(""),
    [tab, setTab] = useState("overview"),
    [busy, setBusy] = useState(""),
    [revision, setRevision] = useState(0);
  const selected = useRef(""),
    dirty = useRef(false),
    operation = useRef(false),
    alive = useRef(true);
  const refresh = useCallback(async () => {
    const requested = selected.current,
      result = await window.desktop.careerSnapshot(requested || undefined);
    if (!alive.current || selected.current !== requested) return;
    const next =
      result.profiles.find((p) => p.id === requested)?.id ||
      result.profiles[0]?.id ||
      "";
    if (next !== requested) {
      selected.current = next;
      setId(next);
      setData(await window.desktop.careerSnapshot(next || undefined));
    } else setData(result);
  }, []);
  useEffect(() => {
    alive.current = true;
    void refresh().catch((e) => state.setError((e as Error).message));
    return () => {
      alive.current = false;
    };
  }, [refresh]);
  const perform = async (message: string, action: () => Promise<unknown>) => {
    if (operation.current) return;
    operation.current = true;
    setBusy("Working…");
    try {
      state.setError("");
      const result = await action();
      if (typeof result === "string" && result) state.setNotice(result);
      else if (result !== null && result !== false && message)
        state.setNotice(message);
    } catch (error) {
      state.setError(
        (error as Error).message.replace(
          /^Error invoking remote method '[^']+': Error: /,
          "",
        ),
      );
    } finally {
      operation.current = false;
      setBusy("");
    }
  };
  const discard = () => {
    if (
      dirty.current &&
      !window.confirm("Discard unsaved profile/application edits?")
    )
      return false;
    dirty.current = false;
    return true;
  };
  const changeProfile = async (next: string) => {
    if (!discard()) return;
    selected.current = next;
    setId(next);
    setRevision((r) => r + 1);
    await refresh();
  };
  const p = data?.profiles.find((p) => p.id === id),
    profiles = (data?.profiles || []).filter(
      (p) =>
        (!status || p.status === status) &&
        [p.name, p.preferredName, p.email]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
  return (
    <div className="career-workspace">
      <aside className="card career-profiles">
        <div className="card-heading">
          <div>
            <h2>
              <UsersRound size={17} /> Profiles
            </h2>
            <small>Independent workspaces</small>
          </div>
          <button
            aria-label="Create profile"
            title="Create profile"
            disabled={!!busy}
            onClick={() =>
              void perform("Profile created.", async () => {
                if (!discard()) return false;
                const value = await window.desktop.careerSaveProfile(
                  blankProfile(),
                  privateSchema.parse({
                    applicationPassword: await window.desktop.careerPassword(),
                  }),
                );
                selected.current = value.id;
                setId(value.id);
                setTab("profile");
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
            aria-label="Search profiles"
            value={query}
            placeholder="Find a profile…"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter profile status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All profile statuses</option>
          {profileStates.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <div className="career-profile-scroll">
          {profiles.map((profile) => (
            <button
              disabled={!!busy}
              className={
                "career-profile-row" + (id === profile.id ? " selected" : "")
              }
              key={profile.id}
              onClick={() => void perform("", () => changeProfile(profile.id))}
            >
              <span className="career-avatar">
                {(profile.preferredName || profile.name)
                  .split(/\s+/)
                  .map((s) => s[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase()}
              </span>
              <span>
                <b>{profile.preferredName || profile.name}</b>
                <small>
                  {profile.name !== profile.preferredName &&
                  profile.preferredName
                    ? profile.name
                    : profile.email || "Add profile details"}
                </small>
                <i className={"career-status " + profile.status.toLowerCase()}>
                  {profile.status}
                </i>
              </span>
            </button>
          ))}
        </div>
        <small>{data?.profiles.length || 0} profiles · locally stored</small>
      </aside>
      <div className="career-main">
        {busy && (
          <div className="career-progress" role="status">
            <LoaderCircle className="spin" size={16} />
            {busy} Please wait.
          </div>
        )}
        {!data ? (
          <section className="card career-empty">Loading profiles…</section>
        ) : !p ? (
          <>
            <section className="card career-welcome">
              <UsersRound size={40} />
              <h2>A home for every career profile.</h2>
              <p>
                Create a profile to keep its career facts, applications,
                document templates and Google workbook together.
              </p>
              <button
                className="primary"
                disabled={!!busy}
                onClick={() =>
                  void perform("Profile created.", async () => {
                    const profile = await window.desktop.careerSaveProfile(
                      blankProfile(),
                      privateSchema.parse({
                        applicationPassword:
                          await window.desktop.careerPassword(),
                      }),
                    );
                    selected.current = profile.id;
                    setId(profile.id);
                    setTab("profile");
                    await refresh();
                  })
                }
              >
                <Plus size={16} />
                Create your first profile
              </button>
            </section>
            <Connections
              config={data.config}
              connected={false}
              busy={!!busy}
              perform={perform}
              refresh={refresh}
            />
          </>
        ) : (
          <>
            <div className="career-profile-heading">
              <div>
                <div className="eyebrow">PROFILE WORKSPACE</div>
                <h2>{p.preferredName || p.name}</h2>
                <p>
                  {[p.currentCompany, p.city, p.state]
                    .filter(Boolean)
                    .join(" · ") || "Your next chapter, organized."}
                </p>
              </div>
              <span className="badge">{p.status}</span>
            </div>
            <nav className="career-tabs" aria-label="Profile sections">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  disabled={!!busy}
                  className={tab === t.id ? "active" : ""}
                  onClick={() => {
                    if (discard()) {
                      setRevision((r) => r + 1);
                      setTab(t.id);
                    }
                  }}
                >
                  <t.icon size={15} />
                  {t.label}
                </button>
              ))}
            </nav>
            {tab === "overview" && (
              <Overview
                data={data}
                profileId={p.id}
                openJobs={() => setTab("jobs")}
              />
            )}
            {tab === "profile" && (
              <section className="card">
                <ProfileEditor
                  key={p.id + ":" + p.updatedAt + ":" + revision}
                  profile={p}
                  busy={!!busy}
                  perform={perform}
                  onSaved={refresh}
                  onDirty={(value) => {
                    dirty.current = value;
                  }}
                />
              </section>
            )}
            {tab === "jobs" && (
              <Applications
                key={p.id + ":" + revision}
                profile={p}
                applications={data.applications}
                documents={data.documents}
                templates={data.templates}
                googleConnected={data.googleConnected}
                busy={!!busy}
                perform={perform}
                refresh={refresh}
                onDirty={(value) => {
                  dirty.current = value;
                }}
              />
            )}
            {tab === "templates" && (
              <Templates
                profileId={p.id}
                templates={data.templates}
                busy={!!busy}
                perform={perform}
                refresh={refresh}
              />
            )}
            {tab === "connections" && (
              <Connections
                key={p.id + ":" + p.updatedAt}
                config={data.config}
                profile={p}
                connected={data.googleConnected}
                busy={!!busy}
                perform={perform}
                refresh={refresh}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
function Overview({
  data,
  profileId,
  openJobs,
}: {
  data: CareerSnapshot;
  profileId: string;
  openJobs: () => void;
}) {
  const p = data.profiles.find((p) => p.id === profileId)!,
    apps = data.applications,
    dates = [...new Set(apps.map((a) => a.date))].sort().reverse(),
    applied = apps.filter((a) =>
      ["Applied", "Interview", "Offer"].includes(a.status),
    ).length;
  return (
    <>
      <div className="career-metrics">
        {[
          { label: "Applications", value: apps.length },
          { label: "Applied / in progress", value: applied },
          { label: "Generated versions", value: data.documents.length },
          {
            label: "Bid cost (USD)",
            value: "$" + (applied * p.bidRate).toFixed(2),
          },
        ].map((m) => (
          <div key={m.label}>
            <small>{m.label}</small>
            <strong>{m.value}</strong>
          </div>
        ))}
      </div>
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>Daily activity</h2>
            <p>Application progress and bid cost, grouped by date.</p>
          </div>
          <button onClick={openJobs}>Manage applications</button>
        </div>
        {dates.length ? (
          <div className="career-table-scroll">
            <table className="career-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Jobs</th>
                  <th>Applied</th>
                  <th>Bid cost</th>
                </tr>
              </thead>
              <tbody>
                {dates.map((date) => {
                  const jobs = apps.filter((a) => a.date === date),
                    count = jobs.filter((a) =>
                      ["Applied", "Interview", "Offer"].includes(a.status),
                    ).length;
                  return (
                    <tr key={date}>
                      <td>
                        {new Date(date + "T12:00:00").toLocaleDateString(
                          "en-US",
                          { dateStyle: "medium" },
                        )}
                      </td>
                      <td>{jobs.length}</td>
                      <td>{count}</td>
                      <td>${(count * p.bidRate).toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="career-empty">
            Your first application starts the timeline.
          </div>
        )}
      </section>
      <section className="card">
        <h2>Profile readiness</h2>
        <div className="career-readiness">
          {[
            ["Contact information", !!p.email && !!p.phone],
            ["Verified work experience", !!p.experience.trim()],
            ["Education", !!p.education.trim()],
            [
              "Poe generation",
              data.config.poeConfigured && !!data.config.model,
            ],
            [
              "Workbook sync",
              p.workbookMode === "Local file"
                ? !!p.workbookPath && p.workbookApproved
                : data.googleConnected && !!p.sheetId,
            ],
          ].map(([label, ready]) => (
            <div key={String(label)}>
              <span>{label}</span>
              <span className={ready ? "career-ready" : ""}>
                {ready ? "Ready" : "Needs setup"}
              </span>
            </div>
          ))}
        </div>
        <small>
          Preparing → Ready → Active → Paused → Retired or Archived. Set the
          state that fits your workflow.
        </small>
      </section>
    </>
  );
}
