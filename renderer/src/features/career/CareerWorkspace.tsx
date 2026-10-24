import { BatchWorkspace } from "./BatchWorkspace";
import { ProfileAI } from "./ProfileAI";
import {
  paymentPeriod,
  displayDate,
  countColor,
} from "../../../../shared/careerWorkbook";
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
  { id: "batch", label: "Batch automation", icon: LayoutDashboard },
  { id: "ai", label: "Models & prompts", icon: FileText },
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
    [tab, setTab] = useState("batch"),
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
    let active = true,
      wasRunning = false;
    const timer = setInterval(() => {
      void window.desktop
        .careerBatchSnapshot()
        .then((batch) => {
          if (!active) return;
          if (
            (batch.running || wasRunning) &&
            !dirty.current &&
            !operation.current
          )
            void refresh();
          if (wasRunning && !batch.running) {
            const failed = batch.tasks.filter(
              (t) => t.state === "Error",
            ).length;
            state.setNotice(
              failed
                ? "Career batch finished with " +
                    failed +
                    " failed tasks. See Batch activity for details."
                : "Career batch completed.",
            );
          }
          wasRunning = batch.running;
        })
        .catch(() => {});
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refresh]);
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
      void refresh().catch(() => {});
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
      <div className="career-profile-switcher">
        <label>
          Profile
          <select
            aria-label="Current profile"
            value={id}
            disabled={!!busy}
            onChange={(e) =>
              void perform("", () => changeProfile(e.target.value))
            }
          >
            <option value="" disabled>
              Select profile
            </option>
            {(data?.profiles || []).map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.preferredName || profile.name} / {profile.status}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={!!busy}
          aria-label="Create profile"
          onClick={() =>
            void perform("Profile created.", async () => {
              if (!discard()) return false;
              const profile = await window.desktop.careerSaveProfile(
                blankProfile(),
                privateSchema.parse({
                  applicationPassword: await window.desktop.careerPassword(),
                }),
              );
              selected.current = profile.id;
              setId(profile.id);
              setTab("profile");
              await refresh();
            })
          }
        >
          <Plus size={15} />
          New profile
        </button>
        {p?.linkedinHtml && (
          <button
            onClick={() =>
              void perform("", () => window.desktop.careerViewLinkedin(p.id))
            }
          >
            View LinkedIn
          </button>
        )}
      </div>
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
            {tab === "batch" && (
              <BatchWorkspace perform={perform} onUpdated={refresh} />
            )}
            {tab === "ai" && (
              <ProfileAI
                key={p.id + ":" + p.updatedAt}
                profile={p}
                perform={perform}
                refresh={refresh}
              />
            )}
            {tab === "overview" && (
              <Overview
                data={data}
                profileId={p.id}
                openJobs={() => setTab("jobs")}
                perform={perform}
                refresh={refresh}
                busy={!!busy}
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
  perform,
  refresh,
  busy,
}: {
  data: CareerSnapshot;
  profileId: string;
  openJobs: () => void;
  perform: (message: string, action: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
  busy: boolean;
}) {
  const p = data.profiles.find((p) => p.id === profileId)!,
    period = paymentPeriod(p, data.applications),
    save = (patch: Partial<typeof p>) =>
      void perform("Payment settings saved.", async () => {
        await window.desktop.careerSaveProfile({ ...p, ...patch });
        await refresh();
      });
  return (
    <section className="card career-payment">
      <div className="career-payment-controls">
        <h2>Payment overview</h2>
        <input
          aria-label="Payment period start"
          type="date"
          value={period.start}
          disabled={busy}
          onChange={(e) => save({ payPeriodStart: e.target.value })}
        />
        <select
          aria-label="Payment frequency"
          value={p.payPeriodWeeks}
          disabled={busy}
          onChange={(e) =>
            save({ payPeriodWeeks: Number(e.target.value) as 1 | 2 })
          }
        >
          <option value={1}>Weekly</option>
          <option value={2}>Biweekly</option>
        </select>
        <label className="check-row">
          <input
            type="checkbox"
            checked={p.includeWeekends}
            disabled={busy}
            onChange={(e) => save({ includeWeekends: e.target.checked })}
          />
          Weekends
        </label>
        <button onClick={openJobs}>Application logs</button>
      </div>
      <table className="career-payment-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>{p.preferredName || p.name}</th>
            <th>Adjustment</th>
          </tr>
        </thead>
        <tbody>
          {period.days.map((day) => (
            <tr key={day.date}>
              <td>{displayDate(day.date)}</td>
              <td
                style={{ background: countColor(day.applied), color: "#111" }}
              >
                {day.applied}
              </td>
              <td>
                <input
                  aria-label={"Count adjustment " + day.date}
                  type="number"
                  defaultValue={day.adjustment || ""}
                  disabled={busy}
                  onBlur={(e) => {
                    const count = Number(e.target.value) || 0;
                    if (count !== day.adjustment)
                      save({
                        paymentAdjustments: [
                          ...p.paymentAdjustments.filter(
                            (x) => x.date !== day.date,
                          ),
                          { date: day.date, count },
                        ],
                      });
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            <th>{period.count}</th>
            <td />
          </tr>
        </tfoot>
      </table>
      <div className="career-payment-fee">
        <span>Current fee to pay</span>
        <strong>${period.fee.toFixed(2)}</strong>
        <label>
          Fee per applied job{" "}
          <input
            aria-label="Fee per applied job"
            type="number"
            min="0"
            step="0.01"
            defaultValue={p.bidRate}
            key={p.bidRate}
            onBlur={(e) => {
              if (Number(e.target.value) !== p.bidRate)
                save({ bidRate: Number(e.target.value) });
            }}
          />
        </label>
      </div>
      <small>
        Only Apply Status = Applied counts. Adjustments are added to the total.
        Color scale: 0 / 25 / 50.
      </small>
    </section>
  );
}
