import { useEffect, useRef, useState } from "react";
import { ArrowRight, BarChart3, CheckCircle2, GitBranch, Plus, Table2 } from "lucide-react";
import type { CareerProfile } from "../../../../shared/career";
import { callOutcomes, profileCallColor, type CareerCall } from "../../../../shared/careerCalls";
import { canScheduleNextRound, interviewStats, interviewType } from "../../../../shared/careerInterviewFlow";
import { callTimeLabel } from "../../../../shared/careerCallTime";
import { CallDialog } from "./CallDialogs";

const statusClass = (value: string) => value.toLowerCase().replaceAll(" ", "-");
const name = (profile: CareerProfile) => profile.label || profile.preferredName || profile.name;

export function InterviewFlow({ calls, selectedId, profileName, zone, hasNext, onOpen, onNext, onClose }: {
  calls: CareerCall[]; selectedId: string; profileName: string; zone: string; hasNext: Set<string>;
  onOpen: (call: CareerCall) => void; onNext: (call: CareerCall) => void; onClose: () => void;
}) {
  const first = calls[0], stats = interviewStats(calls);
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => { selected.current?.scrollIntoView({ block: "nearest", inline: "center" }); }, [selectedId]);
  return <CallDialog title="Interview flow" subtitle={`${first.company} · ${first.title || "Interview"} · ${profileName}`} onClose={onClose} wide>
    <div className="call-dialog-body interview-flow">
      <div className="interview-flow-summary"><GitBranch size={18}/><strong>{calls.length} {calls.length === 1 ? "round" : "rounds"}</strong><span>{stats.passed} passed · {stats.feedback} awaiting feedback · {stats.upcoming} upcoming</span></div>
      <p className="call-help">Follow each round from first contact to the latest result. Select a round to see its details.</p>
      <ol className="interview-flow-track" aria-label="Interview rounds">
        {calls.map((call, index) => {
          const parent = calls.findIndex(round => round.id === call.previousCallId);
          return <li key={call.id}>
            {index > 0 && <ArrowRight className="interview-flow-arrow" size={18} aria-hidden="true"/>}
            <button type="button" ref={selectedId === call.id ? selected : undefined} className={`interview-flow-node ${selectedId === call.id ? "is-selected" : ""}`} onClick={() => onOpen(call)}>
              <span className="interview-flow-number">Round {index + 1}{call.outcome === "Passed" && <CheckCircle2 size={14}/>}</span>
              <strong>{call.stage}</strong>
              <time dateTime={call.startsAt}>{new Date(call.startsAt).toLocaleDateString([], { timeZone: zone, month: "short", day: "numeric", year: "numeric" })}<br/>{callTimeLabel(call.startsAt, zone, true)}</time>
              <span className={`call-outcome ${statusClass(call.outcome)}`}>{call.outcome}</span>
              <small>{parent >= 0 ? `Linked from round ${parent + 1}` : index > 0 ? "Same job · ordered by time" : "First recorded round"}</small>
            </button>
          </li>;
        })}
      </ol>
      <div className="interview-flow-next">{calls.filter(call => !hasNext.has(call.id) && canScheduleNextRound(call)).map(call => <button type="button" className="primary" key={call.id} onClick={() => onNext(call)}><Plus size={14}/>Schedule next round</button>)}</div>
    </div>
  </CallDialog>;
}

