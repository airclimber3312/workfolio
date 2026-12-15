import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import { SearchInput } from "../../components/SearchInput";
import { usePageSize } from "../../hooks/usePageSize";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { BarChart3, GitBranch, BellRing, BookOpen, Settings2, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileText, Globe2, History, Plus, Search, Trash2, Undo2, UsersRound, X, CalendarX2 } from "lucide-react";
import { profileSchema, type CareerApplication, type CareerProfile } from "../../../../shared/career";
import { salaryRangeLabel } from "../../../../shared/careerSalary";
import { interviewRecordTime, isUntimedInterviewStage } from "../../../../shared/careerInterviewTypes";
import { callHasStarted } from "../../../../shared/careerCallOutcomes";
import { calendarDays, callCalendarSchema, callDateKey, callOutcomes, interviewStages, profileCallColor, type CareerCall, type CallCalendarData } from "../../../../shared/careerCalls";
import { callDayStart, callTimeLabel, callTimeToIso, callZoneLabel, shiftCallDate, zonedCallInput } from "../../../../shared/careerCallTime";
import { calendarBlockOccurrences, type CalendarBlock, type CalendarBlockOccurrence } from "../../../../shared/careerCalendarBlocks";
import { CalendarBlockDialog } from "./CalendarBlockDialog";
import { CallDialog, CallEditor, CallTimezoneDialog } from "./CallDialogs";
import { CallPrepPromptDialog } from "./CallPrepPromptDialog";
import { CallRemindersDialog, CallPromptLibraryDialog, CallOutcomeRulesDialog } from "./CallReminderSettings";
import { callWithinPeriod, canScheduleNextRound, careerProfileCalls, interviewJourneys, interviewType, previousInterviewTime } from "../../../../shared/careerInterviewFlow";
import { InterviewFlow, InterviewAnalytics } from "./InterviewInsights";
import { CallTimeGrid } from "./CallTimeGrid";
import "../../styles/callCalendar.css";

type CalendarView = "Day" | "Work week" | "Week" | "Month";
type HistoryPeriod = "All" | "Past" | "Upcoming";
const blockVisibilityKey = "workfolio.calendar.showBlocks";
const profileName = (p: CareerProfile) => p.label || p.preferredName || p.name;
const statusClass = (s: string) => s.toLowerCase().replaceAll(" ", "-");
const byInterviewTime = (a: CareerCall, b: CareerCall) =>
  (Date.parse(interviewRecordTime(a)) || 0) - (Date.parse(interviewRecordTime(b)) || 0);
const dateLabel = (day: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) =>
  new Date(day + "T12:00:00Z").toLocaleDateString([], { ...options, timeZone: "UTC" });
export const callCalendarChanged = () => window.dispatchEvent(new Event("workfolio:calls-changed"));

