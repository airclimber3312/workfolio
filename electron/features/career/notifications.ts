import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  careerNotificationsSchema,
  notificationEventLabels,
  notificationEvents,
  notificationFieldValues,
  notificationProviderLabels,
  notificationProviders,
  renderCareerNotification,
  type CareerNotificationSettings,
  type CareerNotifications,
  type NotificationEvent,
  type NotificationProvider,
  type NotificationVariables,
} from "../../../shared/careerNotifications";
import type { CareerApplication, CareerProfile, CareerTemplate } from "../../../shared/career";
import { profileToday } from "../../../shared/careerWorkbook";
import type { CareerRepository } from "./repository";

type NotificationJob = Pick<CareerApplication, "title" | "company" | "url" | "date" | "resumeUrl" | "coverUrl">;
const key = (id: string) => "career-notifications:" + id;
const credentialKey = (id: string, provider: NotificationProvider) => key(id) + ":" + provider;
const credentialsSchema = z.object({
  slack: z.string().trim().max(2000).min(1).nullable().optional(),
  pumble: z.string().trim().max(2000).min(1).nullable().optional(),
}).strict();

export function notificationWebhook(provider: NotificationProvider, input: string) {
  const url = URL.parse(input);
  const validEndpoint = provider === "slack"
    ? url && ["hooks.slack.com", "hooks.slack-gov.com"].includes(url.hostname) &&
      /^\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url.pathname)
    : url && url.hostname === "api.pumble.com" &&
      /^\/workspaces\/[\w-]+\/incomingWebhooks\/postMessage\/[\w-]+$/.test(url.pathname);
  if (!url || !validEndpoint || url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash)
    throw new Error("Enter a valid " + notificationProviderLabels[provider] + " incoming webhook URL.");
  return url.href;
}

export function notificationDocumentVariables(profile: CareerProfile, templates: CareerTemplate[], model: string): NotificationVariables {
  const configured = profile.aiRequests?.documents;
  return {
    model,
    prompt: profile.tailoringPromptName || "Resume and cover letter prompt",
    prompt_text: configured ? (configured.systemPrompt === undefined
      ? [configured.instructions, configured.userPrompt, configured.responsePrompt]
      : [configured.systemPrompt, configured.userPrompt]).filter(Boolean).join("\n\n") : profile.tailoringPrompt,
    resume_template: templates.find(template => template.id === profile.defaultResumeTemplate)?.name,
    cover_letter_template: templates.find(template => template.id === profile.defaultCoverTemplate)?.name,
  };
}

export class CareerNotificationsService {
  private deliveries = new Map<string, Promise<boolean>>();
  private lastRequest = new Map<string, number>();
  constructor(
    private repo: CareerRepository,
    private report: (message: string) => void | Promise<void>,
    private request: typeof fetch = fetch,
  ) {}