export function InterviewAnalytics({ calls, profiles, colors, now, onProfile, onType }: {
  calls: CareerCall[]; profiles: CareerProfile[]; colors: Record<string, string>; now: number;
  onProfile: (id: string) => void; onType: (type: string) => void;
}) {
  const total = interviewStats(calls, now);
  const [view, setView] = useState<"charts" | "tables">("charts");
  const table = (kind: "profile" | "type") => {
    const groups = new Map<string, CareerCall[]>();
    calls.forEach(call => { const key = kind === "profile" ? call.profileId : interviewType(call.stage), group = groups.get(key) || []; group.push(call); groups.set(key, group); });
    const rows = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    const max = Math.max(1, ...rows.map(([, records]) => records.length));
    return <section className="interview-breakdown"><h3>{kind === "profile" ? "By profile" : "By interview type"}</h3>{view === "charts" ? <div className="interview-comparison-chart" aria-label={kind === "profile" ? "Interview outcomes by profile" : "Interview outcomes by type"}>
      {rows.map(([key, records]) => {
        const stats = interviewStats(records, now), profile = profiles.find(profile => profile.id === key);
        const label = kind === "profile" ? profile ? name(profile) : records[0].profileName || "Removed profile" : key;
        const counts = callOutcomes.map(outcome => ({ outcome, count: records.filter(call => call.outcome === outcome).length }));
        const description = `${label}: ${records.length} calls. ${counts.filter(item => item.count).map(item => `${item.outcome}: ${item.count}`).join(", ")}. ${stats.passRate === null ? "No decided results" : `Pass rate: ${stats.passRate}%`}. Select to filter.`;
        return <button type="button" key={key} className="interview-chart-row" aria-label={description} title={description} onClick={() => kind === "profile" ? onProfile(key) : onType(key)}>
          <span className="interview-chart-label"><strong>{label}</strong><small>{stats.passRate === null ? "No decided results" : `${stats.passRate}% pass rate`}</small></span>
          <span className="interview-chart-track"><span className="interview-outcome-bar" style={{ width: `${records.length / max * 100}%` }}>{counts.filter(item => item.count).map(({ outcome, count }) => <span key={outcome} className={statusClass(outcome)} style={{ flex: count }} title={`${label} · ${outcome}: ${count}`}/>)}</span></span>
          <b className="interview-chart-total">{records.length}</b>
        </button>;
      })}
      <div className="interview-chart-axis"><span>0</span><span>{max} {max === 1 ? "call" : "calls"}</span></div>
    </div> : <div className="interview-table-scroll"><table>
      <thead><tr><th>{kind === "profile" ? "Profile" : "Interview type"}</th><th>Calls</th><th>Passed</th><th>Failed</th><th>Feedback</th><th>Upcoming</th><th>Pass rate</th></tr></thead>
      <tbody>{rows.map(([key, records]) => {
        const stats = interviewStats(records, now), profile = profiles.find(profile => profile.id === key);
        const label = kind === "profile" ? profile ? name(profile) : records[0].profileName || "Removed profile" : key;
        return <tr key={key}><th><button type="button" onClick={() => kind === "profile" ? onProfile(key) : onType(key)}>{kind === "profile" && <i style={{ background: profileCallColor(key, colors) }}/>}<span>{label}</span></button></th><td>{stats.total}</td><td>{stats.passed}</td><td>{stats.failed}</td><td>{stats.feedback}</td><td>{stats.upcoming}</td><td>{stats.passRate === null ? "—" : `${stats.passRate}%`}</td></tr>;
      })}</tbody>
    </table></div>}</section>;
  };
  return <div className="interview-analytics">
    <div className="interview-analytics-heading"><div><h3>Interview insights</h3><p>Compare outcomes across profiles and interview types.</p></div><div className="call-segmented" aria-label="Analytics display"><button type="button" aria-pressed={view === "charts"} onClick={() => setView("charts")}><BarChart3 size={14}/>Charts</button><button type="button" aria-pressed={view === "tables"} onClick={() => setView("tables")}><Table2 size={14}/>Tables</button></div></div>
    <div className="interview-metrics"><div><span>Interviews</span><strong>{total.total}</strong></div><div><span>Upcoming</span><strong>{total.upcoming}</strong></div><div><span>Awaiting feedback</span><strong>{total.feedback}</strong></div><div><span>Pass rate</span><strong>{total.passRate === null ? "—" : `${total.passRate}%`}</strong></div></div>
    {!calls.length ? <div className="call-empty"><h3>No interviews match this view</h3><p>Add interviews or adjust your filters to see insights.</p></div> : <>
      <section className="interview-outcome-summary"><h3>Outcome mix</h3><div className="interview-outcome-bar" role="img" aria-label={callOutcomes.map(outcome => `${outcome}: ${calls.filter(call => call.outcome === outcome).length}`).join(", ")}>{callOutcomes.map(outcome => {
        const count = calls.filter(call => call.outcome === outcome).length;
        return count ? <span key={outcome} className={statusClass(outcome)} style={{ flex: count }} title={`${outcome}: ${count}`}/> : null;
      })}</div><div className="interview-outcome-legend">{callOutcomes.map(outcome => <span key={outcome}><i className={`call-status-dot ${statusClass(outcome)}`}/>{outcome}<b>{calls.filter(call => call.outcome === outcome).length}</b></span>)}</div></section>
      {table("profile")}{table("type")}
    </>}
    <p className="call-help">Pass rate = passed ÷ (passed + failed). Pending, cancelled and no-show calls are excluded. Filters above apply to all insights. Select a profile or type to explore it.</p>
  </div>;
}