export function CallCalendar({ profiles: careerProfiles, job }: { profiles: CareerProfile[]; job?: CareerApplication }) {
  const [data, setData] = useState<CallCalendarData>(() => callCalendarSchema.parse({}));
  const profiles = [...careerProfiles, ...data.guestProfiles.filter(guest => !careerProfiles.some(profile => profile.id === guest.id)).map(guest => profileSchema.parse({ ...guest, createdAt: 0, updatedAt: 0 }))];
  const [ready, setReady] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [anchor, setAnchor] = useState(() => callDateKey(new Date()));
  const datePicker = useRef<HTMLInputElement>(null);
  const [calendarView, setCalendarView] = useState<CalendarView>("Week"), [history, setHistory] = useState(!!job);
  const [hidden, setHidden] = useState<string[]>([]), [profileId, setProfileId] = useState("");
  const [outcome, setOutcome] = useState(""), [query, setQuery] = useState(""), [period, setPeriod] = useState<HistoryPeriod>("All");
  const [analytics, setAnalytics] = useState(false), [flowId, setFlowId] = useState<string>();
  const [stageFilter, setStageFilter] = useState("");
  const [latestStepOnly, setLatestStepOnly] = useState(false);
  const [periodFrom, setPeriodFrom] = useState(""), [periodTo, setPeriodTo] = useState("");
  const search=useDebouncedValue(query);
  const flow = useMemo(() => interviewJourneys(data.calls), [data.calls]);
  const [historyPage, setHistoryPage] = useState(0), [historyPageSize, setHistoryPageSize] = usePageSize("interviews");
  const historyList = useRef<HTMLDivElement>(null);
  const [selectedCalls, setSelectedCalls] = useState<string[]>([]);
  const [prepCallId, setPrepCallId] = useState<string>();
  const [lastMove, setLastMove] = useState<{ id: string; before: string; after: string; company: string }>();
  const [monthDrag, setMonthDrag] = useState<string>(), [dropDay, setDropDay] = useState<string>();
  const monthDragFinished = useRef(Number.NEGATIVE_INFINITY);
  const [draft, setDraft] = useState<CareerCall & { relativeToCallId?: string }>(), [zoneDialog, setZoneDialog] = useState(false);
  const [blockDraft, setBlockDraft] = useState<CalendarBlock>();
  const [showBlocks, setShowBlocks] = useState(() => {
    try { return localStorage.getItem(blockVisibilityKey) !== "false"; } catch { return true; }
  });
  const changeBlockVisibility = (visible: boolean) => {
    setShowBlocks(visible);
    try { localStorage.setItem(blockVisibilityKey, String(visible)); } catch { /* Use the session setting. */ }
  };
  const [profileDialog, setProfileDialog] = useState(false);
  const [reminderDialog, setReminderDialog] = useState(false);
  const [settingsDialog, setSettingsDialog] = useState<"menu" | "prompts" | "rules">();
  const [now, setNow] = useState(new Date());
  const zones = data.preferences.timezones.length ? data.preferences.timezones : [Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"];
  const zone = zones[0], today = zonedCallInput(now, zone).slice(0, 10);
  const zoneLabel = (value: string) => data.preferences.timezoneLabels[value] || callZoneLabel(value);
  useEffect(() => setHistoryPage(0), [profileId, outcome, search, stageFilter, periodFrom, periodTo, period, latestStepOnly, hidden.join(",")]);
  useEffect(() => setSelectedCalls([]), [profileId, outcome, search, stageFilter, periodFrom, periodTo, period, latestStepOnly, hidden.join(","), history, analytics]);
  const reload = async () => { setData(callCalendarSchema.parse(await window.desktop.careerCallCalendar())); setReady(true); };
  useEffect(() => {
    let alive = true;
    let firstLoad = true;
    const refresh = () => void window.desktop.careerCallCalendar().then(value => {
      if (alive) {
        const parsed = callCalendarSchema.parse(value);
        setData(parsed); setReady(true);
        if (firstLoad) {
          setAnchor(zonedCallInput(new Date(), parsed.preferences.timezones[0] || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").slice(0, 10));
          firstLoad = false;
        }
      }
    }).catch(e => { if (alive) setError(e.message); });
    refresh();
    window.addEventListener("workfolio:calls-changed", refresh);
    const timer = setInterval(() => { setNow(new Date()); refresh(); }, 60000);
    return () => { alive = false; clearInterval(timer); window.removeEventListener("workfolio:calls-changed", refresh); };
  }, []);
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); await reload(); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  };
  const add = (day = today, minutes = 9 * 60, previous?: CareerCall, duration = 30) => {
    const id = previous?.profileId || job?.profileId || profileId || profiles.find(p => !hidden.includes(p.id))?.id || crypto.randomUUID();
    try {
      const wall = `${day}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      const proposedTime = callTimeToIso(wall, zone);
      const startsAt = previous ? new Date(Math.max(Date.parse(proposedTime), (Date.parse(interviewRecordTime(previous)) || Date.now()) + previous.duration * 60000)).toISOString() : proposedTime;
      const timing = previous && !canScheduleNextRound(previous) && !isUntimedInterviewStage(previous.stage) ? previousInterviewTime(data.calls, previous) : { startsAt, duration };
      setDraft({ id: crypto.randomUUID(), profileId: id, relativeToCallId: previous?.id, profileName: previous?.profileName, previousCallId: previous?.id, applicationId: previous?.applicationId || job?.id,
        company: previous?.company || job?.company || "", title: previous?.title || job?.title || "", stage: previous ? "" : "Intro",
        ...timing, timezone: zone, outcome: "Scheduled",
        contact: previous?.contact || "", meetingUrl: "", notes: "",
        jobDescription: previous?.jobDescription || job?.description || "", jobUrl: previous?.jobUrl || "", resumeText: previous?.resumeText || "",
        resumeStack: previous?.resumeStack ?? job?.stack, resumeUrl: previous?.resumeUrl || job?.resumeUrl || "", salaryExpectation: previous?.salaryExpectation || (job ? job.salaryText || salaryRangeLabel(job) : "") });
      setError("");
    } catch (e) { setError((e as Error).message); }
  };
  const existingDraft = !!draft && data.calls.some(call => call.id === draft.id);
  const closeCallEditor = (returnTo?: string) => {
    setDraft(undefined);
    setFlowId(returnTo);
  };
  const analyticsProfileCalls = useMemo(() => careerProfileCalls(data.calls, careerProfiles), [data.calls, careerProfiles]);
  const availableCalls = analytics ? analyticsProfileCalls : data.calls;
  const availableProfiles = analytics ? careerProfiles : profiles;
  const scoped=useMemo(()=>availableCalls.filter(call=>job?call.applicationId===job.id&&call.profileId===job.profileId:
    profileId?call.profileId===profileId:!hidden.includes(call.profileId)),[availableCalls,job,profileId,hidden]);
  const periodScoped=useMemo(()=>history||analytics?scoped.filter(call=>callWithinPeriod(call,periodFrom,periodTo,zone)):scoped,
    [history,analytics,scoped,periodFrom,periodTo,zone]);
  const filtered=useMemo(()=>{
    const term=search.toLowerCase();
    return periodScoped.filter(call=>(!stageFilter||interviewType(call.stage)===stageFilter)&&(!outcome||call.outcome===outcome)&&
      `${call.company} ${call.title} ${call.stage} ${call.notes} ${call.contact} ${call.resumeStack||""}`.toLowerCase().includes(term));
  },[search,periodScoped,stageFilter,outcome]);
  const calls = filtered.filter(call => !isUntimedInterviewStage(call.stage)).sort(byInterviewTime);
  const historyGroups = new Map<string, CareerCall[]>();
  if (history && !analytics) {
    const scopedIds = new Set(scoped.map(call => call.id));
    const latestIds = new Set(latestStepOnly ? flow.journeys.map(journey => journey.filter(step => scopedIds.has(step.id)).at(-1)?.id) : []);
    const matchingCalls = filtered.filter(call => (!latestStepOnly || latestIds.has(call.id)) &&
      (period === "All" || callHasStarted(call, now.getTime()) === (period === "Past")));
    matchingCalls.sort(byInterviewTime);
    if (period !== "Upcoming") matchingCalls.reverse();
    for (const call of matchingCalls) {
      const journey = flow.byCall.get(call.id) || [call];
      const key = journey[0].id;
      if (!historyGroups.has(key)) historyGroups.set(key, journey.filter(step => scopedIds.has(step.id)));
    }
  }
  const historyCalls = [...historyGroups.values()].flat();
  const historyPages = Math.max(1, Math.ceil(historyGroups.size / historyPageSize));
  const currentHistoryPage = Math.min(historyPage, historyPages - 1);
  useEffect(() => setHistoryPage(page => Math.min(page, historyPages - 1)), [historyPages]);
  const goToHistoryPage = (page: number) => {
    setHistoryPage(Math.max(0, Math.min(page, historyPages - 1)));
    historyList.current?.scrollIntoView({ block: "start" });
  };
  const historyPageButtons = [...new Set([0, currentHistoryPage - 1, currentHistoryPage, currentHistoryPage + 1, historyPages - 1])].filter(page => page >= 0 && page < historyPages).sort((a, b) => a - b);
  const selectedVisible = historyCalls.filter(call => selectedCalls.includes(call.id));
  const selectedPrepCall = selectedVisible.length === 1 && !isUntimedInterviewStage(selectedVisible[0].stage) ? selectedVisible[0] : undefined;
  const deleteSelected = async () => {
    const ids = selectedVisible.map(call => call.id);
    if (!ids.length || !window.confirm(`Delete ${ids.length} selected ${ids.length === 1 ? "call" : "calls"} from history and the calendar?`)) return;
    if (await run(async () => { await window.desktop.careerDeleteCalls(ids); })) { setSelectedCalls([]); callCalendarChanged(); }
  };
  const moveCall = async (call: CareerCall, date: string, minutes: number) => {
    if (busy || call.outcome !== "Scheduled") return;
    try {
      const wall = `${date}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      const startsAt = callTimeToIso(wall, zone, call.startsAt);
      if (Date.parse(startsAt) < Date.now()) throw new Error("Choose a future time to reschedule. Use call history to record a past call.");
      if (new Date(startsAt).getTime() === new Date(call.startsAt).getTime()) return;
      if (await run(() => window.desktop.careerSaveCall({ ...call, startsAt }))) { setLastMove({ id: call.id, before: call.startsAt, after: startsAt, company: call.company }); callCalendarChanged(); }
    } catch (e) { setError((e as Error).message); }
  };
  const undoMove = async () => {
    const current = data.calls.find(call => call.id === lastMove?.id);
    if (!current || !lastMove) return;
    if (new Date(current.startsAt).getTime() !== new Date(lastMove.after).getTime()) { setLastMove(undefined); return; }
    if (await run(() => window.desktop.careerSaveCall({ ...current, startsAt: lastMove.before }))) { setLastMove(undefined); callCalendarChanged(); }
  };
  const resizeCall = async (call: CareerCall, duration: number) => {
    if (busy || call.outcome !== "Scheduled" || duration === call.duration) return;
    if (await run(() => window.desktop.careerSaveCall({ ...call, duration }))) callCalendarChanged();
  };
  const past = periodScoped.filter(c => callHasStarted(c, now.getTime()));
  const upcoming = periodScoped.filter(c => !callHasStarted(c, now.getTime()) && c.outcome === "Scheduled");
  const passed = periodScoped.filter(c => c.outcome === "Passed").length;
  const selectedProfile = profiles.find(p => p.id === profileId);
  const week = calendarDays(new Date(anchor + "T12:00:00"), "Week").map(callDateKey);
  const mondayOffset = (new Date(anchor + "T12:00:00Z").getUTCDay() + 6) % 7;
  const days = calendarView === "Day" ? [anchor] : calendarView === "Work week" ? Array.from({ length: 5 }, (_, i) => shiftCallDate(anchor, i - mondayOffset)) : week;
  const monthDays = calendarDays(new Date(anchor + "T12:00:00"), "Month").map(callDateKey);
  if (new Date(monthDays[35] + "T12:00:00Z").getUTCMonth() !== Number(anchor.slice(5, 7)) - 1) monthDays.splice(35);
  const calendarDates = calendarView === "Month" ? monthDays : days;
  const calendarRange = calendarDates.join(",");
  const visibleBlocks = useMemo(() => {
    if (job || history || analytics || !showBlocks || !data.blocks.length) return [];
    const dates = calendarRange.split(",");
    const ids = new Set([...careerProfiles, ...data.guestProfiles].map(profile => profile.id));
    const blocks = data.blocks.filter(block => ids.has(block.profileId) && (profileId ? block.profileId === profileId : !hidden.includes(block.profileId)));
    return calendarBlockOccurrences(blocks, callDayStart(dates[0], zone), callDayStart(shiftCallDate(dates.at(-1)!, 1), zone));
  }, [job, history, analytics, showBlocks, data.blocks, data.guestProfiles, careerProfiles, profileId, hidden, calendarRange, zone]);
  const addBlock = () => {
    const profile = selectedProfile || profiles.find(p => !hidden.includes(p.id)) || profiles[0];
    if (!profile) return;
    const startsAt = callTimeToIso(anchor + "T09:00", zone);
    setBlockDraft({ id: crypto.randomUUID(), profileId: profile.id, title: "", startsAt, duration: 60, timezone: zone, repeat: "none" });
  };
  const saveBlock = async (block: CalendarBlock) => {
    await window.desktop.careerSaveCalendarBlock(block);
    await reload();
    callCalendarChanged();
  };
  const move = (direction: number) => {
    if (calendarView === "Month") {
      const d = new Date(anchor + "T12:00:00Z"); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + direction); setAnchor(d.toISOString().slice(0, 10));
    } else setAnchor(shiftCallDate(anchor, direction * (calendarView === "Day" ? 1 : 7)));
  };
  const openDay = (day: string) => { setAnchor(day); setCalendarView("Day"); setHistory(false); };
  const showProfileHistory = (id: string) => { setProfileId(id); setHistory(true); setAnalytics(false); setPeriod("Past"); setProfileDialog(false); };
  const rangeLabel = calendarView === "Month" ? dateLabel(anchor, { month: "long", year: "numeric" }) : calendarView === "Day" ? dateLabel(anchor, { weekday: "short", month: "long", day: "numeric", year: "numeric" }) : `${dateLabel(days[0], { month: "short", day: "numeric" })} – ${dateLabel(days.at(-1)!)}`;
  const recordDay = (call: CareerCall) => interviewRecordTime(call) ? zonedCallInput(interviewRecordTime(call), zone).slice(0, 10) : "";
  const recordLabel = (call: CareerCall, options: Intl.DateTimeFormatOptions) => recordDay(call) ? dateLabel(recordDay(call), options) : "Undated";
  const timeRange = (call: CareerCall) => `${callTimeLabel(call.startsAt, zone)} – ${callTimeLabel(new Date(new Date(call.startsAt).getTime() + call.duration * 60000), zone)}`;
  const profileFor = (call: CareerCall) => profiles.find(p => p.id === call.profileId);
  const deleteCalendarProfile = async (id: string) => {
    const profile = data.guestProfiles.find(profile => profile.id === id);
    if (!profile) return;
    const count = data.calls.filter(call => call.profileId === id).length;
    if (!window.confirm(`Delete "${profile.name}" and all ${count} related ${count === 1 ? "interview" : "interviews"}, including past calls and upcoming schedules? This cannot be undone.`)) return;
    if (await run(async () => { await window.desktop.careerDeleteCalendarProfile(id); })) {
      setProfileId(current => current === id ? "" : current);
      setHidden(current => current.filter(value => value !== id));
      setSelectedCalls([]);
      setDraft(current => current?.profileId === id ? undefined : current);
      callCalendarChanged();
    }
  };
  const profileControls = () => <>
    <button type="button" className={`call-all-profiles ${!profileId ? "selected" : ""}`} onClick={() => setProfileId("")}><UsersRound size={15}/>All profiles<span>{availableCalls.length}</span></button>
    <div className="call-profile-list">{availableProfiles.map(p => {
      const count = data.calls.filter(c => c.profileId === p.id).length;
      const calendarOnly = data.guestProfiles.some(profile => profile.id === p.id) && !careerProfiles.some(profile => profile.id === p.id);
      return <div className={`call-profile-row ${profileId === p.id ? "selected" : ""} ${calendarOnly ? "has-delete" : ""}`} key={p.id}>
        <input type="checkbox" aria-label={`Show ${profileName(p)} on calendar`} checked={!hidden.includes(p.id)} onChange={e => { setProfileId(""); setHidden(e.target.checked ? hidden.filter(id => id !== p.id) : [...hidden, p.id]); }}/>
        <button type="button" className="call-profile-name" title={`View ${profileName(p)}'s call history`} onClick={() => showProfileHistory(p.id)}><span>{profileName(p)}</span><small>{count} {count === 1 ? "call" : "calls"}</small></button>
        <input type="color" aria-label={`Calendar color for ${profileName(p)}`} title={`Calendar color for ${profileName(p)}`} value={profileCallColor(p.id, data.colors)} disabled={busy} onChange={e => { const color = e.target.value; void run(() => window.desktop.careerSaveCalendarColor(p.id, color)); }}/>
        {calendarOnly && <button type="button" className="call-profile-delete" aria-label={`Delete calendar profile ${profileName(p)}`} title="Delete calendar profile and all its interviews" disabled={busy} onClick={() => void deleteCalendarProfile(p.id)}><Trash2 size={14}/></button>}
      </div>;
    })}</div>
  </>;
  const monthTile = (call: CareerCall) => <button type="button" className={`call-month-event ${monthDrag === call.id ? "is-dragging" : ""}`} key={call.id} draggable={!busy && call.outcome === "Scheduled"} onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", call.id); setMonthDrag(call.id); }} onDragEnd={() => { setMonthDrag(undefined); setDropDay(undefined); monthDragFinished.current = performance.now(); }} style={{ "--call-profile-color": profileCallColor(call.profileId, data.colors) } as CSSProperties} onClick={() => { if (performance.now() - monthDragFinished.current > 250) setDraft(call); }} title={`${call.company} · ${call.stage} · ${call.outcome}\n${timeRange(call)} ${zoneLabel(zone)}${call.outcome === "Scheduled" ? "\nDrag to another date" : ""}`}>
    <time>{callTimeLabel(call.startsAt, zone)}</time><span>{call.company} · {call.stage}</span><i className={`call-status-dot ${statusClass(call.outcome)}`}/>
  </button>;
  const monthBlock = (occurrence: CalendarBlockOccurrence) => <button type="button" className="call-month-event call-calendar-block"
    key={occurrence.id} aria-label={`Blocked: ${occurrence.block.title}`} title={`Blocked: ${occurrence.block.title}\n${callTimeLabel(occurrence.start, zone)} – ${callTimeLabel(occurrence.end, zone)}`}
    style={{ "--call-profile-color": profileCallColor(occurrence.block.profileId, data.colors) } as CSSProperties} onClick={() => setBlockDraft(occurrence.block)}>
    <time>{callTimeLabel(occurrence.start, zone)}</time><span>{occurrence.block.title}</span>
  </button>;
  const callsByDay = new Map<string, CareerCall[]>();
  if (!history && !analytics && calendarView === "Month") for (const call of calls) {
    const key = zonedCallInput(call.startsAt, zone).slice(0, 10);
    const dayCalls = callsByDay.get(key) || [];
    dayCalls.push(call); callsByDay.set(key, dayCalls);
  }
  return <section className={`call-workspace ${job ? "call-job-history" : "call-full-workspace"}`}>
    <header className="call-header">
      <div className="call-heading"><span className="call-heading-icon">{job ? <History size={19}/> : <CalendarDays size={19}/>}</span><div><h2>{job ? "Call history" : "Interview management"}</h2><p>{job ? "Rounds, results and upcoming interviews for this job." : "Plan interviews and follow every profile's progress."}</p></div></div>
      <div className="call-header-actions"><button type="button" disabled={!ready} onClick={() => setReminderDialog(true)}><BellRing size={15}/>Reminders</button><button type="button" aria-label="Interview settings" disabled={!ready} onClick={() => setSettingsDialog("menu")}><Settings2 size={15}/>Settings</button>
      <button type="button" className="primary" disabled={!ready || busy || (profiles.length > 0 && !job && !profileId && profiles.every(p => hidden.includes(p.id)))} onClick={() => add()}><Plus size={16}/>{job ? "Add interview" : "New interview"}</button></div>
    </header>
    {error && !zoneDialog && <p role="alert" className="call-error">{error}</p>}
    {lastMove && data.calls.some(call => call.id === lastMove.id) && <div className="call-move-notice" role="status"><span>{lastMove.company} moved to {dateLabel(zonedCallInput(lastMove.after, zone).slice(0, 10))}, {callTimeLabel(lastMove.after, zone)} {zoneLabel(zone)}.</span><button type="button" disabled={busy} onClick={() => void undoMove()}><Undo2 size={13}/>Undo</button><button type="button" aria-label="Dismiss move confirmation" onClick={() => setLastMove(undefined)}>Dismiss</button></div>}
    {!ready && <div className="call-empty"><Clock3 size={23}/><p>{error ? "Could not load interviews." : "Loading interviews..."}</p>{error && <button type="button" onClick={() => void run(async () => {})}>Retry</button>}</div>}
    {ready && <div className="call-layout">
      {!job && <aside className="call-sidebar">
        <div className="call-sidebar-heading"><h3>Profiles</h3><button type="button" onClick={() => { setHidden([]); setProfileId(""); }} title="Show all profiles">Show all</button></div>
        {profileControls()}
        <div className="call-sidebar-section"><h3>Timezones</h3><button type="button" className="call-zone-summary" onClick={() => setZoneDialog(true)}><Globe2 size={15}/><span>{zones.map(zoneLabel).join(" · ")}<small>Manage time columns</small></span></button></div>
        <div className="call-sidebar-section call-legend"><h3>Outcomes</h3>{callOutcomes.map(s => <span key={s}><i className={`call-status-dot ${statusClass(s)}`}/>{s}</span>)}</div>
      </aside>}
      <div className="call-main">
        {!job && <div className="call-view-bar"><div className="call-segmented" aria-label="Interview workspace view"><button type="button" aria-pressed={!history && !analytics} onClick={() => { setAnalytics(false); setHistory(false); }}><CalendarDays size={15}/>Calendar</button><button type="button" aria-pressed={history && !analytics} onClick={() => { setAnalytics(false); setHistory(true); }}><History size={15}/>Call history</button><button type="button" aria-pressed={analytics} onClick={() => { if (profileId && !careerProfiles.some(profile => profile.id === profileId)) setProfileId(""); setAnalytics(true); }}><BarChart3 size={15}/>Analytics</button></div><span className="call-view-context">{selectedProfile ? profileName(selectedProfile) : "All visible profiles"}</span><button type="button" className="call-profiles-button" onClick={() => setProfileDialog(true)}><UsersRound size={14}/>Profiles</button><button type="button" className="call-zone-button" onClick={() => setZoneDialog(true)}><Globe2 size={14}/>{zoneLabel(zone)}<span>Timezones</span></button></div>}
        {history && !analytics && <div className="call-stats"><div><span>Past calls & steps</span><strong>{past.length}</strong></div><div><span>Upcoming</span><strong>{upcoming.length}</strong></div><div><span>Passed rounds</span><strong>{passed}</strong></div><div><span>Awaiting feedback</span><strong>{periodScoped.filter(c => c.outcome === "Awaiting feedback").length}</strong></div></div>}
        {!history && !analytics && <div className="call-toolbar">
          <div className="call-navigation"><button type="button" aria-label="Previous period" onClick={() => move(-1)}><ChevronLeft size={16}/></button><button type="button" onClick={() => setAnchor(today)}>Today</button><button type="button" aria-label="Next period" onClick={() => move(1)}><ChevronRight size={16}/></button></div>
          <div className="call-date-jump"><button type="button" className="call-range-picker" aria-label="Choose calendar date" onClick={() => { const input = datePicker.current; if (input?.showPicker) input.showPicker(); else input?.focus(); }}><CalendarDays size={15}/>{rangeLabel}<ChevronDown size={14}/></button><input ref={datePicker} type="date" aria-label="Calendar date" value={anchor} onChange={e => { if (e.target.value) setAnchor(e.target.value); }}/></div>
          <div className="call-segmented call-calendar-views" aria-label="Calendar layout">{(["Day", "Work week", "Week", "Month"] as const).map(view => <button type="button" key={view} aria-pressed={calendarView === view} onClick={() => setCalendarView(view)}>{view}</button>)}</div>
          <div className="call-block-controls">
            <label className="native-check"><input type="checkbox" checked={showBlocks} onChange={event => changeBlockVisibility(event.target.checked)}/>Show blocked time</label>
            <button type="button" disabled={busy || !profiles.length} onClick={addBlock}><CalendarX2 size={15}/>Block time</button>
          </div>
        </div>}
        <div className="call-filters">
          <div className="call-search"><Search size={15}/><SearchInput aria-label="Search interviews" placeholder="Search company, type, contact..." value={query} onChange={e => setQuery(e.target.value)}/></div>
          {!job && <select aria-label="Filter by profile" value={profileId} onChange={e => setProfileId(e.target.value)}><option value="">All visible profiles</option>{availableProfiles.map(p => <option key={p.id} value={p.id}>{profileName(p)}</option>)}</select>}
          <select aria-label="Filter interview type" value={stageFilter} onChange={e => setStageFilter(e.target.value)}><option value="">All interview types</option>{[...new Set([...interviewStages, ...scoped.map(call => interviewType(call.stage))])].sort().map(type => <option key={type}>{type}</option>)}</select>
          <select aria-label="Filter call outcome" value={outcome} onChange={e => setOutcome(e.target.value)}><option value="">All outcomes</option>{callOutcomes.map(s => <option key={s}>{s}</option>)}</select>
          {(history || analytics) && <div className="call-date-range" role="group" aria-label="Interview date range">
            <CalendarDays size={14}/><label>From<input type="date" aria-label="Interview period from" value={periodFrom} max={periodTo || undefined} onChange={e => setPeriodFrom(e.target.value)}/></label>
            <label>To<input type="date" aria-label="Interview period to" value={periodTo} min={periodFrom || undefined} onChange={e => setPeriodTo(e.target.value)}/></label>
            <span className="call-period-zone">{zoneLabel(zone)}</span>
            {(periodFrom || periodTo) && <button type="button" className="call-icon-button" aria-label="Clear interview period" title="Clear date range" onClick={() => { setPeriodFrom(""); setPeriodTo(""); }}><X size={14}/></button>}
          </div>}
          {history && !analytics && <div className="call-segmented call-history-period" aria-label="Call history period">{(["All", "Past", "Upcoming"] as const).map(value => <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{value}</button>)}</div>}
          {history && !analytics && <label className="call-latest-step-filter native-check"><input type="checkbox" checked={latestStepOnly} onChange={event => setLatestStepOnly(event.target.checked)}/>Match latest step only</label>}
        </div>
        {(history || analytics) && periodFrom && periodTo && periodFrom > periodTo && <p role="alert" className="call-error">The From date must be on or before the To date.</p>}
        {!profiles.length && !analytics && <div className="call-empty"><UsersRound size={26}/><h3>Schedule your first interview</h3><p>Choose New interview and enter a profile name to get started.</p></div>}
        {analytics ? <InterviewAnalytics calls={filtered} profiles={careerProfiles} colors={data.colors} now={now.getTime()} zone={zone} onPeriod={(from, to) => { setPeriodFrom(from); setPeriodTo(to); }} onProfile={setProfileId} onType={setStageFilter}/> : profiles.length > 0 && (history ? <div className="call-history" ref={historyList}>
          {!!historyCalls.length && <div className="call-history-selection"><label><input type="checkbox" aria-label="Select all filtered calls" checked={selectedVisible.length === historyCalls.length} ref={node => { if (node) node.indeterminate = selectedVisible.length > 0 && selectedVisible.length < historyCalls.length; }} disabled={busy} onChange={e => setSelectedCalls(e.target.checked ? historyCalls.map(call => call.id) : [])}/>Select all ({historyCalls.length})</label><span>{selectedVisible.length ? `${selectedVisible.length} selected across all pages` : "Select calls to manage"}</span>{!!selectedVisible.length && <button type="button" disabled={busy} onClick={() => setSelectedCalls([])}>Clear</button>}{selectedPrepCall && <button type="button" disabled={busy} onClick={() => setPrepCallId(selectedPrepCall.id)}><FileText size={14}/>Show prep prompt</button>}<button type="button" className="call-danger-button" disabled={busy || !selectedVisible.length} onClick={() => void deleteSelected()}><Trash2 size={14}/>Delete selected{selectedVisible.length ? ` (${selectedVisible.length})` : ""}</button></div>}
          {!historyCalls.length && <div className="call-empty"><History size={26}/><h3>{period === "Past" ? "No past calls in this view" : period === "Upcoming" ? "No upcoming calls in this view" : "No interviews in this view"}</h3><p>{query || outcome || stageFilter || periodFrom || periodTo || latestStepOnly ? "Try changing your search or filters." : "Add an interview to start tracking rounds and results."}</p></div>}
          {[...historyGroups.values()].slice(currentHistoryPage * historyPageSize, (currentHistoryPage + 1) * historyPageSize).map(group => <details className="call-history-group" key={group[0].id}>
            <summary><ChevronDown size={16} aria-hidden="true"/><span className="call-history-group-label"><strong>{group[0].company}</strong><span>{group[0].title || "Interview"}{!job&&profileFor(group[0])&&` / ${profileName(profileFor(group[0])!)}`}</span></span><small>{group.length} {group.length===1?"step":"steps"}</small></summary>
            {group.map(call => <article className="call-history-row" key={call.id}>
            <input type="checkbox" className="call-history-checkbox" aria-label={`Select call ${call.company} ${call.stage} ${recordDay(call)}`} checked={selectedCalls.includes(call.id)} disabled={busy} onChange={e => setSelectedCalls(previous => e.target.checked ? [...previous, call.id] : previous.filter(id => id !== call.id))}/>
            <div className="call-history-date"><strong>{recordLabel(call, { month: "short", day: "numeric" })}</strong><span>{isUntimedInterviewStage(call.stage) ? "Recorded" : recordLabel(call, { year: "numeric", weekday: "short" })}</span></div>
            <button type="button" className="call-history-details" style={{ borderLeftColor: profileCallColor(call.profileId, data.colors) }} onClick={() => setDraft(call)}><strong>{call.company}<span>{call.stage}</span>{call.resumeStack && <span className="call-resume-stack" title="Resume stack">{call.resumeStack}</span>}</strong><span className="call-history-role">{call.title || "Interview"}{!job && <> · {profileFor(call) ? profileName(profileFor(call)!) : "Removed profile"}</>}</span>{isUntimedInterviewStage(call.stage) ? <span><GitBranch size={12}/>No scheduled time</span> : <span><Clock3 size={12}/>{timeRange(call)} {zoneLabel(zone)} · {call.duration}m</span>}{!isUntimedInterviewStage(call.stage) && zones.length > 1 && <small>{zones.slice(1).map(z => `${callTimeLabel(call.startsAt, z)} ${zoneLabel(z)}`).join(" · ")}</small>}{call.notes && <p>{call.notes}</p>}</button>
            <span className={`call-outcome ${statusClass(call.outcome)}`} title={call.autoFailed ? "Automatically failed after the feedback waiting period" : undefined}>{call.outcome}</span><div className="call-round-actions"><button type="button" className="call-next-round" aria-label={`View interview flow for ${call.company} ${call.stage}`} onClick={() => setFlowId(call.id)}><GitBranch size={14}/><span>Flow · {flow.byCall.get(call.id)?.length || 1}</span></button>{(!isUntimedInterviewStage(call.stage) || canScheduleNextRound(call)) && <button type="button" className="call-next-round" title={`Add a call or step to ${call.company}'s flow`} onClick={() => add(today, 9 * 60, call)}><Plus size={14}/><span>Add call / step</span></button>}</div>
          </article>)}
          </details>)}
          {!!historyCalls.length && <div className="call-history-footer">
            <span role="status">{currentHistoryPage * historyPageSize + 1}–{Math.min((currentHistoryPage + 1) * historyPageSize, historyGroups.size)} of {historyGroups.size} interview groups · {zoneLabel(zone)}</span>
            <label className="call-page-size">Per page<select aria-label="Interviews per page" value={historyPageSize} onChange={e => { setHistoryPageSize(Number(e.target.value)); goToHistoryPage(0); }}>{[10, 25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
            <nav className="call-pagination" aria-label="Call history pages">
              <button type="button" aria-label="Previous call history page" disabled={currentHistoryPage === 0} onClick={() => goToHistoryPage(currentHistoryPage - 1)}><ChevronLeft size={14}/></button>
              {historyPageButtons.map((page, index) => <Fragment key={page}>{index > 0 && page - historyPageButtons[index - 1] > 1 && <span aria-hidden="true">…</span>}<button type="button" aria-label={`Go to call history page ${page + 1}`} aria-current={page === currentHistoryPage ? "page" : undefined} onClick={() => goToHistoryPage(page)}>{page + 1}</button></Fragment>)}
              <button type="button" aria-label="Next call history page" disabled={currentHistoryPage === historyPages - 1} onClick={() => goToHistoryPage(currentHistoryPage + 1)}><ChevronRight size={14}/></button>
            </nav>
          </div>}
        </div> : calendarView === "Month" ? <div className="call-month-scroll"><div className="call-month-weekdays">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => <span key={d}>{d}</span>)}</div><div className="call-month-grid">{monthDays.map(day => {
          const events = callsByDay.get(day) || [];
          const start = visibleBlocks.length ? callDayStart(day, zone) : 0;
          const end = visibleBlocks.length ? callDayStart(shiftCallDate(day, 1), zone) : 0;
          const tiles = [
            ...events.map(call => ({ start: Date.parse(call.startsAt), render: () => monthTile(call) })),
            ...visibleBlocks.filter(block => block.start < end && block.end > start)
              .map(block => ({ start: block.start, render: () => monthBlock(block) })),
          ].sort((a, b) => a.start - b.start);
          return <div className={`call-month-day ${day.slice(0, 7) !== anchor.slice(0, 7) ? "outside" : ""} ${day === today ? "is-today" : ""} ${dropDay === day ? "is-drop-target" : ""}`} key={day} onDragOver={event => { if (monthDrag && !busy) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropDay(day); } }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropDay(undefined); }} onDrop={event => {
            const call = calls.find(call => call.id === monthDrag);
            if (!call || busy) return;
            event.preventDefault();
            const wall = zonedCallInput(call.startsAt, zone);
            void moveCall(call, day, Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16)));
            setMonthDrag(undefined); setDropDay(undefined); monthDragFinished.current = performance.now();
          }}>
            <div className="call-month-date"><button type="button" title={`Open ${day}`} onClick={() => openDay(day)}>{Number(day.slice(8))}</button><button type="button" aria-label={`Add interview on ${day}`} onClick={() => add(day)}><Plus size={12}/></button></div>{tiles.slice(0, 4).map(tile => tile.render())}{tiles.length > 4 && <button type="button" className="call-more-events" onClick={() => openDay(day)}>+{tiles.length - 4} more</button>}
          </div>;
        })}</div></div> : <CallTimeGrid days={days} referenceDay={anchor} zones={zones} labels={data.preferences.timezoneLabels} calls={calls} blocks={visibleBlocks} colors={data.colors} now={now} busy={busy} onAdd={(day, minutes, duration) => add(day, minutes, undefined, duration)} onOpen={setDraft} onOpenBlock={setBlockDraft} onDay={openDay} onMove={(call, date, minutes) => void moveCall(call, date, minutes)} onResize={(call, duration) => void resizeCall(call, duration)}/>)}
        {!history && !analytics && <footer className="call-calendar-footer"><span><Clock3 size={12}/>{callTimeLabel(now, zone)} {zoneLabel(zone)} now</span><span>{calendarView === "Month" ? "Click a date for the hourly view." : `Drag across time slots to schedule. Resize interviews from the bottom edge. Time columns are for ${dateLabel(anchor, { month: "short", day: "numeric" })}.`}</span></footer>}
      </div>
    </div>}
    {flowId && flow.byCall.has(flowId) && <InterviewFlow calls={flow.byCall.get(flowId)!} selectedId={flowId} profileName={profiles.find(p => p.id === flow.byCall.get(flowId)![0].profileId)?.name || "Profile"} zone={zone} onClose={() => setFlowId(undefined)} onOpen={call => { setFlowId(undefined); setDraft(call); }} onAdd={call => { setFlowId(undefined); add(today, 9 * 60, call); }}/> }
    {draft && <CallEditor key={draft.id} initial={draft}
      relativeCall={data.calls.find(call => call.id === draft.relativeToCallId)} existing={existingDraft}
      rounds={data.calls} onFlow={() => closeCallEditor(draft.id)}
      onShowPrep={existingDraft && !isUntimedInterviewStage(draft.stage) ? () => setPrepCallId(draft.id) : undefined}
      profiles={profiles} defaultZone={zone} reminders={data.reminders} outcomeRules={data.outcomeRules}
      clipboardContext={{ companies: [...new Set(data.calls.filter(call => call.profileId === draft.profileId).map(call => call.company))], jobTitles: [...new Set(data.calls.filter(call => call.profileId === draft.profileId).map(call => call.title))] }}
      onClose={() => closeCallEditor(existingDraft ? draft.id : draft.relativeToCallId)}
      onAdd={call => add(today, 9 * 60, call)}
      onSaveBlock={!job && !existingDraft && !draft.relativeToCallId && profiles.length ? saveBlock : undefined}
      onSave={async call => {
        await window.desktop.careerSaveCall(call, draft.relativeToCallId ? { relativeToCallId: draft.relativeToCallId } : undefined);
        await reload();
        callCalendarChanged();
        closeCallEditor(call.id);
      }}
      onDelete={async id => {
        await window.desktop.careerDeleteCall(id);
        await reload();
        callCalendarChanged();
        closeCallEditor();
      }}/>}
    {prepCallId && <CallPrepPromptDialog key={`prep-${prepCallId}`} callId={prepCallId} onClose={() => setPrepCallId(undefined)}/>}
    {zoneDialog && <CallTimezoneDialog zones={zones} labels={data.preferences.timezoneLabels} busy={busy} error={error} onClose={() => { setZoneDialog(false); setError(""); }} onSave={next => { void run(() => window.desktop.careerSaveCalendarPreferences(next)).then(saved => { if (saved) { setZoneDialog(false); callCalendarChanged(); } }); }}/>}
    {blockDraft && <CalendarBlockDialog key={blockDraft.id} initial={blockDraft}
      profiles={profiles} onClose={() => setBlockDraft(undefined)}
      onSave={saveBlock}
      onDelete={data.blocks.some(block => block.id === blockDraft.id) ? async id => { await window.desktop.careerDeleteCalendarBlock(id); await reload(); callCalendarChanged(); } : undefined}/>}
    {reminderDialog && <CallRemindersDialog initial={data.reminders} onClose={() => setReminderDialog(false)} onSave={async value => { await window.desktop.careerSaveCallReminderSettings(value); await reload(); callCalendarChanged(); }}/>}
    {settingsDialog === "menu" && <CallDialog title="Interview settings" subtitle="Choose what you want to manage." onClose={() => setSettingsDialog(undefined)}><div className="call-dialog-body call-settings-choices"><button type="button" aria-label="Prompt library" onClick={() => setSettingsDialog("prompts")}><BookOpen size={18}/><span><strong>Prompt library</strong><small>Templates, variables and default preparation prompt</small></span><ChevronRight size={16}/></button><button type="button" aria-label="Outcome rules" onClick={() => setSettingsDialog("rules")}><Settings2 size={18}/><span><strong>Outcome rules</strong><small>Awaiting feedback and automatic failure timing</small></span><ChevronRight size={16}/></button></div></CallDialog>}
    {settingsDialog === "prompts" && <CallPromptLibraryDialog initial={data.reminders} onClose={() => setSettingsDialog(undefined)} onSave={async value => { await window.desktop.careerSaveCallReminderSettings(value); await reload(); callCalendarChanged(); }}/>}
    {settingsDialog === "rules" && <CallOutcomeRulesDialog initial={data.outcomeRules} onClose={() => setSettingsDialog(undefined)} onSave={async value => { await window.desktop.careerSaveCallOutcomeRules(value); await reload(); callCalendarChanged(); }}/>}

    {profileDialog && <CallDialog title="Profile calendars" subtitle="Choose visible calendars, change colors, or select a name for call history." onClose={() => setProfileDialog(false)}><div className="call-dialog-body call-workspace call-profile-manager">{profileControls()}</div></CallDialog>}
  </section>;
}