  private rules(id: string): CareerNotifications {
    const row = this.repo.db.connection.prepare("SELECT data FROM career_settings WHERE key=?").get(key(id));
    return careerNotificationsSchema.parse(row ? JSON.parse(String(row.data)) : {});
  }
  read(id: string): CareerNotificationSettings {
    this.repo.profile(id);
    return {
      rules: this.rules(id),
      connected: { slack: this.repo.hasSecret(credentialKey(id, "slack")), pumble: this.repo.hasSecret(credentialKey(id, "pumble")) },
    };
  }
  savedWebhook(id: string, provider: NotificationProvider): string | null {
    this.repo.profile(id);
    return this.repo.secret(credentialKey(id, provider)) || null;
  }
  save(id: string, input: unknown, changes: unknown) {
    const current = this.read(id);
    const rules = careerNotificationsSchema.parse(input);
    const credentials = credentialsSchema.parse(changes ?? {});
    const persist = notificationProviders.map(provider => {
      const change = credentials[provider];
      const secret = credentialKey(id, provider);
      const connected = change === undefined ? current.connected[provider] : change !== null;
      if (rules[provider].enabled && !connected)
        throw new Error("Set a " + notificationProviderLabels[provider] + " webhook URL before enabling delivery.");
      if (rules[provider].enabled && notificationEvents.some(event => rules[provider][event].enabled && !rules[provider][event].message.trim()))
        throw new Error("Enter a message for each enabled " + notificationProviderLabels[provider] + " event.");
      if (change === null) return () => this.repo.removeSecret(secret);
      if (change) return this.repo.prepareSecretSave(secret, notificationWebhook(provider, change));
    });
    this.repo.db.transaction(() => {
      for (const write of persist) write?.();
      this.repo.db.connection.prepare(
        "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      ).run(key(id), JSON.stringify(rules));
    });
    return this.read(id);
  }
  async test(id: string, input: unknown, text: unknown) {
    const provider = z.enum(notificationProviders).parse(input);
    const message = z.string().max(10000).refine(value => !!value.trim(), "Enter a test message.").parse(text);
    const url = this.savedWebhook(id, provider);
    if (!url) throw new Error("Save a webhook URL before sending a test.");
    await this.send(provider, url, message);
  }
  publish(id: string, event: NotificationEvent, update: string, details: () => {
    jobs?: NotificationJob[];
    variables?: NotificationVariables;
    count?: number;
  } = () => ({})) {
    let profileLabel = id;
    try {
      const rules = this.rules(id);
      const enabled = notificationProviders.filter(provider => rules[provider].enabled && rules[provider][event].enabled);
      if (!enabled.length) return;
      const profile = this.repo.profile(id);
      profileLabel = profile.label || profile.name;
      const { jobs = [], variables, count = jobs.length } = details();
      const [first] = jobs;
      const values: NotificationVariables = {
        ...(event === "profile" ? notificationFieldValues(profile, event) : { "profile.name": profile.name }),
        profile: profileLabel, profile_name: profile.name, event: notificationEventLabels[event], update,
        count: String(count), job: first?.title, company: first?.company, job_url: first?.url,
        jobs: [...jobs.slice(0, 20).map(job => job.title + (job.company ? " — " + job.company : "")), ...(jobs.length > 20 ? ["… and " + (jobs.length - 20) + " more"] : [])].join("\n"),
        date: first?.date || profileToday(profile),
        sheet_url: profile.sheetId ? "https://docs.google.com/spreadsheets/d/" + profile.sheetId + "/edit" : "",
        resume_url: first?.resumeUrl, cover_letter_url: first?.coverUrl,
        ...variables,
      };
      for (const provider of enabled) {
        const label = notificationProviderLabels[provider] + " notification for " + profileLabel;
        try {
          const url = this.repo.secret(credentialKey(id, provider));
          if (!url) throw new Error("A webhook URL is needed. Reconnect this destination in the profile.");
          const message = renderCareerNotification(rules[provider][event].message, values);
          void this.send(provider, url, message, () => {
            const current = this.rules(id)[provider];
            return current.enabled && current[event].enabled && this.repo.secret(credentialKey(id, provider)) === url;
          }).then(
            sent => { if (sent) this.writeLog(label + " sent (" + notificationEventLabels[event] + ")."); },
            error => this.writeLog(label + " failed: " + error.message),
          );
        } catch (error) {
          this.writeLog(label + " failed: " + (error as Error).message);
        }
      }
    } catch {
      this.writeLog("Could not prepare notifications for " + profileLabel + ".");
    }
  }
  private writeLog(message: string) {
    void Promise.resolve().then(() => this.report(message)).catch(() => {});
  }
  private send(provider: NotificationProvider, value: string, message: string, stillEnabled?: () => boolean) {
    const url = notificationWebhook(provider, value);
    const characters = Array.from(message);
    if (!characters.length) throw new Error("The message is empty after replacing variables.");
    const text = characters.length <= 10000 ? message : characters.slice(0, 9999).join("") + "…";
    const queued = this.deliveries.get(url);
    const delivery = (queued?.catch(() => {}) ?? Promise.resolve()).then(async () => {
      const wait = (this.lastRequest.get(url) ?? 0) + 1050 - Date.now();
      if (wait > 0) await delay(wait, undefined, { ref: false });
      if (stillEnabled && !stillEnabled()) return false;
      this.lastRequest.set(url, Date.now());
      let response: Response;
      try {
        response = await this.request(url, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }),
        });
      } catch {
        throw new Error("Could not reach " + notificationProviderLabels[provider] + ".");
      }
      void response.body?.cancel().catch(() => {});
      if (!response.ok) throw new Error(notificationProviderLabels[provider] + " returned HTTP " + response.status + ".");
      return true;
    });
    this.deliveries.set(url, delivery);
    const cleanup = () => {
      if (this.deliveries.get(url) !== delivery) return;
      this.deliveries.delete(url);
      const last = this.lastRequest.get(url);
      if (last !== undefined) void delay(1050, undefined, { ref: false }).then(() => {
        if (this.lastRequest.get(url) === last) this.lastRequest.delete(url);
      });
    };
    void delivery.then(cleanup, cleanup);
    return delivery;
  }
}
