import { callCalendarSchema, callCalendarPreferencesSchema, callSchema } from "../../../shared/careerCalls";
import { callReminderSettingsSchema } from "../../../shared/careerCallReminders";
import { interviewJobContext, interviewReminderPayload } from "./reminderData";
import { applyCallOutcomeRules, callOutcomeRulesSchema, passPreviousCallRounds } from "../../../shared/careerCallOutcomes";
import { GenerationSheetProtection } from "./sheetProtection";
import { careerWorkspacePreferencesSchema } from "../../../shared/careerWorkspacePreferences";
import { careerReadiness, assertProfileWritable, profileReadOnly } from "../../../shared/careerReadiness";
import { aiRequestSettings, selectedAiInputs } from "../../../shared/careerAIRequest";
import { fieldSheetValue, getProfileFields, normalizeInfoLabel } from "../../../shared/careerProfileFields";
import { profileTimezoneForSheet } from "../../../shared/careerTimezones";
import { careerJobPreferencesSchema } from "../../../shared/careerJobPreferences";
import { careerResponseLogger } from "./responseLog";
import {
  defaultUrlCleanerRules,
  cleanJobUrl,
} from "../../../shared/careerUrlCleaner";
import { careerSheetTemplateUrl } from "../../../shared/careerSheetTemplate";
import { uniqueCompanies } from "../../../shared/careerCompanies";
import { emitCareerLog } from "./workerHost";
import { profileTemplateValues } from "../../../shared/careerTemplateData";
import { selectedProfileTemplates } from "../../../shared/careerJson";
import {
  isCareerNotValid,
  CareerNotValidError,
  generationControl,
} from "./generationControl";
import { birthdayForSheet, ssnLastFour } from "../../../shared/careerIdentity";
import { fileURLToPath } from "node:url";
import {
  saveProfilePdf,
  saveProfileHtml,
  profilePdfLocation,
  validateOutputFolder,
} from "./localOutput";
import type { BrowserWindow } from "electron";
import {
  careerDialog as dialog,
  careerShell as shell,
  readCareerClipboard,
  writeCareerClipboard,
} from "./workerHost";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  profileSchema,
  profileStates,
  defaultResumeTypes,
  applyStatuses,
  careerProgress,
  applicationSchema,
  privateSchema,
  type CareerApplication,
  type CareerProfile,
  type SheetActionResult,
} from "../../../shared/career";
import { jobRuleReasons, isHttpsJobLink } from "../../../shared/careerRules";
import { CareerRepository, strongPassword } from "./repository";
import { CareerGoogle } from "./google";
import { NativeCareerSheets } from "./nativeSheets";
import { serviceCredentials } from "./serviceAccount";
import { registerCareerBatch } from "./batch";
import {
  generateCareer,
  generateSalary,
  poeModels,
  professionalData,
} from "./poe";
import { renderDocument, printDocument, sanitizeDocument } from "./documents";
import { ProfileDocuments, profileDocumentFilename } from "./profileDocuments";
import { normalizeLinkedinHtml } from "./linkedinImport";
import { normalizeTemplate } from "./templateImport";
import { applicationRow, serializeTsv } from "./tabular";
import {
  visibleLogHeaders,
  profileToday,
} from "../../../shared/careerWorkbook";
import type { WorkspaceDatabase } from "../../infrastructure/database";
type Handle = (channel: string, callback: (...args: any[]) => unknown) => void;
const uuid = z.string().uuid(),
  ids = z.array(uuid).min(1).max(500),
  rowsSchema = z
    .array(
      z
        .array(
          z.preprocess(
            (value) => (value == null ? "" : value),
            z.string().max(100000),
          ),
        )
        .max(6),
    )
    .max(50000);

/** Reconcile default synced fields on legacy saves, even without value edits. */
function defaultInfoRows(profile: CareerProfile, rows: string[][]) {
  const result = rows.map(row => [...row]);
  for (const key of ["citizenship", "ethnicity", "county"] as const) {
    const field = getProfileFields(profile).find(f => f.key === key);
    if (!field?.sync) continue;
    const labels = [field.sheetLabel || field.label, ...field.aliases].map(normalizeInfoLabel);
    const matches = result.filter(row => labels.includes(normalizeInfoLabel(row[0])));
    if (matches.length) for (const row of matches) row[1] = profile[key];
    else result.push([field.sheetLabel || field.label, profile[key]]);
  }
  return result;
}

