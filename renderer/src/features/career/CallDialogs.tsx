import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, ClipboardPaste, Copy, FileText, Globe2, Plus, Trash2, X } from "lucide-react";
import type { CareerProfile } from "../../../../shared/career";
import { interviewStages, isPhoneInterview, type CareerCall, type CallCalendarPreferences } from "../../../../shared/careerCalls";
import { getInterviewPrompts, type CallReminderSettings } from "../../../../shared/careerCallReminders";
import { callOutcomeAtTime, callOutcomesAtTime, type CallOutcomeRules } from "../../../../shared/careerCallOutcomes";
import { canAddUntimedStep, isUntimedInterviewStage } from "../../../../shared/careerInterviewTypes";
import { canScheduleNextRound, interviewJourneys, placeInterviewCall } from "../../../../shared/careerInterviewFlow";
import { callTimeCandidates, callTimeLabel, callTimeToIso, callZoneLabel, zonedCallInput } from "../../../../shared/careerCallTime";
import { commonProfileTimezones, otherProfileTimezones } from "../../../../shared/careerTimezones";
import { interviewClipboardValues, parseInterviewClipboard, type InterviewClipboardContext } from "../../../../shared/careerInterviewClipboard";

export function CallTimezoneOptions({ exclude = [] }: { exclude?: string[] }) {
  return <>
    <optgroup label="Common timezones">{commonProfileTimezones.filter(([id]) => !exclude.includes(id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>
    <optgroup label="All timezones">{otherProfileTimezones.filter(id => !exclude.includes(id)).map(id => <option key={id} value={id}>{id.replaceAll("_", " ")}</option>)}</optgroup>
  </>;
}

export function CallDialog({ title, subtitle, children, onClose, busy = false, wide = false, actions }: {
  title: string; subtitle?: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean; actions?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose), busyRef = useRef(busy);
  closeRef.current = onClose; busyRef.current = busy;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll(".call-dialog");
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      if (event.key === "Escape" && !busyRef.current) { event.preventDefault(); closeRef.current(); }
      if (event.key !== "Tab") return;
      const elements = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') || [])].filter(el => el.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, []);
  return createPortal(<div className="modal-backdrop call-dialog-backdrop">
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`call-dialog ${wide ? "call-dialog-wide" : ""}`}>
      <header className="call-dialog-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{actions}<button type="button" className="call-icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={18}/></button></header>
      {children}
    </div>
  </div>, document.body);
}

export function CallTimezoneDialog({ zones, labels, busy, error, onSave, onClose }: {
  zones: string[]; labels: Record<string, string>; busy: boolean; error: string; onSave: (value: CallCalendarPreferences) => void; onClose: () => void;
}) {
  const [selected, setSelected] = useState(zones);
  const [names, setNames] = useState(labels);
  const [next, setNext] = useState("");
  return <CallDialog title="Calendar timezones" subtitle="The first timezone sets calendar dates and the hourly grid. Others appear alongside it." onClose={onClose} busy={busy}>
    <div className="call-dialog-body">
      <div className="call-zone-list">{selected.map((zone, i) => <div className="call-zone-row" key={zone}>
        <Globe2 size={16}/><div><strong>{zone.replaceAll("_", " ")}</strong><small>{i === 0 ? "Primary timezone" : "Additional time column"} · {callTimeLabel(new Date(), zone, true)}</small></div>
        <input className="call-zone-label-input" aria-label={`Label for ${zone}`} placeholder={callZoneLabel(zone)} maxLength={24} value={names[zone] || ""} disabled={busy} onChange={e => setNames({ ...names, [zone]: e.target.value })}/>
        {i > 0 && <button type="button" className="call-icon-button" title="Make primary timezone" aria-label={`Make ${zone} primary`} onClick={() => setSelected([zone, ...selected.filter(z => z !== zone)])}><ArrowUp size={16}/></button>}
        <button type="button" className="call-icon-button" aria-label={`Remove ${zone}`} disabled={selected.length === 1} onClick={() => setSelected(selected.filter(z => z !== zone))}><X size={16}/></button>
      </div>)}</div>
      <div className="call-zone-add"><select aria-label="Timezone to add" value={next} onChange={e => setNext(e.target.value)} disabled={selected.length >= 5}><option value="">Choose a timezone...</option><CallTimezoneOptions exclude={selected}/></select><button type="button" disabled={!next || selected.length >= 5} onClick={() => { setSelected([...selected, next]); setNext(""); }}><Plus size={15}/>Add</button></div>
      <p className="call-help">Add up to five timezones and optional labels (for example, Home or Client). Existing interview times stay unchanged.</p>
      {error && <p role="alert" className="call-error">{error}</p>}
    </div>
    <footer className="call-dialog-actions"><button type="button" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => onSave({ timezones: selected, timezoneLabels: Object.fromEntries(selected.filter(zone => names[zone]?.trim()).map(zone => [zone, names[zone].trim()])) })}><Check size={15}/>Save timezones</button></footer>
  </CallDialog>;
}

export function CallEditor({ initial, existing, profiles, defaultZone, reminders, outcomeRules, clipboardContext, onSave, onDelete, onAdd, relativeCall, onClose, onFlow, rounds = [] }: {
  initial: CareerCall; existing: boolean; profiles: CareerProfile[]; defaultZone: string;
  reminders: CallReminderSettings;
  outcomeRules: CallOutcomeRules;
  clipboardContext?: InterviewClipboardContext;
  onSave: (call: CareerCall) => Promise<void>; onDelete: (id: string) => Promise<void>;
  onAdd: (call: CareerCall) => void; onClose: () => void;
  relativeCall?: CareerCall; onFlow?: () => void; rounds?: CareerCall[];
}) {
  const [draft, setDraft] = useState(initial);
  const untimed = isUntimedInterviewStage(draft.stage);
  const phoneInterview = isPhoneInterview(draft);
  const profilePhone = profiles.find(profile => profile.id === draft.profileId)?.phone.trim() || "";
  const [clock, setClock] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 10000); return () => window.clearInterval(timer); }, []);
  const [profileInput, setProfileInput] = useState(() => {
    const profile = profiles.find(profile => profile.id === initial.profileId);
    return profile ? profile.label || profile.preferredName || profile.name : initial.profileName || "";
  });
  const newProfileId = useRef(crypto.randomUUID());
  const changeProfile = (name: string) => {
    setProfileInput(name);
    const matches = (profile: CareerProfile) => [profile.label, profile.preferredName, profile.name].some(value => value?.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
    const profile = profiles.find(profile => profile.id === draft.profileId && matches(profile)) || profiles.find(matches);
    setDraft(current => ({ ...current, profileId: profile?.id || newProfileId.current, profileName: profile ? undefined : name.trim() || undefined }));
  };
  const [zone, setZone] = useState(initial.timezone || defaultZone);
  const [time, setTime] = useState(() => zonedCallInput(initial.startsAt || new Date().toISOString(), initial.timezone || defaultZone));
  const [preferred, setPreferred] = useState(initial.startsAt);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [contextLoading, setContextLoading] = useState(!!initial.applicationId);
  const [resumeSource, setResumeSource] = useState(initial.resumeText ? "Saved interview text" : "");
  const [resumeTruncated, setResumeTruncated] = useState(false), [resumeCopied, setResumeCopied] = useState(false);
  const [resumeUrlCopied, setResumeUrlCopied] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const touchedContext = useRef(new Set<string>());
  const contextDetails = useRef<HTMLDetailsElement>(null), resumeField = useRef<HTMLTextAreaElement>(null);
  const resumeFocusTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!draft.applicationId) { setContextLoading(false); return; }
    setContextLoading(true);
    if (typeof window.desktop.careerInterviewJobContext !== "function") { setContextLoading(false); setError("Restart Workfolio to load resume content from linked jobs."); return; }
    let alive = true;
    void window.desktop.careerInterviewJobContext(draft.profileId, draft.applicationId).then(context => {
      if (!alive) return;
      setDraft(current => {
        const next = { ...current };
        for (const key of ["resumeText", "jobDescription", "jobUrl", "resumeUrl", "salaryExpectation", "resumeStack"] as const) {
          if (!touchedContext.current.has(key) && (key === "resumeStack" ? next[key] === undefined : !next[key])) next[key] = context[key];
        }
        return next;
      });
      if (!initial.resumeText && !touchedContext.current.has("resumeText") && context.resumeText) {
        setResumeSource("From this job's saved HTML resume"); setResumeTruncated(context.resumeTruncated);
      }
    }).catch(e => { if (alive) setError("Could not load the linked job context: " + e.message); })
      .finally(() => { if (alive) setContextLoading(false); });
    return () => { alive = false; };
  }, [draft.applicationId, draft.profileId, initial.id]);
  useEffect(() => () => window.clearTimeout(resumeFocusTimer.current), []);
  const changeContext = (key: "resumeText" | "jobDescription" | "jobUrl" | "resumeUrl" | "salaryExpectation" | "resumeStack", value: string) => {
    touchedContext.current.add(key); setDraft(current => ({ ...current, [key]: value }));
    if (key === "resumeText") { setResumeSource("Interview resume text"); setResumeTruncated(false); setResumeCopied(false); }
    if (key === "resumeUrl") setResumeUrlCopied(false);
  };
  const pasteSheetRow = async () => {
    setError("");
    try {
      const clipboard = await window.desktop.careerReadClipboard();
      const parsed = parseInterviewClipboard(clipboard.text, clipboard.html, { ...clipboardContext, stacks: [...(clipboardContext?.stacks || []), ...(profiles.find(profile => profile.id === draft.profileId)?.resumeTypes || [])] });
      const values = interviewClipboardValues(parsed.rows[0], parsed.mapping);
      if (!Object.keys(values).length) throw new Error("No interview fields were recognized. Copy the row with its headers, or enter the details below.");
      for (const key of Object.keys(values)) touchedContext.current.add(key);
      setDraft(current => ({ ...current, ...values }));
      if (values.resumeText) { setResumeSource("Pasted from sheet"); setResumeCopied(false); setResumeTruncated(false); }
      setResumeUrlCopied(false);
      const uncertain = parsed.mapping.some((field, index) => field === "ignore" && parsed.hints[index] !== "Empty column" && !parsed.hints[index].includes("skipped"));
      setImportMessage(`Filled ${Object.keys(values).length} fields from your copied row.${parsed.rows.length > 1 ? ` Used the first of ${parsed.rows.length} copied rows.` : ""}${uncertain ? " Some columns were not recognized." : ""} Review the details below.`);
    } catch (e) { setError((e as Error).message); }
  };
  const viewResume = () => {
    if (contextDetails.current) contextDetails.current.open = true;
    window.clearTimeout(resumeFocusTimer.current);
    resumeFocusTimer.current = window.setTimeout(() => {
      resumeField.current?.focus({ preventScroll: true });
      resumeField.current?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280);
  };
  const copyResume = async () => {
    if (!draft.resumeText) return;
    try { await window.desktop.copyText(draft.resumeText); setResumeCopied(true); }
    catch (e) { setError((e as Error).message); }
  };
  const candidates = callTimeCandidates(time, zone);
  const promptOptions = getInterviewPrompts(reminders);
  const timedCall = { ...draft, startsAt: candidates.length ? callTimeToIso(time, zone, preferred) : draft.startsAt };
  const outcomeOptions = callOutcomesAtTime(timedCall, clock), outcome = callOutcomeAtTime(timedCall, clock);
  const pastSchedule = !untimed && outcome === "Awaiting feedback";
  const tail = relativeCall ? interviewJourneys(rounds).byCall.get(relativeCall.id)?.at(-1) : undefined;
  const allowUntimed = canAddUntimedStep(relativeCall ? tail?.id : draft.previousCallId, draft.profileId, rounds, clock);
  let placement: ReturnType<typeof placeInterviewCall> | undefined, placementError = "";
  if (relativeCall && draft.stage && (untimed || candidates.length)) {
    try { placement = placeInterviewCall(rounds, { ...timedCall, outcome }, relativeCall.id); }
    catch (error) { placementError = (error as Error).message; }
  }
  useEffect(() => {
    if (candidates.length && outcome !== draft.outcome) setDraft(current => current.outcome === draft.outcome ? { ...current, outcome } : current);
  }, [outcome, draft.outcome, candidates.length]);
  const changeZone = (next: string) => {
    if (candidates.length) {
      const instant = callTimeToIso(time, zone, preferred);
      setTime(zonedCallInput(instant, next)); setPreferred(instant);
    }
    setZone(next);
  };
  const perform = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <CallDialog title={relativeCall ? "Add call / step" : untimed ? existing ? "Step details" : "Add workflow step" : existing ? "Interview details" : "Schedule interview"} subtitle={untimed ? "Record a follow-up without a scheduled time." : draft.applicationId ? "Linked to this application." : "Plan a new interview or log a past call."} onClose={onClose} busy={busy} wide actions={!draft.applicationId && <button type="button" className="call-paste-button" disabled={busy} onClick={() => void pasteSheetRow()}><ClipboardPaste size={14}/>Paste sheet row</button>}>
    <form className="call-editor-form" onSubmit={event => {
      event.preventDefault();
      if (contextLoading) return;
      void perform(async () => {
        const call = untimed
          ? { ...draft, startsAt: "", duration: 0, recordedAt: initial.recordedAt || new Date().toISOString() }
          : { ...draft, startsAt: callTimeToIso(time, zone, preferred) };
        const value = { ...call, outcome: callOutcomeAtTime(call), timezone: zone };
        if (relativeCall) placeInterviewCall(rounds, value, relativeCall.id);
        await onSave(value);
      });
    }}>
      <fieldset className="call-editor-fields" disabled={busy}>
        {importMessage && <p className="call-full-field call-help" role="status">{importMessage}</p>}
        {!existing && !relativeCall && ["Scheduled", "Awaiting feedback", "Passed"].includes(outcome) && <p className="call-full-field call-help">Saving this step marks earlier rounds for the same job as Passed only if they are awaiting feedback.</p>}
        {relativeCall && <p className={`call-full-field ${placementError ? "call-error" : "call-help"}`} role={placementError ? "alert" : "status"}>{placementError || (placement ? `${placement.previous ? `After ${placement.previous.stage}` : "First call in this flow"}${placement.next ? `, before ${placement.next.stage}` : " ? next step in this flow"}. Placement follows the call time.` : "Choose the type and time. Earlier calls are inserted before existing rounds; later calls become next steps.")}</p>}
        <label>Profile name<input aria-label="Interview profile" required maxLength={500} list="call-profile-names" readOnly={!!initial.applicationId || !!relativeCall} disabled={contextLoading} title={relativeCall ? "Profile is set by the interview flow." : initial.applicationId ? "Profile is set by the linked job." : "Choose an existing profile or type another name."} placeholder="Choose a profile or type a name" value={profileInput} onChange={e => changeProfile(e.target.value)}/><datalist id="call-profile-names">{profiles.map(profile => <option key={profile.id} value={profile.label || profile.preferredName || profile.name}/>)}</datalist></label>
        <label>Interview type<select aria-label="Interview type" required value={draft.stage} onChange={e => setDraft({ ...draft, stage: e.target.value, duration: isUntimedInterviewStage(e.target.value) ? 0 : draft.duration || 30 })}><option value="" disabled>Choose a type</option>{!interviewStages.includes(draft.stage) && draft.stage && <option>{draft.stage}</option>}{interviewStages.filter(stage => !isUntimedInterviewStage(stage) || allowUntimed || existing && stage === initial.stage).map(stage => <option key={stage} value={stage}>{stage}</option>)}</select></label>
        <label>Company<input required maxLength={500} value={draft.company} onChange={e => setDraft({ ...draft, company: e.target.value })}/></label>
        <label>Job title<input maxLength={500} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })}/></label>
        <label className="call-full-field">Resume stack<input aria-label="Resume stack" list="call-resume-stacks" maxLength={500} placeholder="React, Java, .NET..." value={draft.resumeStack || ""} onChange={e => changeContext("resumeStack", e.target.value)}/><datalist id="call-resume-stacks">{[...new Set(profiles.find(profile => profile.id === draft.profileId)?.resumeTypes || [])].map(stack => <option key={stack} value={stack}/>)}</datalist></label>
        <label>Resume link URL<div className="call-copy-field"><input aria-label="Resume link URL" inputMode="url" maxLength={4000} placeholder="Paste resume URL" value={draft.resumeUrl || ""} onChange={e => changeContext("resumeUrl", e.target.value)}/><button type="button" className="call-icon-button" aria-label={resumeUrlCopied ? "Resume URL copied" : "Copy resume URL"} disabled={!draft.resumeUrl} onClick={() => { void window.desktop.copyText(draft.resumeUrl || "").then(() => setResumeUrlCopied(true)).catch(e => setError(e.message)); }}>{resumeUrlCopied ? <Check size={14}/> : <Copy size={14}/>}</button></div></label>
        <label>Salary expectation<input aria-label="Salary expectation" maxLength={1000} placeholder="$140k – $170k / year" value={draft.salaryExpectation || ""} onChange={e => changeContext("salaryExpectation", e.target.value)}/></label>
        {initial.applicationId && <div className="call-linked-resume"><FileText size={16}/><div aria-live="polite"><strong>{contextLoading ? "Loading linked resume..." : draft.resumeText?.trim() ? "Resume content ready" : "No saved HTML resume for this job"}</strong><small>{draft.resumeText?.trim() ? `${resumeSource} · ${draft.resumeText.trim().split(/\s+/).length.toLocaleString()} words` : "You can also paste resume text in job context."}{resumeTruncated ? " · First 100,000 characters" : ""}</small></div><button type="button" aria-label="View resume text" disabled={contextLoading} onClick={viewResume}>{draft.resumeText?.trim() ? "View text" : "Add text"}</button><button type="button" aria-label="Copy resume text" disabled={contextLoading || !draft.resumeText?.trim()} onClick={() => void copyResume()}>{resumeCopied ? <Check size={13}/> : <Copy size={13}/>}<span>{resumeCopied ? "Copied" : "Copy text"}</span></button></div>}
        {!untimed && <div className="call-editor-schedule">
          <label>Date & time<input type="datetime-local" required value={time} onChange={e => setTime(e.target.value)}/></label>
          <label>Duration (min)<input type="number" required min={5} max={1440} value={draft.duration} onChange={e => setDraft({ ...draft, duration: Number(e.target.value) })}/></label>
          <label>Timezone<select aria-label="Interview timezone" value={zone} onChange={e => changeZone(e.target.value)}><CallTimezoneOptions/></select></label>
          {candidates.length > 1 && <label>Clock occurrence<select aria-label="Clock occurrence" value={candidates.includes(preferred) ? preferred : candidates[0]} onChange={e => setPreferred(e.target.value)}>{candidates.map((instant, i) => <option key={instant} value={instant}>{i === 0 ? "First" : "Second"} occurrence · {callTimeLabel(instant, zone, true)}</option>)}</select></label>}
          <p className="call-schedule-preview">{candidates.length ? <>Ends at <strong>{callTimeLabel(new Date(new Date(callTimeToIso(time, zone, preferred)).getTime() + draft.duration * 60000), zone)}</strong> {callZoneLabel(zone)}{zone !== defaultZone && <> · {callTimeLabel(callTimeToIso(time, zone, preferred), defaultZone)} {callZoneLabel(defaultZone)} on your calendar</>}</> : "Choose a valid time. This hour may be skipped by daylight saving."}</p>
        </div>}
        {untimed && <p className="call-full-field call-help" role="status">This is an untimed workflow step. It stays in history and the flow without a calendar event or reminder.</p>}
        <label>Outcome<select aria-label="Interview outcome" value={outcome} onChange={e => setDraft({ ...draft, outcome: e.target.value as CareerCall["outcome"] })}>{outcomeOptions.map(s => <option key={s}>{s}</option>)}</select></label>
        {!untimed && outcome !== "Cancelled" && <label>Reminder{!reminders.enabled ? " (off)" : ""}<select aria-label="Interview reminder" value={draft.reminderMinutes === undefined ? "default" : draft.reminderMinutes === null ? "off" : String(draft.reminderMinutes)} onChange={e => setDraft({ ...draft, reminderMinutes: e.target.value === "default" ? undefined : e.target.value === "off" ? null : Number(e.target.value) })}><option value="default">Default ({reminders.minutesBefore} minutes before)</option><option value="off">No reminder for this interview</option>{[0, 5, 10, 15, 30, 60].map(minutes => <option key={minutes} value={minutes}>{minutes === 0 ? "At start time" : `${minutes} minutes before`}</option>)}{draft.reminderMinutes != null && ![0, 5, 10, 15, 30, 60].includes(draft.reminderMinutes) && <option value={draft.reminderMinutes}>{draft.reminderMinutes} minutes before</option>}</select></label>}
        {pastSchedule && <p className="call-full-field call-help" role="status">This interview's start time has passed. It will be saved as awaiting feedback.</p>}
        {!untimed && outcome !== draft.outcome && !pastSchedule && <p className="call-full-field call-help" role="status">This interview has not started. It will be saved as Scheduled.</p>}
        {draft.autoFailed && outcome === "Failed" && <p className="call-full-field call-help">Automatically marked failed after the feedback waiting period. You can change it using the outcome field.</p>}
        {!untimed && <label>Meeting type<select aria-label="Meeting type" value={phoneInterview ? "phone" : "online"} onChange={event => {
          const meetingType = event.target.value === "phone" ? "phone" : "online";
          setDraft(current => ({ ...current, meetingType }));
        }}><option value="online">Online / other</option><option value="phone">Phone</option></select></label>}
        {phoneInterview && <label>Profile phone number<input type="tel" value={profilePhone} readOnly placeholder="No phone number saved for this profile"/></label>}
        <details className="call-editor-section"><summary><span>{untimed ? "Contact" : "Interviewer & meeting"}</span><small>{draft.contact || draft.interviewerTitle || (!phoneInterview && draft.meetingUrl) ? "Added" : "Optional"}</small></summary><div className="call-editor-section-grid">
          <label>Interviewer / contact<input maxLength={500} value={draft.contact} onChange={e => setDraft({ ...draft, contact: e.target.value })}/></label>
          <label>Interviewer title<input maxLength={500} value={draft.interviewerTitle || ""} placeholder="Engineering manager, recruiter..." onChange={e => setDraft({ ...draft, interviewerTitle: e.target.value })}/></label>
          {!untimed && !phoneInterview && <label className="call-full-field">Meeting link<input inputMode="url" maxLength={4000} placeholder="Paste any meeting link (Zoom, Teams, or another provider)" value={draft.meetingUrl} onChange={e => setDraft({ ...draft, meetingUrl: e.target.value })}/></label>}
        </div></details>
        <details className="call-editor-section"><summary><span>{untimed ? "Notes & feedback" : "Preparation & notes"}</span><small>{draft.promptId || draft.notes || draft.autoFail !== undefined ? "Custom" : "Defaults"}</small></summary><div className="call-editor-section-grid">
          {!untimed && <label>Preparation prompt<select aria-label="Interview preparation prompt" value={promptOptions.some(prompt => prompt.id === draft.promptId) ? draft.promptId : "default"} onChange={e => setDraft({ ...draft, promptId: e.target.value === "default" ? undefined : e.target.value })}><option value="default">Use default prompt</option>{promptOptions.map(prompt => <option key={prompt.id} value={prompt.id}>{prompt.name}</option>)}</select></label>}
          {!untimed && <label>Automatic failure<select aria-label="Automatic failure for this call" value={draft.autoFail === undefined ? "default" : String(draft.autoFail)} onChange={e => setDraft({ ...draft, autoFail: e.target.value === "default" ? undefined : e.target.value === "true" })}><option value="default">Default ({outcomeRules.autoFail ? `after ${outcomeRules.feedbackDays} days without feedback` : "disabled"})</option><option value="false">Never automatically fail this call</option><option value="true">Fail after {outcomeRules.feedbackDays} days without feedback</option></select></label>}
          <label className="call-full-field">Notes & feedback<textarea aria-label="Notes & feedback" rows={2} maxLength={10000} placeholder="What happened? What should you prepare for the next round?" value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })}/></label>
        </div></details>
        <details ref={contextDetails} className="call-editor-section call-job-context"><summary><span>Job & resume context</span><small>{draft.jobDescription || draft.resumeText || draft.jobUrl ? "Added" : "Optional"}</small></summary><label>Job description<textarea aria-label="Job description" rows={3} maxLength={100000} value={draft.jobDescription || ""} placeholder="Uses the linked job's locally saved description by default." onChange={e => changeContext("jobDescription", e.target.value)}/></label><label>Job link<input type="url" pattern="https?://.*" maxLength={4000} value={draft.jobUrl || ""} onChange={e => changeContext("jobUrl", e.target.value)}/></label><label>Resume content (plain text)<textarea ref={resumeField} className="call-resume-text" aria-label="Resume content (plain text)" rows={6} maxLength={100000} value={draft.resumeText || ""} placeholder="Uses the job's generated resume or saved profile experience by default." onChange={e => changeContext("resumeText", e.target.value)}/></label></details>
      </fieldset>
      {error && <p role="alert" className="call-error">{error}</p>}
      <footer className="call-dialog-actions">
        {existing && <button type="button" className="call-danger-button" disabled={busy} onClick={() => { if (window.confirm(untimed ? "Delete this step from history and the interview flow?" : "Delete this call from history and the calendar?")) void perform(() => onDelete(initial.id)); }}><Trash2 size={14}/>{untimed ? "Delete step" : "Delete call"}</button>}
        {existing && onFlow && <button type="button" disabled={busy} onClick={onFlow}>View flow</button>}
        {existing && (!isUntimedInterviewStage(initial.stage) || canScheduleNextRound(initial)) && <button type="button" disabled={busy} onClick={() => onAdd(initial)}>Add call / step</button>}
        <span/>
        <button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" disabled={busy || contextLoading || !!placementError || !untimed && !candidates.length} className="primary">{busy ? "Saving..." : untimed ? "Save step" : pastSchedule ? "Save past call" : "Save interview"}</button>
      </footer>
    </form>
  </CallDialog>;
}
