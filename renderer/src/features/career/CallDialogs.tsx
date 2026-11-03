import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, ClipboardPaste, Copy, FileText, Globe2, Plus, Trash2, X } from "lucide-react";
import type { CareerProfile } from "../../../../shared/career";
import { callOutcomes, interviewStages, type CareerCall, type CallCalendarPreferences } from "../../../../shared/careerCalls";
import { getInterviewPrompts, type CallReminderSettings } from "../../../../shared/careerCallReminders";
import type { CallOutcomeRules } from "../../../../shared/careerCallOutcomes";
import { callTimeCandidates, callTimeLabel, callTimeToIso, callZoneLabel, zonedCallInput } from "../../../../shared/careerCallTime";
import { commonProfileTimezones, otherProfileTimezones } from "../../../../shared/careerTimezones";
import { interviewClipboardValues, interviewImportFields, parseInterviewClipboard, type InterviewClipboardContext, type InterviewClipboardRows, type InterviewImportField } from "../../../../shared/careerInterviewClipboard";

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

export function CallEditor({ initial, existing, profiles, defaultZone, reminders, outcomeRules, clipboardContext, onSave, onDelete, onNext, onClose }: {
  initial: CareerCall; existing: boolean; profiles: CareerProfile[]; defaultZone: string;
  reminders: CallReminderSettings;
  outcomeRules: CallOutcomeRules;
  clipboardContext?: InterviewClipboardContext;
  onSave: (call: CareerCall) => Promise<void>; onDelete: (id: string) => Promise<void>;
  onNext: (call: CareerCall) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [zone, setZone] = useState(initial.timezone || defaultZone);
  const [time, setTime] = useState(() => zonedCallInput(initial.startsAt, initial.timezone || defaultZone));
  const [preferred, setPreferred] = useState(initial.startsAt);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [contextLoading, setContextLoading] = useState(!!initial.applicationId);
  const [resumeSource, setResumeSource] = useState(initial.resumeText ? "Saved interview text" : "");
  const [resumeTruncated, setResumeTruncated] = useState(false), [resumeCopied, setResumeCopied] = useState(false);
  const [resumeUrlCopied, setResumeUrlCopied] = useState(false);
  const [clipboardRows, setClipboardRows] = useState<InterviewClipboardRows | null>(null);
  const [clipboardRow, setClipboardRow] = useState(0), [importError, setImportError] = useState("");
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
    try {
      const clipboard = await window.desktop.careerReadClipboard();
      setClipboardRows(parseInterviewClipboard(clipboard.text, clipboard.html, { ...clipboardContext, stacks: [...(clipboardContext?.stacks || []), ...(profiles.find(profile => profile.id === draft.profileId)?.resumeTypes || [])] })); setClipboardRow(0); setImportError(""); setError("");
    } catch (e) { setError((e as Error).message); }
  };
  const applyClipboard = () => {
    if (!clipboardRows) return;
    try {
      const values = interviewClipboardValues(clipboardRows.rows[clipboardRow], clipboardRows.mapping);
      if (!Object.keys(values).length) { setImportError("Choose at least one nonempty column to fill."); return; }
      for (const key of Object.keys(values)) touchedContext.current.add(key);
      setDraft(current => ({ ...current, ...values }));
      if (values.resumeText) { setResumeSource("Pasted from sheet"); setResumeCopied(false); setResumeTruncated(false); }
      setResumeUrlCopied(false); setImportMessage(`Filled ${Object.keys(values).length} fields from your copied row. Review the details and choose the interview time.`);
      setClipboardRows(null);
    } catch (e) { setImportError((e as Error).message); }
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
  const pastSchedule = draft.outcome === "Scheduled" && candidates.length > 0 && Date.parse(callTimeToIso(time, zone, preferred)) < Date.now();
  const changeZone = (next: string) => {
    if (candidates.length) {
      const instant = callTimeToIso(time, zone, preferred);
      setTime(zonedCallInput(instant, next)); setPreferred(instant);
    }
    setZone(next);
  };
  const perform = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <CallDialog title={existing ? "Interview details" : "Schedule interview"} subtitle={draft.applicationId ? "Linked to this application." : "Plan a new interview or log a past call."} onClose={onClose} busy={busy} wide actions={!draft.applicationId && <button type="button" className="call-paste-button" disabled={busy} onClick={() => void pasteSheetRow()}><ClipboardPaste size={14}/>Paste sheet row</button>}>
    <form className="call-editor-form" onSubmit={e => { e.preventDefault(); if (contextLoading) return; void perform(() => onSave({ ...draft, outcome: pastSchedule ? "Awaiting feedback" : draft.outcome, timezone: zone, startsAt: callTimeToIso(time, zone, preferred) })); }}>
      <fieldset className="call-editor-fields" disabled={busy}>
        {importMessage && <p className="call-full-field call-help" role="status">{importMessage}</p>}
        <label>Profile<select aria-label="Interview profile" disabled={!!initial.applicationId || contextLoading} title={initial.applicationId ? "Profile is set by the linked job." : undefined} value={draft.profileId} onChange={e => setDraft(current => ({ ...current, profileId: e.target.value }))}>{profiles.map(p => <option key={p.id} value={p.id}>{p.label || p.preferredName || p.name}</option>)}</select></label>
        <label>Interview stage<input required list="call-interview-stages" maxLength={100} value={draft.stage} onChange={e => setDraft({ ...draft, stage: e.target.value })}/><datalist id="call-interview-stages">{interviewStages.map(s => <option key={s} value={s}/>)}</datalist></label>
        <label>Company<input required maxLength={500} value={draft.company} onChange={e => setDraft({ ...draft, company: e.target.value })}/></label>
        <label>Job title<input maxLength={500} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })}/></label>
        <label className="call-full-field">Resume stack<input aria-label="Resume stack" list="call-resume-stacks" maxLength={500} placeholder="React, Java, .NET..." value={draft.resumeStack || ""} onChange={e => changeContext("resumeStack", e.target.value)}/><datalist id="call-resume-stacks">{[...new Set(profiles.find(profile => profile.id === draft.profileId)?.resumeTypes || [])].map(stack => <option key={stack} value={stack}/>)}</datalist></label>
        <label>Resume link URL<div className="call-copy-field"><input aria-label="Resume link URL" inputMode="url" maxLength={4000} placeholder="Paste resume URL" value={draft.resumeUrl || ""} onChange={e => changeContext("resumeUrl", e.target.value)}/><button type="button" className="call-icon-button" aria-label={resumeUrlCopied ? "Resume URL copied" : "Copy resume URL"} disabled={!draft.resumeUrl} onClick={() => { void window.desktop.copyText(draft.resumeUrl || "").then(() => setResumeUrlCopied(true)).catch(e => setError(e.message)); }}>{resumeUrlCopied ? <Check size={14}/> : <Copy size={14}/>}</button></div></label>
        <label>Salary expectation<input aria-label="Salary expectation" maxLength={1000} placeholder="$140k – $170k / year" value={draft.salaryExpectation || ""} onChange={e => changeContext("salaryExpectation", e.target.value)}/></label>
        {initial.applicationId && <div className="call-linked-resume"><FileText size={16}/><div aria-live="polite"><strong>{contextLoading ? "Loading linked resume..." : draft.resumeText?.trim() ? "Resume content ready" : "No saved HTML resume for this job"}</strong><small>{draft.resumeText?.trim() ? `${resumeSource} · ${draft.resumeText.trim().split(/\s+/).length.toLocaleString()} words` : "You can also paste resume text in job context."}{resumeTruncated ? " · First 100,000 characters" : ""}</small></div><button type="button" aria-label="View resume text" disabled={contextLoading} onClick={viewResume}>{draft.resumeText?.trim() ? "View text" : "Add text"}</button><button type="button" aria-label="Copy resume text" disabled={contextLoading || !draft.resumeText?.trim()} onClick={() => void copyResume()}>{resumeCopied ? <Check size={13}/> : <Copy size={13}/>}<span>{resumeCopied ? "Copied" : "Copy text"}</span></button></div>}
        <div className="call-editor-schedule">
          <label>Date & time<input type="datetime-local" required value={time} onChange={e => setTime(e.target.value)}/></label>
          <label>Duration (min)<input type="number" required min={5} max={1440} value={draft.duration} onChange={e => setDraft({ ...draft, duration: Number(e.target.value) })}/></label>
          <label>Timezone<select aria-label="Interview timezone" value={zone} onChange={e => changeZone(e.target.value)}><CallTimezoneOptions/></select></label>
          {candidates.length > 1 && <label>Clock occurrence<select aria-label="Clock occurrence" value={candidates.includes(preferred) ? preferred : candidates[0]} onChange={e => setPreferred(e.target.value)}>{candidates.map((instant, i) => <option key={instant} value={instant}>{i === 0 ? "First" : "Second"} occurrence · {callTimeLabel(instant, zone, true)}</option>)}</select></label>}
          <p className="call-schedule-preview">{candidates.length ? <>Ends at <strong>{callTimeLabel(new Date(new Date(callTimeToIso(time, zone, preferred)).getTime() + draft.duration * 60000), zone)}</strong> {callZoneLabel(zone)}{zone !== defaultZone && <> · {callTimeLabel(callTimeToIso(time, zone, preferred), defaultZone)} {callZoneLabel(defaultZone)} on your calendar</>}</> : "Choose a valid time. This hour may be skipped by daylight saving."}</p>
        </div>
        <label>Outcome<select aria-label="Interview outcome" value={draft.outcome} onChange={e => setDraft({ ...draft, outcome: e.target.value as CareerCall["outcome"] })}>{callOutcomes.map(s => <option key={s}>{s}</option>)}</select></label>
        <label>Reminder{!reminders.enabled ? " (off)" : ""}<select aria-label="Interview reminder" value={draft.reminderMinutes === undefined ? "default" : draft.reminderMinutes === null ? "off" : String(draft.reminderMinutes)} onChange={e => setDraft({ ...draft, reminderMinutes: e.target.value === "default" ? undefined : e.target.value === "off" ? null : Number(e.target.value) })}><option value="default">Default ({reminders.minutesBefore} minutes before)</option><option value="off">No reminder for this interview</option>{[0, 5, 10, 15, 30, 60].map(minutes => <option key={minutes} value={minutes}>{minutes === 0 ? "At start time" : `${minutes} minutes before`}</option>)}{draft.reminderMinutes != null && ![0, 5, 10, 15, 30, 60].includes(draft.reminderMinutes) && <option value={draft.reminderMinutes}>{draft.reminderMinutes} minutes before</option>}</select></label>
        {pastSchedule && <p className="call-full-field call-help" role="status">This time is in the past. The call will be saved as awaiting feedback.</p>}
        {draft.autoFailed && draft.outcome === "Failed" && <p className="call-full-field call-help">Automatically marked failed after the feedback waiting period. You can change it using the outcome field.</p>}
        <details className="call-editor-section"><summary><span>Interviewer & meeting</span><small>{draft.contact || draft.interviewerTitle || draft.meetingUrl ? "Added" : "Optional"}</small></summary><div className="call-editor-section-grid">
          <label>Interviewer / contact<input maxLength={500} value={draft.contact} onChange={e => setDraft({ ...draft, contact: e.target.value })}/></label>
          <label>Interviewer title<input maxLength={500} value={draft.interviewerTitle || ""} placeholder="Engineering manager, recruiter..." onChange={e => setDraft({ ...draft, interviewerTitle: e.target.value })}/></label>
          <label className="call-full-field">Meeting link<input inputMode="url" maxLength={4000} placeholder="Paste any meeting link (Zoom, Teams, or another provider)" value={draft.meetingUrl} onChange={e => setDraft({ ...draft, meetingUrl: e.target.value })}/></label>
        </div></details>
        <details className="call-editor-section"><summary><span>Preparation & notes</span><small>{draft.promptId || draft.notes || draft.autoFail !== undefined ? "Custom" : "Defaults"}</small></summary><div className="call-editor-section-grid">
          <label>Preparation prompt<select aria-label="Interview preparation prompt" value={promptOptions.some(prompt => prompt.id === draft.promptId) ? draft.promptId : "default"} onChange={e => setDraft({ ...draft, promptId: e.target.value === "default" ? undefined : e.target.value })}><option value="default">Use default prompt</option>{promptOptions.map(prompt => <option key={prompt.id} value={prompt.id}>{prompt.name}</option>)}</select></label>
          <label>Automatic failure<select aria-label="Automatic failure for this call" value={draft.autoFail === undefined ? "default" : String(draft.autoFail)} onChange={e => setDraft({ ...draft, autoFail: e.target.value === "default" ? undefined : e.target.value === "true" })}><option value="default">Default ({outcomeRules.autoFail ? `after ${outcomeRules.feedbackDays} days without feedback` : "disabled"})</option><option value="false">Never automatically fail this call</option><option value="true">Fail after {outcomeRules.feedbackDays} days without feedback</option></select></label>
          <label className="call-full-field">Notes & feedback<textarea aria-label="Notes & feedback" rows={2} maxLength={10000} placeholder="What happened? What should you prepare for the next round?" value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })}/></label>
        </div></details>
        <details ref={contextDetails} className="call-editor-section call-job-context"><summary><span>Job & resume context</span><small>{draft.jobDescription || draft.resumeText || draft.jobUrl ? "Added" : "Optional"}</small></summary><label>Job description<textarea aria-label="Job description" rows={3} maxLength={100000} value={draft.jobDescription || ""} placeholder="Uses the linked job's locally saved description by default." onChange={e => changeContext("jobDescription", e.target.value)}/></label><label>Job link<input type="url" pattern="https?://.*" maxLength={4000} value={draft.jobUrl || ""} onChange={e => changeContext("jobUrl", e.target.value)}/></label><label>Resume content (plain text)<textarea ref={resumeField} className="call-resume-text" aria-label="Resume content (plain text)" rows={6} maxLength={100000} value={draft.resumeText || ""} placeholder="Uses the job's generated resume or saved profile experience by default." onChange={e => changeContext("resumeText", e.target.value)}/></label></details>
      </fieldset>
      {error && <p role="alert" className="call-error">{error}</p>}
      <footer className="call-dialog-actions">
        {existing && <button type="button" className="call-danger-button" disabled={busy} onClick={() => { if (window.confirm("Delete this call from history and the calendar?")) void perform(() => onDelete(initial.id)); }}><Trash2 size={14}/>Delete call</button>}
        {existing && <button type="button" disabled={busy} onClick={() => onNext(initial)}>Next round</button>}
        <span/>
        <button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" disabled={busy || contextLoading || !candidates.length} className="primary">{busy ? "Saving..." : pastSchedule ? "Save past call" : "Save interview"}</button>
      </footer>
    </form>
    {clipboardRows && <CallDialog title="Fill from sheet row" subtitle="Check the detected fields. Only selected, nonempty values will replace form fields." onClose={() => setClipboardRows(null)} wide>
      <div className="call-dialog-body call-import-body">
        <p className="call-help">Detected from column contents and headers, including nonadjacent columns. Uncertain fields stay on Skip—check their mapping below. Your selected profile and interview date stay unchanged.</p>
        {clipboardRows.rows.length > 1 && <label>Copied row<select aria-label="Copied row" value={clipboardRow} onChange={e => { setClipboardRow(Number(e.target.value)); setImportError(""); }}>{clipboardRows.rows.map((row, i) => <option key={i} value={i}>Row {i + 1}: {row.slice(0, 3).map(cell => cell.text).join(" · ").slice(0, 120)}</option>)}</select></label>}
        <div className="call-import-columns">{clipboardRows.mapping.map((field, i) => <div className="call-import-column" key={i}>
          <div><small>{clipboardRows.headers[i] || `Column ${i + 1}`}</small><p title={clipboardRows.rows[clipboardRow][i]?.url || clipboardRows.rows[clipboardRow][i]?.text}>{clipboardRows.rows[clipboardRow][i]?.text || clipboardRows.rows[clipboardRow][i]?.url || "(empty)"}</p><small className="call-import-hint">{clipboardRows.hints[i]}</small></div>
          <select aria-label={`Map column ${i + 1}`} value={field} onChange={e => { const next = e.target.value as InterviewImportField; const changed = (index: number) => index === i || next !== "ignore" && clipboardRows.mapping[index] === next; setClipboardRows({ ...clipboardRows, mapping: clipboardRows.mapping.map((value, index) => index === i ? next : next !== "ignore" && value === next ? "ignore" : value), hints: clipboardRows.hints.map((hint, index) => changed(index) ? index === i ? "Your selection" : "Reassigned to another column" : hint) }); setImportError(""); }}>{Object.entries(interviewImportFields).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </div>)}</div>
        {importError && <p className="call-error" role="alert">{importError}</p>}
      </div>
      <footer className="call-dialog-actions"><button type="button" onClick={() => setClipboardRows(null)}>Cancel</button><button type="button" className="primary" onClick={applyClipboard}>Fill interview</button></footer>
    </CallDialog>}
  </CallDialog>;
}