export function registerCareer(
  registerHandle: Handle,
  db: WorkspaceDatabase,
  window: () => BrowserWindow,
  emitLog: (
    message: string,
    level?: "normal" | "debug",
  ) => void | Promise<void> = emitCareerLog,
) {
  const debug = (message: string) => {
    if (!(db.settings() as { debug?: boolean } | undefined)?.debug) return;
    try {
      void Promise.resolve(emitLog(message, "debug")).catch(() => {});
    } catch {
      /* Diagnostics cannot interrupt work. */
    }
  };
  const repo = new CareerRepository(db),
    google = new CareerGoogle(repo, debug),
    sheets = new NativeCareerSheets(repo, google, { report: emitLog, debug }),
    busy = new Set<string>();
  const writeChannels = new Set([
    "career:profile:save", "career:profile:delete", "career:shared-lists:sync",
    "career:profile-documents:rename", "career:profile-documents:remove", "career:profile-documents:import", "career:linkedin:import",
    "career:info:write", "career:blacklist:write", "career:sheet:removeRed", "career:sheet:removeNotValid",
    "career:application:save", "career:generate", "career:drive:upload", "career:html", "career:template:delete",
    "career:copy-workflow:save", "career:links:sortStack", "career:generated:clear", "career:urls:clean",
    "career:batch:start", "career:batch:import", "career:batch:remove", "career:sheets:refresh",
  ]);
  const handle: Handle = (channel, callback) => registerHandle(channel, (...args) => {
    if (writeChannels.has(channel) || (channel === "career:sheet" && args[1] === "pull") ||
        (channel === "career:tab:refresh" && args[1] === "Links")) {
      let target = channel === "career:profile:save" ? args[0]?.id :
        channel === "career:application:save" ? args[0]?.profileId :
        channel === "career:batch:start" ? args[1] :
        channel === "career:drive:upload" ? repo.document(uuid.parse(args[0])).profileId : args[0];
      if (target !== undefined) for (const id of Array.isArray(target) ? target : [target]) {
        const key = uuid.parse(id);
        const profile = channel === "career:profile:save"
          ? repo.profiles().find(p => p.id === key) || profileSchema.parse(args[0])
          : repo.profile(key);
        assertProfileWritable(profile);
        if (channel === "career:profile:save" && args[0]?.status !== undefined && args[0].status !== profile.status)
          throw new Error("Change profile status using the profile header, then refresh before saving other changes.");
      }
    }
    return callback(...args);
  });
  const profileDocuments = new ProfileDocuments(repo);
  const protections = new GenerationSheetProtection(repo, google);
  const responseLogger = careerResponseLogger(repo, emitLog);
  // Discard credentials and configuration for the removed Google-user flow.
  db.transaction(() => {
    db.connection
      .prepare(
        "DELETE FROM career_secrets WHERE key LIKE 'google:%' OR key='google-client-secret'",
      )
      .run();
    repo.saveConfig(repo.config());
  });
  db.transaction(() => {
    if (
      !db.connection
        .prepare(
          "SELECT 1 FROM career_settings WHERE key='apply-status-catalog-v2'",
        )
        .get()
    ) {
      const clean = (values: string[]) =>
        values.filter(
          (v) =>
            !careerProgress.some(
              (stage) => stage.toLowerCase() === v.toLowerCase(),
            ),
        );
      for (const p of repo.profiles())
        repo.saveProfile({
          ...p,
          applyStatusOptions: clean(p.applyStatusOptions),
        });
      const row = db.connection
        .prepare("SELECT data FROM career_settings WHERE key='choice-catalog'")
        .get();
      if (row) {
        const catalog = JSON.parse(String(row.data));
        catalog.applyStatuses = clean(catalog.applyStatuses || []);
        db.connection
          .prepare(
            "UPDATE career_settings SET data=? WHERE key='choice-catalog'",
          )
          .run(JSON.stringify(catalog));
      }
      db.connection
        .prepare(
          "INSERT INTO career_settings(key,data) VALUES('apply-status-catalog-v2','true')",
        )
        .run();
    }
  });
  const workspacePreferences = () => {
    const row = db.connection
      .prepare(
        "SELECT data FROM career_settings WHERE key='workspace:preferences'",
      )
      .get();
    return careerWorkspacePreferencesSchema.parse(
      row ? JSON.parse(String(row.data)) : {},
    );
  };
  const readCallCalendar = () => callCalendarSchema.parse(JSON.parse(String(db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get()?.data || "{}")));
  const writeCallCalendar = (value: unknown) => db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(JSON.stringify(callCalendarSchema.parse(value)));
  const maintainCallCalendar = () => db.transaction(() => {
    const data = readCallCalendar();
    let stacksUpdated = false;
    const stacks = new Map<string, string>();
    for (const call of data.calls) {
      if (call.resumeStack !== undefined || !call.applicationId) continue;
      const key = `${call.profileId}:${call.applicationId}`;
      if (!stacks.has(key)) {
        try { stacks.set(key, repo.application(call.profileId, call.applicationId).stack); }
        catch { stacks.set(key, ""); }
      }
      if (stacks.get(key)) { call.resumeStack = stacks.get(key); stacksUpdated = true; }
    }
    const next = applyCallOutcomeRules(data, Date.now());
    if (next !== data || stacksUpdated) writeCallCalendar(next);
    return next;
  });
  handle("career:calls:read", () => maintainCallCalendar());
  handle("career:calls:job-context", (profile, application) => interviewJobContext(repo, uuid.parse(profile), uuid.parse(application)));
  handle("career:calls:settings", input => db.transaction(() => {
    const value = z.object({ reminders: callReminderSettingsSchema, outcomeRules: callOutcomeRulesSchema }).strict().parse(input);
    writeCallCalendar({ ...readCallCalendar(), ...value });
  }));
  handle("career:calls:reminder-snapshot", () => {
    const data = maintainCallCalendar(), now = Date.now();
    return { settings: data.reminders, calls: data.calls.filter(call => Date.parse(call.startsAt) >= now - 86400000 && Date.parse(call.startsAt) <= now + 7 * 86400000) };
  });
  handle("career:calls:reminder-payload", value => interviewReminderPayload(readCallCalendar(), repo, value === undefined ? undefined : uuid.parse(value)));
  handle("career:calls:reminder-settings", input => db.transaction(() => {
    const reminders = callReminderSettingsSchema.parse(input);
    writeCallCalendar({ ...readCallCalendar(), reminders });
  }));
  handle("career:calls:outcome-rules", input => db.transaction(() => {
    const outcomeRules = callOutcomeRulesSchema.parse(input);
    writeCallCalendar({ ...readCallCalendar(), outcomeRules });
  }));
  handle("career:calls:preferences", input => db.transaction(() => {
    const preferences = callCalendarPreferencesSchema.parse(input);
    writeCallCalendar({ ...readCallCalendar(), preferences });
  }));
  handle("career:calls:save", input => db.transaction(() => {
    const call = callSchema.parse(input);
    const data = readCallCalendar();
    const existing = data.calls.find(c => c.id === call.id);
    if (existing?.applicationId && existing.profileId !== call.profileId) throw new Error("The profile is set by the linked job. Only manually added interviews can move to another profile.");
    const careerProfile = repo.profiles().find(profile => profile.id === call.profileId);
    if (!careerProfile) {
      if (call.applicationId) throw new Error("Choose the career profile that owns this job.");
      let guest = data.guestProfiles.find(profile => profile.id === call.profileId);
      if (!guest && call.profileName) {
        guest = data.guestProfiles.find(profile => profile.name.toLocaleLowerCase() === call.profileName!.toLocaleLowerCase());
        if (!guest) { guest = { id: call.profileId, name: call.profileName }; data.guestProfiles.push(guest); }
      }
      if (!guest) throw new Error("Choose a profile or enter a profile name.");
      call.profileId = guest.id; call.profileName = guest.name;
    } else delete call.profileName;
    if (call.outcome === "Scheduled" && Date.parse(call.startsAt) < Date.now()) call.outcome = "Awaiting feedback";
    if (call.outcome !== "Failed") delete call.autoFailed;
    if (call.applicationId && (!call.jobDescription || !call.jobUrl)) {
      try {
        const job = repo.application(call.profileId, call.applicationId);
        call.jobDescription ||= job.description;
        if (job.url.length <= 4000 && /^https?:\/\//i.test(job.url) && z.string().url().safeParse(job.url).success) call.jobUrl ||= job.url;
      } catch { /* The call remains editable after its original job is removed. */ }
    }
    if (call.applicationId && (!call.resumeText || !call.resumeUrl || !call.salaryExpectation || call.resumeStack === undefined)) {
      const context = interviewJobContext(repo, call.profileId, call.applicationId);
      call.resumeText ||= context.resumeText; call.resumeUrl ||= context.resumeUrl; call.salaryExpectation ||= context.salaryExpectation;
      call.resumeStack ??= context.resumeStack;
    }
    const previousRounds = existing ? data.calls : passPreviousCallRounds(data.calls, call);
    writeCallCalendar({...data, calls: [...previousRounds.filter(c => c.id !== call.id), call]});
  }));
  handle("career:calls:delete", input => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    writeCallCalendar({...data, calls: data.calls.filter(c => c.id !== id)});
  }));
  handle("career:calls:delete-many", input => db.transaction(() => {
    const ids = new Set(z.array(uuid).min(1).max(50000).parse(input));
    const data = readCallCalendar();
    const calls = data.calls.filter(call => !ids.has(call.id));
    writeCallCalendar({ ...data, calls });
    return data.calls.length - calls.length;
  }));
  handle("career:calls:delete-profile", input => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    if (repo.profiles().some(profile => profile.id === id) || !data.guestProfiles.some(profile => profile.id === id)) throw new Error("Only calendar-only profiles can be deleted here.");
    const calls = data.calls.filter(call => call.profileId !== id);
    const colors = { ...data.colors }; delete colors[id];
    writeCallCalendar({ ...data, calls, colors, guestProfiles: data.guestProfiles.filter(profile => profile.id !== id) });
    return data.calls.length - calls.length;
  }));
  handle("career:calls:color", (input, value) => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    if (!data.guestProfiles.some(profile => profile.id === id)) repo.profile(id);
    const color = z.string().regex(/^#[0-9a-f]{6}$/i).parse(value);
    writeCallCalendar({...data, colors: {...data.colors, [id]: color}});
  }));
  handle("career:workspace:preferences:save", (value) => {
    const patch = careerWorkspacePreferencesSchema
      .partial()
      .strict()
      .parse(value);
    if (patch.selectedProfiles)
      patch.selectedProfiles = [...new Set(patch.selectedProfiles)];
    return db.transaction(() => {
      const next = careerWorkspacePreferencesSchema.parse({
        ...workspacePreferences(),
        ...patch,
      });
      db.connection
        .prepare(
          "INSERT INTO career_settings(key,data) VALUES('workspace:preferences',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
        )
        .run(JSON.stringify(next));
      return next;
    });
  });
  const config = () => ({
    ...repo.config(),
    workspace: workspacePreferences(),
    syncOnDateChange:
      db.connection
        .prepare(
          "SELECT data FROM career_settings WHERE key='date-sync:on-change'",
        )
        .get()?.data !== "false",
    batchAutoWorkflowAfterCopy:
      db.connection
        .prepare(
          "SELECT data FROM career_settings WHERE key='copy-workflow:batch'",
        )
        .get()?.data === "true",
    poeConfigured: repo.hasSecret("poe"),
    serviceAccountEmail: repo.hasSecret("google-service-account")
      ? JSON.parse(repo.secret("google-service-account")).client_email
      : "",
  });
  const unlocked = (id: string) => {
    assertProfileWritable(repo.profile(id));
    if (busy.has(id))
      throw new Error(
        "This profile already has a Google Sheets operation in progress.",
      );
  };
  const queues = new Map<string, Promise<void>>(),
    pendingReads = new Map<string, Promise<string[][]>>();
  function locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = queues.get(id) || Promise.resolve();
    busy.add(id);
    const result = previous.catch(() => {}).then(fn),
      finished = result.then(
        () => {},
        () => {},
      );
    queues.set(id, finished);
    void finished.then(() => {
      if (queues.get(id) === finished) {
        queues.delete(id);
        busy.delete(id);
      }
    });
    return result;
  }
  function editorRead(
    id: string,
    kind: string,
    fn: () => Promise<string[][]>,
    independent = false,
  ) {
    const key = id + ":" + kind,
      existing = pendingReads.get(key);
    if (existing) return existing;
    const result = independent ? fn() : locked(id, fn);
    pendingReads.set(key, result);
    const clear = () => {
      if (pendingReads.get(key) === result) pendingReads.delete(key);
    };
    void result.then(clear, clear);
    return result;
  }
  async function many(
    value: unknown,
    action: (id: string) => Promise<string>,
  ): Promise<SheetActionResult[]> {
    const results: SheetActionResult[] = [];
    for (const id of [...new Set(ids.parse(value))]) {
      repo.profile(id);
      try {
        const message = await locked(id, () => action(id));
        results.push({ profileId: id, message });
      } catch (error) {
        const message = (error as Error).message;
        repo.saveProfile({
          ...repo.profile(id),
          syncError: message.slice(0, 500),
        });
        results.push({ profileId: id, message, error: message });
      }
    }
    return results;
  }
  function choices() {
    const saved = db.connection
      .prepare("SELECT data FROM career_settings WHERE key='choice-catalog'")
      .get();
    if (saved) return JSON.parse(String(saved.data));
    return {
      resumeTypes: [
        ...new Set([
          ...defaultResumeTypes,
          ...repo.profiles().flatMap((p) => p.resumeTypes),
        ]),
      ],
      applyStatuses: [
        ...new Set([
          ...applyStatuses,
          ...repo.profiles().flatMap((p) => p.applyStatusOptions),
        ]),
      ],
    };
  }
  handle("career:clipboard:read", async () => {
    return readCareerClipboard();
  });
  handle("career:sheet-template:open", () =>
    shell.openExternal(careerSheetTemplateUrl),
  );
  handle("career:date-sync:save", (value) => {
    const enabled = z.boolean().parse(value);
    db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('date-sync:on-change',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(enabled));
    return enabled;
  });
  handle("career:choices:save", (value) => {
    const list = z.array(z.string().trim().min(1).max(500)).max(500);
    const parsed = z
      .object({ resumeTypes: list, applyStatuses: list })
      .parse(value);
    db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('choice-catalog',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(parsed));
    return parsed;
  });
  handle("career:tab:refresh", (value, tab) => {
    const id = uuid.parse(value),
      kind = z.enum(["Overview", "Blacklist", "Info", "Links"]).parse(tab);
    return kind === "Overview" || kind === "Blacklist"
      ? sheets.refreshTab(id, kind)
      : locked(id, () => sheets.refreshTab(id, kind));
  });
  handle("career:formatting:refresh", (value, copiedJobs) => {
    const id = uuid.parse(value);
    const selected = z.array(uuid).max(50000).parse(copiedJobs);
    return locked(id, () => sheets.refreshFormatting(id, selected));
  });
  handle("career:date:sync", (value, date, options) =>
    locked(uuid.parse(value), () =>
      sheets.syncDate(
        uuid.parse(value),
        z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .parse(date),
        z
          .object({ ifChanged: z.boolean().optional() })
          .optional()
          .parse(options)?.ifChanged,
      ),
    ),
  );
  handle("career:overview:read", (value) =>
    sheets.readOverview(uuid.parse(value)),
  );
  handle("career:jobs:search", (value, query, offset) => {
    const id = uuid.parse(value);
    const term = z.string().trim().min(2).max(200).parse(query);
    const start = z.number().int().min(0).max(1000000).default(0).parse(offset);
    return locked(id, () => sheets.searchJobs(id, term, start));
  });
  handle("career:snapshot", (value, optionsValue) => {
    const options = z
      .object({ includeApplications: z.boolean().optional() })
      .optional()
      .parse(optionsValue);
    const id = value === undefined ? undefined : uuid.parse(value);
    const profiles = repo.profiles();
    const currentConfig = config();
    // Read only template identity metadata; never send every profile's HTML to the renderer.
    const templateIds = db.connection.prepare(
      "SELECT id, profile_id AS profileId, json_extract(data,'$.kind') AS kind FROM career_templates",
    ).all() as unknown as { id: string; profileId: string; kind: string }[];
    return {
      profiles,
      applications:
        id && options?.includeApplications !== false
          ? sheets.applications(id, true)
          : [],
      documents: [],
      templates: id ? repo.templates(id) : [],
      googleConnected: id ? google.connected(id) : false,
      config: { ...currentConfig, dataWarnings: id ? { [id]: repo.profileDataWarnings(id) } : {}, choices: choices(), readiness: Object.fromEntries(profiles.map(p => [p.id, careerReadiness(p, {
        poeConfigured: currentConfig.poeConfigured,
        serviceAccountConfigured: !!currentConfig.serviceAccountEmail,
        model: currentConfig.model,
      }, templateIds)])) },
      sheet: id ? sheets.summary(id) : undefined,
    };
  });
  const sharedSetupKey = (id: string) => "shared-lists:pending:" + id;
  const syncSharedLists = async (id: string) => {
    const pending = db.connection
      .prepare("SELECT 1 FROM career_settings WHERE key=?")
      .get(sharedSetupKey(id));
    await sheets.writeCommon(
      id,
      repo.globalBlacklist(),
      repo.commonTemporaryBlacklist() ?? [],
    );
    db.connection
      .prepare("DELETE FROM career_settings WHERE key=?")
      .run(sharedSetupKey(id));
    if (pending) repo.saveProfile({ ...repo.profile(id), syncError: "" });
  };
  handle("career:shared-lists:sync", (value) => {
    const id = uuid.parse(value);
    repo.profile(id);
    if (
      batch.active(id) ||
      [...directGenerations].some((key) => key.startsWith(id + ":"))
    )
      throw new Error(
        "Wait for this profile's generation to finish before syncing shared lists.",
      );
    return locked(id, () => syncSharedLists(id));
  });
  handle("career:profile:status", (value, statusValue) => {
    const id = uuid.parse(value), status = z.enum(profileStates).parse(statusValue);
    if (busy.has(id) || batch.active(id) || batch.generationProfiles().includes(id) || [...directGenerations].some(key => key.startsWith(id + ":")))
      throw new Error("Wait for this profile's operations and generation to finish before changing its status.");
    return repo.saveProfile({ ...repo.profile(id), status });
  });
  handle("career:profile:save", async (value, privateValue) => {
    const secret =
      privateValue === undefined
        ? undefined
        : privateSchema.parse(privateValue);
    const p = profileSchema.parse(value);
    if(p.fieldDefinitions&&!p.aiRequests)p.aiRequests=aiRequestSettings(p);
    if (!p.sheetId)
      throw new Error("Each profile requires a native Google Sheet URL.");
    if (
      repo
        .profiles()
        .some((other) => other.id !== p.id && other.sheetId === p.sheetId)
    )
      throw new Error(
        "This Google Sheet is already linked to another profile.",
      );
    if (p.outputFolder && !path.isAbsolute(p.outputFolder))
      throw new Error("Select an absolute local output folder.");
    return locked(p.id, async () => {
      const old = repo.profiles().find((row) => row.id === p.id);
      if (old) {
        p.profileDocuments = old.profileDocuments;
        p.linkedinHtml = old.linkedinHtml;
      }
      if (old && old.sheetId === p.sheetId && p.fieldDefinitions) {
        const previousPrivate=repo.privateProfile(p.id),nextPrivate=secret||previousPrivate;
        const syncValues=(profile:typeof p,hidden:typeof previousPrivate)=>getProfileFields(profile).filter(f=>f.sync).map(f=>[f.key,f.sheetLabel||f.label,fieldSheetValue(profile,hidden,f)]);
        if(secret||JSON.stringify(p.fieldDefinitions)!==JSON.stringify(old.fieldDefinitions)||JSON.stringify(syncValues(p,nextPrivate))!==JSON.stringify(syncValues(old,previousPrivate)))
          await sheets.syncConfiguredInfo(p.id,p,nextPrivate,old);
      } else if (old && old.sheetId === p.sheetId) {
        const fields: Record<string, keyof typeof p> = {
          name: "name",
          preferredname: "preferredName",
          email: "email",
          phone: "phone",
          currentcompany: "currentCompany",
          streetaddress: "street",
          city: "city",
          state: "state",
          county: "county",
          postalcode: "postalCode",
          linkedinprofile: "linkedin",
          githublink: "github",
          school: "education",
          timezone: "timezone",
          degree: "degree",
          discipline: "discipline",
          educationdate: "educationDates",
          noticeperiod: "noticePeriod",
          bidprompt: "bidPrompt",
          ethnicity: "ethnicity",
          citizenship: "citizenship",
          citizenshipstatus: "citizenship",
          summary: "summary",
          experience: "experience",
          skills: "skills",
        };
        const keys = Object.keys(fields).filter(
          (k) =>
            (getProfileFields(p).find(f=>f.key===fields[k])?.sync??true) &&
            (["ethnicity", "citizenship", "citizenshipstatus", "county"].includes(k) ||
            JSON.stringify(p[fields[k]]) !== JSON.stringify(old[fields[k]])),
        );
        const previousSecret = repo.privateProfile(p.id);
        if (
          keys.length ||
          (secret &&
            JSON.stringify(secret) !== JSON.stringify(previousSecret)) ||
          p.birthdaySyncFormat !== old.birthdaySyncFormat
        ) {
          const expected = await sheets.readInfo(p.id, true),
            rows = expected.map((row) => [...row]);
          for (const row of rows) {
            const label = (row[0] || "")
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "");
            const field = fields[label];
            if (field && keys.includes(label))
              row[1] = Array.isArray(p[field])
                ? (p[field] as string[]).join(", ")
                : field==="timezone"?profileTimezoneForSheet(String(p[field])):String(p[field]);
            if (
              label === "citystate" &&
              (p.city !== old.city || p.state !== old.state)
            )
              row[1] = [p.city, p.state].filter(Boolean).join(", ");
            if (secret || p.birthdaySyncFormat !== old.birthdaySyncFormat) {
              const values = secret || previousSecret;
              const privateFields: Record<string, Exclude<keyof typeof previousSecret,"extraFields">> =
                {
                  ssn: "ssn",
                  ssnlast4: "ssn",
                  dob: "dob",
                  dateofbirth: "dob",
                  password: "applicationPassword",
                };
              const key = privateFields[label];
              if (
                key &&
                (values[key] !== previousSecret[key] ||
                  (key === "dob" &&
                    p.birthdaySyncFormat !== old.birthdaySyncFormat))
              )
                row[1] =
                  key === "ssn"
                    ? ssnLastFour(values[key])
                    : key === "dob"
                      ? birthdayForSheet(values[key], p.birthdaySyncFormat)
                      : values[key];
            }
          }
          const syncedRows = defaultInfoRows(p, rows);
          if (JSON.stringify(syncedRows) !== JSON.stringify(expected))
            await sheets.writeInfo(p.id, syncedRows, expected, p.birthdaySyncFormat);
        }
      }
      repo.saveProfile(p, secret);
      const connecting = !old || old.sheetId !== p.sheetId;
      if (connecting)
        db.connection
          .prepare(
            "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
          )
          .run(sharedSetupKey(p.id), JSON.stringify(p.sheetId));
      const pendingShared = db.connection
        .prepare("SELECT data FROM career_settings WHERE key=?")
        .get(sharedSetupKey(p.id));
      try {
        if (connecting || pendingShared) {
          await syncSharedLists(p.id);
          if(p.fieldDefinitions){
            await sheets.syncConfiguredInfo(p.id,p,secret||repo.privateProfile(p.id),old||p);
            await sheets.syncDate(p.id,profileToday(p));
            return repo.profile(p.id);
          }
          const info = await sheets.readInfo(p.id, true);
          const rows = defaultInfoRows(p, info);
          if (JSON.stringify(rows) !== JSON.stringify(info))
            await sheets.writeInfo(p.id, rows, info, p.birthdaySyncFormat);
          else await sheets.refreshTab(p.id, "Info");
          await sheets.syncDate(p.id, profileToday(p));
        }
      } catch (error) {
        repo.saveProfile({
          ...repo.profile(p.id),
          syncError: (error as Error).message.slice(0, 500),
        });
        throw error;
      }
      return repo.profile(p.id);
    });
  });
  handle("career:private", (value) => repo.privateProfile(uuid.parse(value)));
  handle("career:profile-documents:list", (id) =>
    locked(uuid.parse(id), () => profileDocuments.list(uuid.parse(id))),
  );
  handle("career:profile-documents:read", (id, document) =>
    locked(uuid.parse(id), () =>
      profileDocuments.read(uuid.parse(id), uuid.parse(document)),
    ),
  );
  handle("career:profile-documents:rename", (id, document, name) =>
    locked(uuid.parse(id), () =>
      profileDocuments.rename(
        uuid.parse(id),
        uuid.parse(document),
        z.string().parse(name),
      ),
    ),
  );
  handle("career:profile-documents:download", async (value, documentValue) => {
    const id = uuid.parse(value), key = uuid.parse(documentValue);
    const doc = (await locked(id, () => profileDocuments.list(id))).find(item => item.id === key);
    if (!doc) throw new Error("Document not found in this profile.");
    const result = await dialog.showSaveDialog(window(), {
      title: "Download profile document",
      defaultPath: profileDocumentFilename(doc),
      filters: [{ name: doc.kind === "pdf" ? "PDF document" : "HTML document", extensions: [doc.kind] }],
    });
    if (result.canceled || !result.filePath) return null;
    return locked(id, () => profileDocuments.download(id, key, result.filePath!));
  });
  handle("career:profile-documents:remove", (id, document) =>
    locked(uuid.parse(id), () =>
      profileDocuments.remove(uuid.parse(id), uuid.parse(document)),
    ),
  );
  handle("career:profile-documents:import", async (value) => {
    const id = uuid.parse(value);
    const result = await dialog.showOpenDialog(window(), {
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Profile documents", extensions: ["html", "htm", "pdf"] },
      ],
    });
    if (result.canceled) return [];
    return locked(id, async () => {
      assertProfileWritable(repo.profile(id));
      const added = [];
      for (const file of result.filePaths)
        added.push(await profileDocuments.add(id, file));
      return added;
    });
  });
  handle("career:linkedin:import", async (value) => {
    const id = uuid.parse(value);
    const result = await dialog.showOpenDialog(window(), {
      properties: ["openFile"],
      filters: [{ name: "LinkedIn saved HTML", extensions: ["html", "htm"] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    if ((await fs.stat(file)).size > 100 * 1024 * 1024)
      throw new Error("Choose a saved HTML file under 100 MB.");
    const html = normalizeLinkedinHtml(await fs.readFile(file, "utf8"));
    return locked(id, async () => {
      assertProfileWritable(repo.profile(id));
      return repo.saveProfile({
        ...repo.profile(id),
        linkedinHtml: html,
        linkedinText: html
          .replace(/<style[\s\S]*?<\/style>/gi, "")
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .slice(0, 100000),
      });
    });
  });
  handle("career:password", () => strongPassword());
  handle("career:profile:delete", async (value) => {
    const id = uuid.parse(value);
    unlocked(id);
    const answer = await dialog.showMessageBox(window(), {
      type: "warning",
      buttons: ["Cancel", "Unlink profile"],
      defaultId: 0,
      cancelId: 0,
      message: "Unlink " + repo.profile(id).name + "?",
      detail:
        "Removes this local profile and cache. The Google Sheet and Drive documents are preserved.",
    });
    if (answer.response !== 1) return false;
    repo.deleteProfile(id);
    db.connection
      .prepare("DELETE FROM career_settings WHERE key=?")
      .run("native-sheet:" + id);
    return true;
  });
  handle("career:sheets:refresh", (value, fresh) =>
    many(value, async (id) => {
      const state = await sheets.pull(id, fresh === true);
      return (
        state.applicationIds.length + " jobs refreshed from Google Sheets."
      );
    }),
  );
  handle("career:info:read", (value) =>
    editorRead(uuid.parse(value), "info", () =>
      sheets.readInfo(uuid.parse(value)),
    ),
  );
  handle("career:info:write", (value, rows, expected) =>
    locked(uuid.parse(value), () =>
      sheets.writeInfo(
        uuid.parse(value),
        rowsSchema.parse(rows),
        rowsSchema.parse(expected),
      ),
    ),
  );
  handle("career:blacklist:read", (value) =>
    editorRead(
      uuid.parse(value),
      "blacklist",
      () => sheets.readBlacklist(uuid.parse(value)),
      true,
    ),
  );
  handle("career:blacklist:write", (value, rows, expected) =>
    locked(uuid.parse(value), () =>
      sheets.writeBlacklist(
        uuid.parse(value),
        rowsSchema.parse(rows),
        rowsSchema.parse(expected),
      ),
    ),
  );
  handle("career:blacklist:common", async (value, input, temporaryValue) => {
    const temporary =
      temporaryValue === undefined
        ? undefined
        : z
            .array(z.string().trim().min(1).max(500))
            .max(5000)
            .parse(temporaryValue);
    const companies = uniqueCompanies(
      z.array(z.string().trim().min(1).max(500)).max(5000).parse(input),
    );
    repo.setGlobalBlacklist(companies);
    if (temporary !== undefined) repo.setCommonTemporaryBlacklist(temporary);
    const targets = ids.parse(value);
    const writable = targets.filter(id => !profileReadOnly(repo.profile(id)));
    const skipped = targets.filter(id => !writable.includes(id)).map(id => ({profileId:id,message:`${repo.profile(id).status} profile is read-only; shared-list sheet sync skipped.`}));
    return [...(writable.length ? await many(writable, async (id) => {
      await sheets.writeCommon(id, companies, temporary);
      repo.setGlobalBlacklist(companies);
      return "Common blacklist updated in Google Sheets.";
    }) : []), ...skipped];
  });
  handle("career:sheet:removeRed", (value, selection) => {
    const selected =
      selection === undefined
        ? undefined
        : z.array(uuid).max(50000).parse(selection);
    return many(value, async (id) => {
      const targets = sheets
        .applications(id)
        .filter((a) => !selected || selected.includes(a.id))
        .map((a) => a.id);
      const n = await sheets.remove(id, targets, true);
      return n + " red/struck rows removed from Google Sheets.";
    });
  });
  handle("career:sheet:removeNotValid", (value, selection) => {
    const selected =
      selection === undefined
        ? undefined
        : z.array(uuid).max(50000).parse(selection);
    return many(value, async (id) => {
      const targets = sheets
        .applications(id)
        .filter(
          (a) =>
            a.processingStatus === "Not Valid" &&
            (!selected || selected.includes(a.id)),
        )
        .map((a) => a.id);
      if (!targets.length) return "0 Not Valid jobs removed.";
      const count = await sheets.remove(id, targets);
      return count + " Not Valid jobs removed from Google Sheets.";
    });
  });
  handle("career:application:read", (id, key) =>
    locked(uuid.parse(id), () =>
      sheets.readApplication(uuid.parse(id), uuid.parse(key)),
    ),
  );
  handle("career:application:save", (value, choiceValue, expectedValue) => {
    const a = applicationSchema.parse(value);
    const choice = z.enum(["stack", "status"]).optional().parse(choiceValue);
    const expected =
      expectedValue === undefined
        ? undefined
        : applicationSchema.parse(expectedValue);
    if (
      expected &&
      (expected.id !== a.id || expected.profileId !== a.profileId)
    )
      throw new Error("The edited job does not match its original row.");
    return locked(a.profileId, async () => {
      const old = repo.application(a.profileId, a.id, !!choice);
      const updated = choice ? { ...old, [choice]: a[choice] } : a;
      const baseline = expected || old;
      const desiredRow = applicationRow(updated, 0, repo.profile(a.profileId)),
        originalRow = applicationRow(baseline, 0, repo.profile(a.profileId));
      const changed = choice
        ? [choice === "stack" ? 6 : 8]
        : expected
          ? Array.from({ length: 14 }, (_, i) => i + 1).filter(
              (i) =>
                String(desiredRow[i] ?? "") !== String(originalRow[i] ?? ""),
            )
          : undefined;
      await sheets.updateApplications(
        a.profileId,
        [updated],
        changed,
        choice ? undefined : [baseline],
      );
      if (!choice && updated.date !== baseline.date)
        await sheets.syncDate(a.profileId, a.date);
      return repo.application(a.profileId, a.id);
    });
  });
  handle("career:rows:copy", async (value, options = {}) => {
    const id = uuid.parse(value),
      selection = z
        .object({
          date: z.string().optional(),
          ids: z.array(uuid).optional(),
          headers: z.boolean().optional(),
        })
        .parse(options);
    const rows = sheets
      .applications(id)
      .filter(
        (a) =>
          (!selection.date || a.date === selection.date) &&
          (!selection.ids || selection.ids.includes(a.id)),
      )
      .map((a, index) =>
        applicationRow(a, index, repo.profile(id)).slice(0, 15),
      );
    if (selection.headers) rows.unshift([...visibleLogHeaders]);
    await writeCareerClipboard(serializeTsv(rows, true));
  });
  const invalidJobs = new Map<string, string>();
  const directGenerations = new Set<string>();
  const releaseProfileProtection = async (id: string) => {
    const sheetId = repo.profile(id).sheetId;
    const active = [...batch.protectionProfiles(), ...[...directGenerations].map(key => key.split(":")[0])];
    if (active.some(other => repo.profile(other).sheetId === sheetId)) return;
    await protections.release(id);
  };
  const deferredResults = new Map<string, Set<string>>();
  const deferResult = (id: string, kind: "salary" | "tailor", key: string) => {
    const group = id + ":" + kind;
    const keys = deferredResults.get(group) || new Set<string>();
    keys.add(key);
    deferredResults.set(group, keys);
  };
  const jobKey = (id: string, key: string) => id + ":" + key;
  function markNotValid(id: string, key: string, reason: string) {
    const message = reason || "This job does not fit this profile and prompt.";
    invalidJobs.set(jobKey(id, key), message);
    repo.saveApplication({
      ...repo.application(id, key),
      processingStatus: "Not Valid",
      error: message,
      lastRunAt: Date.now(),
    });
  }
  function assertEligible(id: string, key: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const app = repo.application(id, key, true);
    if (app.processingStatus === "Not Valid")
      invalidJobs.set(jobKey(id, key), app.error);
    if (invalidJobs.has(jobKey(id, key)))
      throw new CareerNotValidError(
        invalidJobs.get(jobKey(id, key)) || undefined,
      );
  }
  async function status(id: string, app: CareerApplication) {
    if (app.processingStatus !== "Not Valid") assertEligible(id, app.id);
    await sheets.updateApplications(id, [app], [12, 13, 14]);
  }
  async function saveDocuments(
    id: string,
    signal?: AbortSignal,
    progress?: (stage: string) => void,
    deferSync = false,
  ) {
    signal?.throwIfAborted();
    const d = repo.document(id),
      p = repo.profile(d.profileId),
      app = repo.application(p.id, d.applicationId);
    assertEligible(p.id, d.applicationId, signal);
    await validateOutputFolder(p.outputFolder);
    if (!p.driveFolderId)
      throw new Error(
        "Set the Google Drive folder matching your local synced output folder in Edit connection.",
      );
    for (const kind of ["resume", "cover"] as const) {
      assertEligible(p.id, d.applicationId, signal);
      progress?.(
        kind === "resume"
          ? "Rendering and saving resume locally"
          : "Rendering and saving cover letter locally",
      );
      const html = kind === "resume" ? d.resumeHtml : d.coverHtml;
      await saveProfileHtml(p.outputFolder, p, app, kind, html);
      assertEligible(p.id, d.applicationId, signal);
      const bytes = await printDocument(html);
      assertEligible(p.id, d.applicationId, signal);
      const file = await saveProfilePdf(p.outputFolder, p, app, kind, bytes);
      const saved = repo.document(id);
      repo.documentPaths(
        id,
        kind === "resume" ? file : saved.resumePath || "",
        kind === "cover" ? file : saved.coverPath || "",
      );
      progress?.(
        "Waiting for Google Drive sync: " +
          (kind === "resume" ? "resume" : "cover letter"),
      );
      const location = profilePdfLocation(p, app, kind);
      const remote = await google.findSyncedPdf(
        p.id,
        location.folders,
        location.name,
        bytes,
        signal,
      );
      assertEligible(p.id, d.applicationId, signal);
      repo.documentDriveId(id, kind, remote.id);
      const field = kind === "resume" ? "resumeUrl" : "coverUrl",
        url = remote.url;
      repo.saveApplication({
        ...repo.application(p.id, d.applicationId),
        [field]: url,
      });
      if (deferSync) {
        deferResult(p.id, "tailor", d.applicationId);
        continue;
      }
      await locked(p.id, async () => {
        assertEligible(p.id, d.applicationId, signal);
        try {
          await sheets.updateApplications(
            p.id,
            [{ ...repo.application(p.id, d.applicationId), [field]: url }],
            [kind === "resume" ? 10 : 11],
          );
        } catch (error) {
          repo.saveApplication({
            ...repo.application(p.id, d.applicationId),
            [field]: url,
          });
          throw error;
        }
      });
    }
    const saved = repo.document(id);
    return {
      resumeUrl: saved.resumeDriveId
        ? "https://drive.google.com/file/d/" + saved.resumeDriveId + "/view"
        : "",
      coverUrl: saved.coverDriveId
        ? "https://drive.google.com/file/d/" + saved.coverDriveId + "/view"
        : "",
    };
  }
  async function generate(
    id: string,
    key: string,
    signal?: AbortSignal,
    progress?: (stage: string) => void,
    manageStatus = true,
    reuseGenerated = false,
  ) {
    assertEligible(id, key, signal);
    progress?.("Reading job for resume and cover letter");
    const a = manageStatus
        ? await locked(id, () => sheets.readApplication(id, key))
        : repo.application(id, key),
      p = repo.profile(id);
    assertEligible(id, key, signal);
    if (!a.description.trim() && (!p.aiRequests || aiRequestSettings(p).documents.inputs.includes("job.description")))
      throw new Error("Add a job description before generating.");
    if (
      !p.aiRequests &&
      !p.experience.trim() &&
      !p.employment.length &&
      !p.tailoringPrompt.trim()
    )
      throw new Error(
        "Add verified experience to the Info tab or the profile Bid Prompt before generating.",
      );
    await validateOutputFolder(p.outputFolder);
    if (!p.driveFolderId)
      throw new Error(
        "Set the Google Drive folder matching your local synced output folder in Edit connection.",
      );
    const { resume, cover, complete } = selectedProfileTemplates(
      p,
      repo.templates(id),
    );
    if (!complete)
      throw new Error(
        "Import and select this profile's resume and cover letter HTML templates in AI & templates before generating.",
      );
    const model = p.generationModel || repo.config().model;
    const sourceHash = createHash("sha256")
      .update(
        JSON.stringify({
          profile: professionalData(p),
          requestInputs:selectedAiInputs(p,a,"documents",repo.privateProfile(id)),
          aiRequests:p.aiRequests,
          templateValues: profileTemplateValues(p),
          documentFormat: "template-markdown-v1",
          prompt: p.tailoringPrompt,
          description: a.description,
          title: a.title,
          company: a.company,
          model,
          resume,
          cover,
        }),
      )
      .digest("hex");
    if (manageStatus)
      await locked(id, () =>
        status(id, {
          ...repo.application(id, key),
          processingStatus: "Processing",
          error: "",
          lastRunAt: Date.now(),
        }),
      );
    try {
      let document =
        reuseGenerated || a.processingStatus === "Failed"
          ? repo
              .documents(id)
              .find(
                (d) => d.applicationId === key && d.sourceHash === sourceHash,
              )
          : undefined;
      if (!document) {
        progress?.("Generating resume and cover letter");
        const result = await generateCareer(
          repo.secret("poe"),
          model,
          p,
          a,
          signal,
          { resume, cover },
          repo.privateProfile(id),
        );
        assertEligible(id, key, signal);
        document = repo.saveDocument({
          id: randomUUID(),
          profileId: id,
          applicationId: key,
          createdAt: Date.now(),
          model,
          sourceHash,
          result,
          resumeHtml: renderDocument(p, a, result, "resume", resume),
          coverHtml: renderDocument(p, a, result, "cover", cover),
        });
      }
      await saveDocuments(document.id, signal, progress, !manageStatus);
      assertEligible(id, key, signal);
      if (manageStatus)
        await locked(id, () =>
          status(id, {
            ...repo.application(id, key),
            processingStatus: "Done",
            error: "",
            lastRunAt: Date.now(),
          }),
        );
      return { document: repo.document(document.id), syncError: undefined };
    } catch (error) {
      if (
        isCareerNotValid(error) ||
        isCareerNotValid(signal?.reason) ||
        invalidJobs.has(jobKey(id, key))
      ) {
        const reason =
          invalidJobs.get(jobKey(id, key)) ||
          (isCareerNotValid(signal?.reason)
            ? signal!.reason.message
            : (error as Error).message);
        markNotValid(id, key, reason);
        error = new CareerNotValidError(reason);
      }
      const failed = {
        ...repo.application(id, key),
        processingStatus: isCareerNotValid(error)
          ? ("Not Valid" as const)
          : ("Failed" as const),
        error: (error as Error).message,
        lastRunAt: Date.now(),
      };
      if (manageStatus) repo.saveApplication(failed);
      try {
        if (manageStatus && !signal?.aborted)
          await locked(id, () => status(id, failed));
      } catch {
        /* Keep the original failure; a refresh/retry reconciles the remote status. */
      }
      throw error;
    }
  }
  handle("career:generate", async (value, job) => {
    const id = uuid.parse(value),
      key = uuid.parse(job),
      token = jobKey(id, key);
    if (directGenerations.has(token))
      throw new Error("This job is already generating.");
    directGenerations.add(token);
    const context = {
      signal: new AbortController().signal,
      logResponse: (body: string, status: number) =>
        responseLogger(id, key, "documents", 1, body, status),
    };
    try {
      await protections.acquire(id);
      return await generationControl.run(context, () => generate(id, key));
    } finally {
      directGenerations.delete(token);
      await releaseProfileProtection(id);
    }
  });
  handle("career:drive:upload", (value) => {
    const d = repo.document(uuid.parse(value));
    return saveDocuments(d.id);
  });
  handle("career:html", async (value, kind) => {
    const id = uuid.parse(value),
      type = z.enum(["resume", "cover"]).parse(kind);
    unlocked(id);
    const chosen = await dialog.showOpenDialog(window(), {
      title: "Import " + type + " HTML template",
      properties: ["openFile"],
      filters: [{ name: "HTML template", extensions: ["html", "htm"] }],
    });
    if (chosen.canceled) return null;
    const file = chosen.filePaths[0];
    if ((await fs.stat(file)).size > 2000000)
      throw new Error("Template must be smaller than 2 MB.");
    unlocked(id);
    return repo.saveTemplate({
      id: randomUUID(),
      profileId: id,
      name: path.basename(file),
      kind: type,
      html: sanitizeDocument(
        normalizeTemplate(await fs.readFile(file, "utf8"), type),
      ),
    });
  });
  handle("career:template:delete", (profile, value) => {
    const id = uuid.parse(profile);
    unlocked(id);
    repo.deleteTemplate(id, uuid.parse(value));
  });
  handle("career:copy-workflow:save", (profileValue, enabledValue) => {
    const enabled = z.boolean().parse(enabledValue);
    if (profileValue === undefined)
      db.connection
        .prepare(
          "INSERT INTO career_settings(key,data) VALUES('copy-workflow:batch',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
        )
        .run(JSON.stringify(enabled));
    else {
      const p = repo.profile(uuid.parse(profileValue));
      repo.saveProfile({ ...p, autoWorkflowAfterCopy: enabled });
    }
  });
  handle("career:folder:choose", async () => {
    const result = await dialog.showOpenDialog(window(), {
      title: "Select local resume and cover letter folder",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  handle(
    "career:links:sortStack",
    async (values, dateValue, directionValue) => {
      const direction = z
        .enum(["asc", "desc"])
        .default("asc")
        .parse(directionValue);
      const targets = z.array(uuid).min(1).max(500).parse(values),
        date = z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .parse(dateValue);
      for (const id of targets)
        if (batch.active(id))
          throw new Error(
            "Wait for this profile's generation to finish before sorting.",
          );
      for (const id of targets)
        await locked(id, () => sheets.sortByStack(id, date, direction));
    },
  );
  handle("career:generated:clear", async (values, selections, kindValue) => {
    const targets = z.array(uuid).min(1).parse(values),
      selected = z.array(uuid).min(1).parse(selections),
      kind = z.enum(["salary", "documents", "all"]).parse(kindValue);
    for (const id of targets)
      if (
        batch.active(id) ||
        [...directGenerations].some((key) => key.startsWith(id + ":"))
      )
        throw new Error(
          "Wait for generation in this profile to finish before clearing results.",
        );
    await batch.flushStatuses();
    for (const id of targets) {
      await locked(id, async () => {
        const apps = sheets
          .applications(id)
          .filter((a) => selected.includes(a.id));
        batch.clearTasks(
          id,
          apps.map((a) => a.id),
          kind,
        );
        const cleared = await sheets.clearGenerationResults(
          id,
          apps.map((app) => app.id),
          kind,
        );
        for (const key of cleared) invalidJobs.delete(jobKey(id, key));
      });
    }
  });
  handle("career:url", async (value) => {
    const url = z.string().url().max(3000).parse(value),
      parsed = new URL(url);
    if (parsed.protocol === "file:") {
      const local = fileURLToPath(parsed);
      const known = repo.db.connection
        .prepare(
          "SELECT 1 FROM career_documents WHERE json_extract(data,'$.resumePath')=? OR json_extract(data,'$.coverPath')=?",
        )
        .get(local, local);
      if (!known || path.extname(local).toLowerCase() !== ".pdf")
        throw new Error(
          "This local PDF is not available in the workspace. Regenerate it first.",
        );
      const error = await shell.openPath(local);
      if (error) throw new Error(error);
      return;
    }
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      throw new Error("Use an HTTP or HTTPS URL without credentials.");
    await shell.openExternal(url);
  });
  const jobPreferencesKey = (value: unknown) => {
    if (value === undefined) return "jobs:preferences:batch";
    const id = uuid.parse(value);
    repo.profile(id);
    return "jobs:preferences:profile:" + id;
  };
  const readJobPreferences = (key: string) => {
    const row = db.connection
      .prepare("SELECT data FROM career_settings WHERE key=?")
      .get(key);
    return careerJobPreferencesSchema.parse(
      row ? JSON.parse(String(row.data)) : {},
    );
  };
  handle("career:jobs:preferences", (value) =>
    readJobPreferences(jobPreferencesKey(value)),
  );
  handle("career:jobs:preferences:save", (value, input) => {
    const key = jobPreferencesKey(value);
    const patch = careerJobPreferencesSchema.partial().strict().parse(input);
    return db.transaction(() => {
      const next = careerJobPreferencesSchema.parse({
        ...readJobPreferences(key),
        ...patch,
      });
      db.connection
        .prepare(
          "INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
        )
        .run(key, JSON.stringify(next));
      return next;
    });
  });
  handle("career:generation-lock:save", async (value) => {
    const enabled = z.boolean().parse(value);
    repo.saveConfig({ ...repo.config(), lockSheetsDuringGeneration: enabled });
    if (enabled) { for (const id of new Set([...batch.protectionProfiles(), ...[...directGenerations].map(key => key.split(":")[0])])) await protections.acquire(id); }
    else {
      try { await protections.releaseAll(); } catch (error) {
        repo.saveConfig({ ...repo.config(), lockSheetsDuringGeneration: true });
        throw error;
      }
    }
    return enabled;
  });
  handle("career:config", (input) => {
    if (busy.size || batch.running())
      throw new Error("Wait for profile operations to finish.");
    const v = z
      .object({
        model: z.string().trim().max(200),
        generationConcurrency: z.number().int().min(1).max(50).optional(),
        poeKey: z.string().trim().min(10).max(3000).optional(),
        removePoe: z.boolean().optional(),
      })
      .parse(input);
    const saveKey = v.poeKey
      ? repo.prepareSecretSave("poe", v.poeKey)
      : undefined;
    db.transaction(() => {
      saveKey?.();
      if (v.removePoe) repo.removeSecret("poe");
      repo.saveConfig({
        model: v.model,
        generationConcurrency:
          v.generationConcurrency ?? repo.config().generationConcurrency,
      });
    });
    return config();
  });
  handle("career:poe:test", () => poeModels(repo.secret("poe")));
  handle("career:serviceAccount", async (value) => {
    if (busy.size || batch.running())
      throw new Error("Wait for profile operations to finish.");
    const action = z.enum(["import", "remove"]).parse(value);
    if (action === "remove") {
      repo.removeSecret("google-service-account");
      return { email: "" };
    }
    const chosen = await dialog.showOpenDialog(window(), {
      title: "Import Google service-account JSON key",
      properties: ["openFile"],
      filters: [{ name: "Service-account key", extensions: ["json"] }],
    });
    if (chosen.canceled) return { email: config().serviceAccountEmail };
    const file = chosen.filePaths[0];
    if ((await fs.stat(file)).size > 100000)
      throw new Error("Service-account JSON must be smaller than 100 KB.");
    const credentials = serviceCredentials(
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    if (busy.size || batch.running())
      throw new Error("Wait for profile operations to finish.");
    repo.setSecret("google-service-account", JSON.stringify(credentials));
    return { email: credentials.client_email };
  });
  handle("career:sheet", async (value, kind) => {
    const id = uuid.parse(value),
      action = z.enum(["pull", "open"]).parse(kind);
    return locked(id, async () => {
      if (action === "open") {
        await shell.openExternal(
          "https://docs.google.com/spreadsheets/d/" +
            repo.profile(id).sheetId +
            "/edit",
        );
        return { message: "Google Sheet opened." };
      }
      await sheets.pull(id);
      return { message: "Google Sheet refreshed." };
    });
  });
  const batch = registerCareerBatch(handle, repo, window, {
    protectGeneration: id => protections.acquire(id),
    releaseProtection: releaseProfileProtection,
    debug,
    responseLogger,
    summary: (id) => sheets.summary(id),
    unlocked,
    locked,
    validateDocuments: (id) => {
      if (
        !selectedProfileTemplates(repo.profile(id), repo.templates(id)).complete
      )
        throw new Error(
          "Import and select this profile's resume and cover letter HTML templates in AI & templates before generating.",
        );
    },
    generate: (id, key, signal, progress, reuse) =>
      generate(id, key, signal, progress, false, reuse),
    generationResults: (id, kind, keys) =>
      locked(id, async () => {
        const group = id + ":" + kind;
        const pending = deferredResults.get(group);
        const selected = keys.filter((key) => pending?.has(key));
        const changes = selected.flatMap((key) => {
          try {
            return [repo.application(id, key)];
          } catch {
            return [];
          }
        });
        await sheets.updateApplications(
          id,
          changes,
          kind === "salary" ? [7] : [10, 11],
          undefined,
          true,
        );
        for (const key of selected) pending?.delete(key);
        if (!pending?.size) deferredResults.delete(group);
      }),
    generationStatuses: (id, apps) =>
      locked(id, () => {
        const changes = apps.flatMap((app) => {
          let live: CareerApplication;
          try {
            live = repo.application(id, app.id, true);
          } catch {
            return [];
          }
          // A queued status write must not resurrect a pre-clear or pre-invalid outcome.
          if (
            live.processingStatus !== app.processingStatus ||
            live.lastRunAt !== app.lastRunAt ||
            live.error !== app.error
          )
            return [];
          const reason = invalidJobs.get(jobKey(id, app.id));
          return [
            {
              ...live,
              ...(reason
                ? { processingStatus: "Not Valid" as const, error: reason }
                : {}),
            },
          ];
        });
        return sheets.updateApplications(
          id,
          changes,
          [12, 13, 14],
          undefined,
          true,
        );
      }),
    applications: (id, omitDescription) =>
      sheets.applications(id, omitDescription),
    append: (id, apps) => sheets.append(id, apps),
    importDuplicates: (id) => sheets.importDuplicates(id),
    remove: (id, apps) => sheets.remove(id, apps),
    sync: (id) => sheets.pull(id),
    syncDate: (id, date) => sheets.syncDate(id, date),
    removeRed: (id, ids, progress) => sheets.remove(id, ids, true, progress),
    prepared: async (id, app) => {
      await sheets.updateApplications(id, [app], [2, 3, 5, 6, 7, 13, 14]);
    },
    salary: async (id, key, signal, progress) => {
      assertEligible(id, key, signal);
      const p = repo.profile(id),
        a = repo.application(id, key);
      progress?.("Generating salary");
      let result;
      try {
        result = await generateSalary(
          repo.secret("poe"),
          p.salaryModel || p.generationModel || repo.config().model,
          p,
          a,
          signal,
          repo.privateProfile(id),
        );
      } catch (error) {
        if (isCareerNotValid(error))
          markNotValid(id, key, (error as Error).message);
        throw error;
      }
      assertEligible(id, key, signal);
      progress?.("Saving salary locally for batch sync");
      const patch = {
        salaryText: "",
        salaryMin: result.min,
        salaryCurrency: result.currency || "USD",
        salaryMax: result.max,
        salaryPeriod: result.period,
        salarySource: result.source,
        salaryExplanation: result.explanation,
      };
      // Publish the generated value locally immediately; keep it if the remote write fails.
      repo.saveApplication({ ...repo.application(id, key), ...patch });
      deferResult(id, "salary", key);
    },
  });
  const cleanerSchema = z.object({
    parameters: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(128)
          .refine(
            (value) => !/[&=#\s]/.test(value),
            "Use a parameter name or wildcard, without &, =, # or spaces.",
          ),
      )
      .max(200),
    removeTrailingSlash: z.boolean(),
  });
  const cleanerRules = () => {
    const row = db.connection
      .prepare("SELECT data FROM career_settings WHERE key='url-cleaner:rules'")
      .get();
    return row
      ? cleanerSchema.parse(JSON.parse(String(row.data)))
      : defaultUrlCleanerRules;
  };
  void protections.recover().catch(error => emitLog((error as Error).message, "normal"));
  handle("career:urls:rules", cleanerRules);
  handle("career:urls:rules:save", (value) => {
    const parsed = cleanerSchema.parse(value);
    const rules = { ...parsed, parameters: uniqueCompanies(parsed.parameters) };
    db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('url-cleaner:rules',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(rules));
  });
  handle("career:urls:clean", async (values, selections) => {
    const targets = [...new Set(ids.parse(values))],
      selected = new Set(z.array(uuid).min(1).max(50000).parse(selections)),
      rules = cleanerRules();
    for (const id of targets)
      if (
        batch.active(id) ||
        [...directGenerations].some((key) => key.startsWith(id + ":"))
      )
        throw new Error(
          "Wait for this profile's generation to finish before cleaning URLs.",
        );
    return Promise.all(
      targets.map((id) =>
        locked(id, async () => {
          try {
            const originals = sheets
              .applications(id)
              .filter((app) => selected.has(app.id));
            const changes = originals
              .filter((app) => isHttpsJobLink(app.url))
              .map((app) => ({ ...app, url: cleanJobUrl(app.url, rules) }));
            const oldUrls = new Map(originals.map((app) => [app.id, app.url]));
            const cleanedCount = changes.filter(
              (app) => app.url !== oldUrls.get(app.id),
            ).length;
            await sheets.updateApplications(id, changes, [4], originals, true);
            return {
              profileId: id,
              message: `${cleanedCount} URL(s) cleaned; ${changes.length} clickable hyperlink(s) set; ${originals.length - changes.length} invalid links skipped.`,
            };
          } catch (error) {
            const message = (error as Error).message;
            return { profileId: id, message, error: message };
          }
        }),
      ),
    );
  });
  return {
    busy: () => !!busy.size || batch.running(),
    profileDocumentResponse: (request: Request) =>
      profileDocuments.response(request),
  };
}
