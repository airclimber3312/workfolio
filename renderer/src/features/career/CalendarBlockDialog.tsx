import { useState } from "react";
import { calendarBlockRepeats, calendarBlockSchema, calendarBlockWeekday, calendarBlockWeekdays, type CalendarBlock } from "../../../../shared/careerCalendarBlocks";
import { callTimeToIso, zonedCallInput } from "../../../../shared/careerCallTime";
import type { CareerProfile } from "../../../../shared/career";
import { CallDialog, CallTimezoneOptions } from "./CallDialog";

type CalendarBlockProps = {
  initial: CalendarBlock;
  profiles: CareerProfile[];
  onSave: (value: CalendarBlock) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onClose: () => void;
};

export function CalendarBlockDialog(props: CalendarBlockProps) {
  const [busy, setBusy] = useState(false);
  return <CallDialog title={props.onDelete ? "Edit calendar block" : "Block calendar time"}
    subtitle={props.onDelete && props.initial.repeat !== "none" ? "Changes apply to the whole series." : undefined}
    busy={busy} onClose={props.onClose} wide>
    <CalendarBlockForm {...props} busy={busy} setBusy={setBusy}/>
  </CallDialog>;
}

export function CalendarBlockForm({ initial, profiles, onSave, onDelete, onClose, busy, setBusy }: CalendarBlockProps & {
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [time, setTime] = useState(() => zonedCallInput(initial.startsAt, initial.timezone));
  const [error, setError] = useState("");
  const apply = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      onClose();
    } catch (error) {
      setError((error as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ""));
    } finally {
      setBusy(false);
    }
  };
  const repeated = initial.repeat !== "none";
  const weekly = draft.repeat === "weekly" || draft.repeat === "biweekly";
  const weekdays = draft.repeatDays ?? [calendarBlockWeekday(time.slice(0, 10))];
  return <form className="call-editor-form" onSubmit={event => {
    event.preventDefault();
    void apply(async () => {
      const startsAt = callTimeToIso(time, draft.timezone, initial.startsAt);
      if (weekly && !weekdays.length) throw new Error("Choose at least one weekday.");
      const result = calendarBlockSchema.safeParse({ ...draft, startsAt, repeatDays: weekly ? weekdays : undefined, until: draft.repeat === "none" ? undefined : draft.until });
      if (!result.success) throw new Error(result.error.issues[0].message);
      await onSave(result.data);
    });
  }}>
    <fieldset className="call-editor-fields" disabled={busy}>
      <label>Title<input required maxLength={160} placeholder="Company call or focus time" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })}/></label>
      <label>Profile<select aria-label="Block profile" value={draft.profileId} onChange={event => setDraft({ ...draft, profileId: event.target.value })}>
        {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.label || profile.preferredName || profile.name}</option>)}
      </select></label>
      {weekly && <fieldset className="call-full-field call-repeat-days">
        <legend>Repeat on</legend>
        {calendarBlockWeekdays.map(([day, label]) => <label key={day}>
          <input type="checkbox" aria-label={label} checked={weekdays.includes(day)} onChange={event => {
            setDraft({ ...draft, repeatDays: event.target.checked ? [...weekdays, day] : weekdays.filter(value => value !== day) });
          }}/>{label.slice(0, 3)}
        </label>)}
      </fieldset>}
      <label>Starts at<input type="datetime-local" required value={time} onChange={event => setTime(event.target.value)}/></label>
      <label>Duration (min)<input type="number" required min={5} max={1440} value={draft.duration || ""} onChange={event => setDraft({ ...draft, duration: Number(event.target.value) })}/></label>
      <label>Timezone<select aria-label="Block timezone" value={draft.timezone} onChange={event => setDraft({ ...draft, timezone: event.target.value })}><CallTimezoneOptions/></select></label>
      <label>Repeat<select aria-label="Repeat block" value={draft.repeat} onChange={event => setDraft({ ...draft, repeat: event.target.value as CalendarBlock["repeat"] })}>
        {Object.entries(calendarBlockRepeats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {draft.repeat !== "none" && <label>Repeat until (optional)<input type="date" min={time.slice(0, 10)} value={draft.until || ""} onChange={event => setDraft({ ...draft, until: event.target.value || undefined })}/></label>}
      {error && <p className="call-full-field call-error" role="alert">{error}</p>}
    </fieldset>
    <footer className="call-dialog-actions">
      {onDelete && <button type="button" className="call-danger-button" disabled={busy} onClick={() => {
        if (window.confirm(repeated ? "Delete the entire block series?" : "Delete this calendar block?"))
          void apply(() => onDelete(initial.id));
      }}>{repeated ? "Delete series" : "Delete block"}</button>}
      <span/>
      <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? "Saving..." : "Save block"}</button>
    </footer>
  </form>;
}
