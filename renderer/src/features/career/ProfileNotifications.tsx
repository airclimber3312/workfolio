import { useEffect, useId, useMemo, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { CareerProfile } from "../../../../shared/career";
import {
  notificationEvents, notificationEventLabels, notificationProviders, notificationProviderLabels,
  notificationFieldGroups, notificationFieldValues, renderCareerNotification,
  type CareerNotifications, type CareerNotificationSettings, type NotificationEvent, type NotificationProvider,
} from "../../../../shared/careerNotifications";
import { useUnsavedSheet } from "./useUnsavedSheet";

type CredentialEdits = Partial<Record<NotificationProvider, string | null>>;
const setupLinks = {
  slack: "https://api.slack.com/messaging/webhooks",
  pumble: "https://pumble.com/help/integrations/add-pumble-apps/incoming-webhooks-for-pumble/",
};

export function ProfileNotifications({ profile }: { profile: CareerProfile }) {
  const [saved, setSaved] = useState<CareerNotificationSettings>();
  const [rules, setRules] = useState<CareerNotifications>();
  const [credentials, setCredentials] = useState<CredentialEdits>({});
  const [provider, selectProvider] = useState<NotificationProvider>("slack");
  const [loadedWebhook, setLoadedWebhook] = useState<{ provider: NotificationProvider; url: string | null }>();
  const [showWebhook, setShowWebhook] = useState(false);
  const webhookInputId = useId();
  const [expanded, setExpanded] = useState<NotificationEvent | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [testDrafts, setTestDrafts] = useState<Partial<Record<NotificationProvider, string>>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const fieldGroups = useMemo(() => expanded
    ? notificationFieldGroups(profile, expanded)
    : [], [expanded, profile]);
  const credentialChanges = Object.fromEntries(
    Object.entries(credentials).filter(([, value]) => value !== undefined && value !== ""),
  );
  const dirty = !!saved && (JSON.stringify(rules) !== JSON.stringify(saved.rules) || Object.keys(credentialChanges).length > 0);
  const connected = saved?.connected[provider] ?? false;
  const savedWebhook = loadedWebhook?.provider === provider ? loadedWebhook.url ?? undefined : undefined;
  useUnsavedSheet(dirty, "Discard unsaved notification settings?");

  useEffect(() => {
    let active = true;
    void window.desktop.careerNotifications(profile.id).then(value => {
      if (active) { setSaved(value); setRules(value.rules); }
    }, reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [profile.id]);

  useEffect(() => {
    if (!connected) return;
    let active = true;
    void window.desktop.careerNotificationWebhook(profile.id, provider).then(url => {
      if (active) setLoadedWebhook({ provider, url });
    }, reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [profile.id, provider, connected, saved]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setStatus("");
    try { await action(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  };
  if (!saved || !rules) return <section className="card">{error ? <p role="alert">{error}</p> : "Loading notification settings…"}</section>;
  const destination = rules[provider];
  const editDestination = (patch: Partial<typeof destination>) =>
    setRules(current => current && ({ ...current, [provider]: { ...current[provider], ...patch } }));
  const changeRule = (event: NotificationEvent, patch: Partial<typeof destination.links>) =>
    setRules(current => current && ({
      ...current, [provider]: { ...current[provider], [event]: { ...current[provider][event], ...patch } },
    }));
  const credential = credentials[provider];
  const pendingCredential = credentialChanges[provider];
  const webhookValue = credential === undefined ? savedWebhook ?? "" : credential ?? "";
  const revealLabel = showWebhook ? "Hide webhook URL" : "Show webhook URL";
  const label = notificationProviderLabels[provider];
  const hasUrl = pendingCredential === undefined ? connected : !!pendingCredential?.trim();
  const canTest = connected && pendingCredential === undefined;
  const testMessage = testDrafts[provider] ?? "Workfolio test notification for " + (profile.label || profile.name) + ".";
  const preview = (event: NotificationEvent) => renderCareerNotification(destination[event].message, {
    ...(event === "sheet" && notificationFieldValues(profile, event, undefined, "salary")),
    ...notificationFieldValues(profile, event),
    profile: profile.label || profile.name, profile_name: profile.name, event: notificationEventLabels[event],
    update: event === "profile" ? "Profile Info" : event === "links" ? "Adding job links from the clipboard" : "",
    sheet_url: profile.sheetId ? "https://docs.google.com/spreadsheets/d/" + profile.sheetId + "/edit" : "",
    count: "", job: "", company: "", jobs: "", date: "", job_url: "",
    resume_url: "", cover_letter_url: "", model: "", prompt: "", prompt_text: "", resume_template: "", cover_letter_template: "",
  });

  return <section className="card career-notifications">
    <h3>Notifications</h3>
    <p className="muted">Send this profile’s updates to Slack, Pumble, or both. Each incoming webhook points to a channel.</p>
    <nav className="career-notification-providers" aria-label="Messaging providers">
      {notificationProviders.map(item => <button key={item} type="button" aria-pressed={item === provider}
        className={item === provider ? "active" : ""} onClick={() => {
          setShowWebhook(false);
          if (item !== provider) setLoadedWebhook(undefined);
          selectProvider(item); setExpanded(null); setTestOpen(false);
        }}>
        {notificationProviderLabels[item]}
      </button>)}
    </nav>
    <div className="career-notification-destination">
      <div className="career-notification-heading">
        <h4>{label} destination</h4>
        <button type="button" onClick={() => void run(async () => {
          await window.desktop.careerOpenUrl(setupLinks[provider]);
        })}>Webhook setup guide</button>
      </div>
      <div className="career-notification-webhook">
        <label htmlFor={webhookInputId}>Incoming webhook URL</label>
        <div className="career-notification-webhook-input">
          <input id={webhookInputId} type={showWebhook ? "text" : "password"} autoComplete="off" spellCheck={false}
            aria-label={label + " incoming webhook URL"}
            value={webhookValue} disabled={busy}
            placeholder="Paste your incoming webhook URL"
            onChange={event => {
              const value = event.target.value;
              setCredentials(current => ({ ...current, [provider]: value === savedWebhook ? undefined : value }));
              if (!value) setShowWebhook(false);
            }} />
          {webhookValue && <button type="button" aria-label={revealLabel} title={revealLabel}
            aria-controls={webhookInputId} disabled={busy} onClick={() => setShowWebhook(!showWebhook)}>
            {showWebhook ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>}
        </div>
      </div>
      <div className="button-row">
        <label className="native-check"><input type="checkbox" checked={destination.enabled}
          disabled={busy || (!hasUrl && !destination.enabled)} onChange={event => editDestination({ enabled: event.target.checked })} />Enable {label} delivery</label>
        <button type="button" aria-expanded={testOpen} disabled={busy || !canTest} onClick={() => setTestOpen(!testOpen)}>
          {testOpen ? "Close test message" : "Test message…"}
        </button>
        {connected && credential !== null && <button type="button" disabled={busy} onClick={() => {
          setShowWebhook(false);
          setCredentials(current => ({ ...current, [provider]: null }));
          editDestination({ enabled: false });
        }}>Disconnect</button>}
        {credential === null && <span className="muted">Save to disconnect.</span>}
      </div>
      {testOpen && canTest && <div className="career-notification-editor">
        <label>Test message<textarea aria-label="Test message" rows={2} maxLength={10000} value={testMessage}
          disabled={busy} onChange={event => setTestDrafts(drafts => ({ ...drafts, [provider]: event.target.value }))} /></label>
        <div className="button-row">
          <button type="button" disabled={busy || !testMessage.trim()} onClick={() => void run(async () => {
            await window.desktop.careerTestNotification(profile.id, provider, testMessage);
            setStatus("Test message sent to " + label + ".");
          })}>Send test message</button>
        </div>
      </div>}
    </div>
    <div className="career-notification-events">
      {notificationEvents.map(event => <div className="career-notification-event" key={event}>
        <div className="career-notification-heading">
          <label className="native-check"><input type="checkbox" checked={destination[event].enabled}
            disabled={busy} onChange={change => changeRule(event, { enabled: change.target.checked })} />{notificationEventLabels[event]}</label>
          <button type="button" aria-expanded={expanded === event} onClick={() => setExpanded(expanded === event ? null : event)}>
            {expanded === event ? "Close editor" : "Edit message"}
          </button>
        </div>
        {expanded === event && <div className="career-notification-editor">
          <label>Message<textarea aria-label="Message" rows={5} maxLength={10000} value={destination[event].message}
            disabled={busy} onChange={change => changeRule(event, { message: change.target.value })} /></label>
          <label>Insert variable<select aria-label="Insert variable" value="" disabled={busy} onChange={change => {
            if (!change.target.value) return;
            const message = destination[event].message;
            changeRule(event, { message: (message + (message && !/\s$/.test(message) ? " " : "") + "{{" + change.target.value + "}}").slice(0, 10000) });
          }}>
            <option value="">Choose a variable…</option>
            {fieldGroups.map(group => <optgroup label={group.label} key={group.label}>
              {group.fields.map(field => <option key={field.key} value={field.key}>{field.label} ({"{{" + field.key + "}}"})</option>)}
            </optgroup>)}
          </select></label>
          <p className="muted">{event === "profile" ? "Uses selected Info fields and this profile’s Template fields." : "Uses saved inputs and values from this profile’s Template fields. Job values use the first job in a batch."}</p>
          <strong>Message preview</strong>
          <pre>{preview(event) || "No message text"}</pre>
          {event !== "profile" && <small>Job values appear when the notification is sent.</small>}
        </div>}
      </div>)}
    </div>
    <div className="button-row">
      <button type="button" className="primary" disabled={busy || !dirty} onClick={() => void run(async () => {
        const value = await window.desktop.careerSaveNotifications(profile.id, rules, credentialChanges);
        setShowWebhook(false);
        if (pendingCredential !== undefined)
          setLoadedWebhook(current => current?.provider === provider
            ? { provider, url: pendingCredential?.trim() ?? null }
            : current);
        setSaved(value); setRules(value.rules); setCredentials({}); setStatus("Notification settings saved.");
      })}>Save notification settings</button>
      {status && <span role="status">{status}</span>}
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
