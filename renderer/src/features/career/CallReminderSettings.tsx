import { useRef, useState } from "react";
import { Check, Copy, Play, Plus, Trash2 } from "lucide-react";
import { defaultInterviewPrompt, getInterviewPrompts, interviewPromptVariables, type CallReminderSettings, type InterviewPrompt } from "../../../../shared/careerCallReminders";
import { CallDialog } from "./CallDialogs";
import type { CallOutcomeRules } from "../../../../shared/careerCallOutcomes";

export function CallRemindersDialog({ initial, onSave, onClose }: {
  initial: CallReminderSettings; onSave: (value: CallReminderSettings) => Promise<void>; onClose: () => void;
}) {
  const [value, setValue] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async (test: boolean) => {
    setBusy(true); setError("");
    try { await onSave(value); if (test) await window.desktop.careerPreviewCallReminder(); else onClose(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <CallDialog title="Reminders" subtitle="Choose when your desktop interview popup appears." busy={busy} onClose={onClose}>
    <div className="call-dialog-body"><fieldset className="call-reminder-fields" disabled={busy}>
      <label className="call-inline-check"><input type="checkbox" checked={value.enabled} onChange={e => setValue({ ...value, enabled: e.target.checked })}/><span>Show interview reminders<small>Always on top, including when Workfolio is in the tray.</small></span></label>
      <label className="call-reminder-lead">Minutes before the interview<input type="number" min={0} max={10080} value={value.minutesBefore} onChange={e => setValue({ ...value, minutesBefore: Number(e.target.value) })}/></label>
      <div className="call-reminder-default"><span>Default: 10 minutes before</span>{value.minutesBefore !== 10 && <button type="button" onClick={() => setValue({ ...value, minutesBefore: 10 })}>Use 10 minutes</button>}</div>
      <p className="call-help">Override timing per interview. Keep Workfolio running for desktop alerts. Manage preparation prompts in Settings → Prompt library.</p>
    </fieldset>{error && <p className="call-error" role="alert">{error}</p>}</div>
    <footer className="call-dialog-actions"><button type="button" disabled={busy} onClick={() => void save(true)}><Play size={14}/>Save & test popup</button><span/><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => void save(false)}><Check size={14}/>Save reminders</button></footer>
  </CallDialog>;
}

export function CallOutcomeRulesDialog({ initial, onSave, onClose }: {
  initial: CallOutcomeRules; onSave: (value: CallOutcomeRules) => Promise<void>; onClose: () => void;
}) {
  const [value, setValue] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await onSave(value); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <CallDialog title="Outcome rules" subtitle="Control how interviews progress after their scheduled time." busy={busy} onClose={onClose}>
    <div className="call-dialog-body"><fieldset className="call-reminder-fields" disabled={busy}>
      <label className="call-inline-check"><input type="checkbox" checked={value.awaitFeedbackAfterEnd} onChange={e => setValue({ ...value, awaitFeedbackAfterEnd: e.target.checked })}/><span>Mark interviews as awaiting feedback when their start time passes</span></label>
      <label className="call-inline-check"><input type="checkbox" checked={value.autoFail} onChange={e => setValue({ ...value, autoFail: e.target.checked })}/><span>Automatically fail calls with no feedback</span></label>
      <label className="call-reminder-lead">Wait after the interview (days)<input type="number" min={1} max={365} value={value.feedbackDays} onChange={e => setValue({ ...value, feedbackDays: Number(e.target.value) })}/></label>
      <p className="call-help">Only scheduled and awaiting-feedback calls are updated. Override automatic failure per call. Rules catch up when Workfolio reopens.</p>
    </fieldset>{error && <p className="call-error" role="alert">{error}</p>}</div>
    <footer className="call-dialog-actions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => void save()}><Check size={14}/>Save rules</button></footer>
  </CallDialog>;
}

export function CallPromptLibraryDialog({ initial, onSave, onClose }: {
  initial: CallReminderSettings; onSave: (value: CallReminderSettings) => Promise<void>; onClose: () => void;
}) {
  const library = getInterviewPrompts(initial);
  const [value, setValue] = useState<CallReminderSettings>(() => ({ ...initial, prompts: library, defaultPromptId: initial.defaultPromptId || library[0].id }));
  const [selectedId, setSelectedId] = useState(initial.defaultPromptId || library[0].id);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const active = value.prompts.find(prompt => prompt.id === selectedId) || value.prompts[0];
  const updatePrompt = (patch: Partial<InterviewPrompt>) => setValue(previous => ({ ...previous, prompts: previous.prompts.map(prompt => prompt.id === active.id ? { ...prompt, ...patch } : prompt) }));
  const save = async (test: boolean) => {
    setBusy(true); setError("");
    try {
      const defaultPrompt = value.prompts.find(prompt => prompt.id === value.defaultPromptId) || value.prompts[0];
      await onSave({ ...value, defaultPromptId: defaultPrompt.id, promptTemplate: defaultPrompt.template });
      if (test) await window.desktop.careerPreviewCallReminder(active.id);
      else onClose();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const insert = (name: string) => {
    const field = editor.current;
    const start = field?.selectionStart ?? active.template.length, end = field?.selectionEnd ?? start;
    const text = `{{${name}}}`;
    updatePrompt({ template: active.template.slice(0, start) + text + active.template.slice(end) });
    requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(start + text.length, start + text.length); });
  };
  const add = (duplicate: boolean) => {
    const prompt = { id: crypto.randomUUID(), name: duplicate ? (active.name + " copy").slice(0, 80) : "New prompt", template: duplicate ? active.template : "" };
    setValue({ ...value, prompts: [...value.prompts, prompt] }); setSelectedId(prompt.id);
  };
  const remove = () => {
    if (!window.confirm(`Delete prompt "${active.name}"? Interviews using it will use the default prompt.`)) return;
    const prompts = value.prompts.filter(prompt => prompt.id !== active.id);
    setValue({ ...value, prompts, defaultPromptId: value.defaultPromptId === active.id ? prompts[0].id : value.defaultPromptId }); setSelectedId(prompts[0].id);
  };
  return <CallDialog title="Prompt library" subtitle="Create reusable prompts and choose the default for interviews." busy={busy} onClose={onClose} wide>
    <div className="call-dialog-body">
      <fieldset className="call-reminder-fields" disabled={busy}>
        <div className="call-prompt-library"><select aria-label="Prompt to edit" value={active.id} onChange={e => setSelectedId(e.target.value)}>{value.prompts.map(prompt => <option value={prompt.id} key={prompt.id}>{prompt.name}{value.defaultPromptId === prompt.id ? " (default)" : ""}</option>)}</select><button type="button" disabled={value.prompts.length >= 30} onClick={() => add(false)}><Plus size={13}/>Add</button><button type="button" disabled={value.prompts.length >= 30} onClick={() => add(true)}><Copy size={13}/>Duplicate</button></div>
        <div className="call-prompt-name"><label>Prompt name<input maxLength={80} value={active.name} onChange={e => updatePrompt({ name: e.target.value })}/></label><button type="button" aria-pressed={value.defaultPromptId === active.id} onClick={() => setValue({ ...value, defaultPromptId: active.id })}><Check size={13}/>{value.defaultPromptId === active.id ? "Default prompt" : "Set as default"}</button><button type="button" className="call-danger-button" disabled={value.prompts.length === 1} onClick={remove} aria-label="Delete prompt"><Trash2 size={14}/></button></div>
        <div className="call-prompt-heading"><label htmlFor="call-reminder-template">Prompt template</label><button type="button" onClick={() => updatePrompt({ template: defaultInterviewPrompt })}>Use provided template</button></div>
        <textarea id="call-reminder-template" className="call-prompt-template" ref={editor} rows={7} maxLength={100000} value={active.template} onChange={e => updatePrompt({ template: e.target.value })}/>
        <details className="call-variable-reference"><summary>Available variables ({interviewPromptVariables.length})</summary><div className="call-prompt-heading"><span>Click a variable to insert it</span><small>Use double braces: {'{{variableName}}'}</small></div>
        <div className="call-prompt-variables" aria-label="Insert prompt variable">{interviewPromptVariables.map(name => <button type="button" key={name} onClick={() => insert(name)}>{`{{${name}}}`}</button>)}</div>
        <p className="call-help">Resume uses your interview override, the linked job's generated resume, or saved profile experience. Paste a JD when adding interviews manually. Missing values stay as placeholders. Choose a prompt per interview, or switch prompts in the popup.</p>
        </details>
      </fieldset>
      {error && <p className="call-error" role="alert">{error}</p>}
    </div>
    <footer className="call-dialog-actions"><button type="button" disabled={busy || value.prompts.some(prompt => !prompt.name.trim())} onClick={() => void save(true)}><Play size={14}/>Save & test prompt</button><span/><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={busy || value.prompts.some(prompt => !prompt.name.trim())} onClick={() => void save(false)}><Check size={14}/>Save prompts</button></footer>
  </CallDialog>;
}
