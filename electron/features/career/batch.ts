import { ProfileConcurrency, profileRequestContext } from "./profileConcurrency";
import { assertProfileWritable } from "../../../shared/careerReadiness";
import {
  isCareerNotValid,
  CareerNotValidError,
  generationControl,
  waitGenerationRetry,
  waitGenerationDelay,
  retryGenerationOperation,
  canRetryGeneration,
} from "./generationControl";
import type { BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  CareerApplication,
  CareerBatchTask,
  CareerImportMatch,
  CareerRuleJob,
} from "../../../shared/career";
import { jobRuleReasons, normalizedJobUrl } from "../../../shared/careerRules";
import { formatGenerationStatus, generationSteps, generationStepStatus, hasGenerationResult, jobGenerationStatuses, type GenerationStep } from "../../../shared/careerGeneration";
import { profileToday } from "../../../shared/careerWorkbook";
import type { CareerJobPreferences } from "../../../shared/careerJobPreferences";
import { CareerRepository } from "./repository";
import { parseTsv, importLogRows } from "./tabular";
import { excludedClipboardLinks } from "./clipboard";
import { validateApplication } from "./jobs";
type Handle = (channel: string, callback: (...args: any[]) => unknown) => void;
const sheetResultKinds = ["salary", "tailor", "contents"] as const;
type SheetResultKind = typeof sheetResultKinds[number];
type BatchSheetUpdates = Partial<Record<SheetResultKind, string[]>>;
export function registerCareerBatch(
  handle: Handle,
  repo: CareerRepository,
  window: () => BrowserWindow,
  ops: {
    profileSlots?: ProfileConcurrency;
    debug?: (message: string) => void;
    protectGeneration?: (profile: string) => Promise<void>;
    releaseProtection?: (profile: string) => Promise<void>;
    unlocked: (id: string) => void;
    locked: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
    responseLogger?: (
      profile: string,
      job: string,
      kind: string,
      attempt: number,
      body: string,
      httpStatus: number,
    ) => Promise<void>;
    generate: (
      id: string,
      app: string,
      signal?: AbortSignal,
      progress?: (stage: string) => void,
      reuseGenerated?: boolean,
    ) => Promise<{ syncError?: string }>;
    salary: (
      id: string,
      app: string,
      signal?: AbortSignal,
      progress?: (stage: string) => void,
    ) => Promise<unknown>;
    generationStatuses?: (
      id: string,
      apps: CareerApplication[],
    ) => Promise<void>;
    generationResults?: (
      id: string,
      kind: "salary" | "tailor",
      keys: string[],
      contentKeys?: string[],
    ) => Promise<BatchSheetUpdates | void>;
    sheetResultsSynced?: (id: string, updates: ReadonlyMap<SheetResultKind, ReadonlySet<string>>) => void;
    linksAdding?: (id: string, jobs: CareerApplication[]) => void;
    validateDocuments?: (id: string) => void;
    fillDocumentContents?: (id: string, apps: string[]) => Promise<void>;
    hasAtsCandidate?: (id:string,app:string) => boolean;
    evaluateAts?: (id:string,app:string,signal:AbortSignal) => Promise<unknown>;
    reconcile?: (id: string, app: string) => Promise<unknown>;
    sync: (id: string) => Promise<unknown>;
    existingJobLinkUrls?: (id: string) => Promise<Set<string>>;
    syncDate?: (id: string, date: string) => Promise<unknown>;
    removeRed?: (
      id: string,
      selected: string[],
      progress?: (stage: string) => void,
    ) => Promise<unknown>;
    applications?: (
      id: string,
      omitDescription?: boolean,
      date?: string,
    ) => CareerApplication[];
    append?: (id: string, apps: CareerApplication[]) => Promise<number>;
    importDuplicates?: (id: string) => CareerImportMatch[];
    remove?: (id: string, ids: string[]) => Promise<number>;
    summary?: (id: string) => unknown;
    otherDateJobs?: (id: string, date: string) => CareerRuleJob[];
    prepared?: (id: string, app: CareerApplication) => Promise<void>;
  },
) {
  const slots = ops.profileSlots ?? new ProfileConcurrency(() => repo.config().profileConcurrency);
  const applicationsFor = (id: string, omitDescription = false, date?: string) =>
    ops.applications?.(id, omitDescription, date) ||
    repo.applications(id, omitDescription, date);
  const needsGeneration = (
    id: string,
    app: CareerApplication,
    kind: GenerationStep,
  ) => {
    if (app.processingStatus === "Not Valid") return false;
    const previous = [...tasks].reverse().find(
        (task) =>
          task.profileId === id &&
          task.applicationId === app.id &&
          task.action === kind,
      );
    return (
      !hasGenerationResult(app, kind) ||
      previous?.state === "Error" ||
      (previous?.state !== "Done" &&
        (app.generationStatus ? app.generationStatus[kind] === "Failed" : app.processingStatus === "Failed"))
    );
  };
  const saveChecked = async (id: string, app: CareerApplication) => {
    await ops.prepared?.(id, app);
    const located = ops.prepared ? repo.application(id, app.id) : app;
    repo.saveApplication({
      ...app,
      sheetTab: located.sheetTab,
      sheetRow: located.sheetRow,
      archived: located.archived,
    });
  };
  const uuid = z.string().uuid(),
    ids = z.array(uuid).min(1).max(500),
    action = z.enum(["prepare", "salary", "tailor", "contents", "sync", "workflow"]);
  let running = false,
    cancelled = false;
  let controller = new AbortController();
  let stopReason = "";
  let wakeWorkers = () => {};
  const stored = repo.db.connection
    .prepare("SELECT data FROM career_settings WHERE key='batch_queue'")
    .get();
  let tasks: CareerBatchTask[] = stored ? JSON.parse(String(stored.data)) : [];
  tasks = tasks.flatMap((t) =>
    t.action === "workflow" && !t.workflowScope
      ? [
          { ...t, action: "salary" as const },
          { ...t, id: randomUUID(), action: "tailor" as const },
        ]
      : [t],
  );
  for (const task of tasks)
    if (task.state === "Running" || task.state === "Queued" || task.awaitingResultSync) {
      task.state = "Error";
      task.awaitingResultSync = undefined;
      task.error =
        "Interrupted by app shutdown. Select Retry failed to continue.";
      task.stage = "Interrupted";
      if (task.applicationId && ["salary", "tailor"].includes(task.action)) {
        try {
          const app = repo.application(task.profileId, task.applicationId);
          if (app.processingStatus !== "Not Valid")
            repo.saveApplication({
              ...app,
              processingStatus: "Failed",
              generationStatus: {...jobGenerationStatuses(app), [task.action]: "Failed"},
              error: task.error,
            });
        } catch {
          /* An interrupted task may reference a removed row. */
        }
      }
    }
  for (const task of tasks)
    if (task.state === "Error" && task.error.startsWith("Status sync failed:"))
      task.stage = "Status sync failed";
  const protectingProfiles = new Set<string>();
  const contentProfiles = new Set<string>();
  const finalizingProfiles = new Set<string>();
  const currentJobs = new Set<string>();
  const syncingGroups = new Set<string>();
  const generationProfiles = () => [...new Set([
    ...tasks.filter(t => ["salary", "tailor", "workflow", "contents"].includes(t.action) && ["Queued", "Running"].includes(t.state)).map(t => t.profileId),
    ...(running ? [...contentProfiles] : []),
    ...(running ? [...currentJobs, ...syncingGroups].map(key => key.split(":")[0]) : []),
  ])];
  const pendingStatus = new Map<string, Set<string>>();
  const published = new Map<string, string>();
  const desiredStatuses = new Map<
    string,
    Pick<CareerApplication, "generationStatus" | "processingStatus" | "error" | "lastRunAt">
  >();
  const statusFlushes = new Map<string, Promise<void>>();
  const flushStatuses = (profileId?: string, progress = false) => {
    // Publish progress before generation; final outcomes wait until results are synced.
    const changes = [...pendingStatus].map(([id, keys]): [string, Set<string>] => [id, new Set([...keys].filter(key =>
      !progress || ["Pending", "Processing"].includes(desiredStatuses.get(id + ":" + key)?.processingStatus || ""),
    ))]).filter(
      ([id, keys]) => keys.size > 0 &&
        (!profileId || id === profileId) &&
        (progress || (!tasks.some(
          (t) =>
            t.profileId === id &&
            ["salary", "tailor", "contents"].includes(t.action) &&
            ["Queued", "Running"].includes(t.state),
        ) &&
        ![...syncingGroups].some((key) => key.startsWith(id + ":")))),
    );
    for (const [id, keys] of changes) {
      const pending = pendingStatus.get(id)!;
      for (const key of keys) pending.delete(key);
      if (!pending.size) pendingStatus.delete(id);
    }
    for (const [id, keys] of changes) {
      const previous = statusFlushes.get(id) || Promise.resolve();
      const flush = previous.catch(() => {}).then(async () => {
        const apps = [...keys].flatMap((key) => {
          try {
            const desired = desiredStatuses.get(id + ":" + key);
            if (!desired) return [];
            return [{ ...repo.application(id, key, true), ...desired }];
          } catch {
            return [];
          }
        });
        if (!apps.length || !ops.generationStatuses) return;
        let remaining = apps;
        while (remaining.length) {
          try {
            await generationControl.run(
              { signal: new AbortController().signal },
              () =>
                retryGenerationOperation(() =>
                  ops.generationStatuses!(id, remaining),
                ),
            );
            for (const app of remaining) {
              try {
                repo.saveApplication({
                  ...repo.application(id, app.id),
                  ...desiredStatuses.get(id + ":" + app.id),
                });
              } catch {
                /* Deleted during cleanup. */
              }
            }
            break;
          } catch (error) {
            const identityError = error as {
              code?: string;
              applicationId?: string;
            };
            const affected =
              identityError.code === "SHEET_JOB_IDENTITY" &&
              remaining.some((app) => app.id === identityError.applicationId)
                ? remaining.filter(
                    (app) => app.id === identityError.applicationId,
                  )
                : remaining;
            for (const app of affected) {
              for (const task of tasks.filter(
                (t) =>
                  t.profileId === id &&
                  t.applicationId === app.id &&
                  t.state === "Done",
              )) {
                task.state = "Error";
                task.stage = "Status sync failed";
                task.retryableFailure = canRetryGeneration(error);
                task.retryAfterMs = (
                  error as { retryAfterMs?: number }
                ).retryAfterMs;
                task.error = "Status sync failed: " + (error as Error).message;
              }
            }
            // A row conflict is local to that job. Its peers have not been written yet.
            // Retry the remaining status rows without regenerating any AI content.
            if (affected === remaining) {
              break;
            }
            remaining = remaining.filter(
              (app) => app.id !== identityError.applicationId,
            );
          }
        }
      });
      statusFlushes.set(id, flush);
      const clear = () => {
        if (statusFlushes.get(id) === flush) statusFlushes.delete(id);
      };
      void flush.then(clear, clear);
    }
    return profileId ? statusFlushes.get(profileId) || Promise.resolve() : Promise.all(statusFlushes.values()).then(() => {});
  };
  const publishStatuses = () => {
    const grouped = new Map<string, CareerBatchTask[]>();
    for (const task of tasks)
      if (
        task.applicationId &&
        currentJobs.has(task.profileId + ":" + task.applicationId) &&
        ["salary", "tailor"].includes(task.action)
      ) {
        const key = task.profileId + ":" + task.applicationId;
        grouped.set(key, [...(grouped.get(key) || []), task]);
      }
    for (const [key, group] of grouped) {
      const state: CareerApplication["processingStatus"] = group.some(
        (t) => t.state === "Not Valid",
      )
        ? "Not Valid"
        : group.some((t) => t.state === "Running")
          ? "Processing"
          : group.some((t) => t.state === "Queued")
            ? "Pending"
            : group.some((t) => t.state === "Error")
              ? "Failed"
              : group.every((t) => t.state === "Done")
                ? "Done"
                : "Ready";
      const reason =
        group.find((t) => t.state === "Not Valid")?.error ||
        group.find((t) => t.state === "Error")?.error ||
        "";
      try {
        const app = repo.application(
          group[0].profileId,
          group[0].applicationId,
        );
        const prior = desiredStatuses.get(key);
        const terminal =
          app.processingStatus === "Not Valid" ||
          prior?.processingStatus === "Not Valid";
        const awaitingSync = state === "Done" && group.some(task => task.awaitingResultSync);
        const missing = state === "Done" && !awaitingSync
          ? group.find(task => (task.action === "salary" || task.action === "tailor") && !hasGenerationResult(app, task.action))
          : undefined;
        const outcome = terminal ? "Not Valid" :
          awaitingSync ? "Processing" :
          missing ? "Failed" :
          state === "Done" && !generationSteps.every(step => hasGenerationResult(app, step)) ? "Ready" : state;
        const error = terminal
          ? (prior?.processingStatus === "Not Valid"
              ? prior.error
              : app.error) || reason
          : missing?.action === "salary" ? "No salary result was saved."
          : missing ? "The resume or cover letter link is missing."
          : reason;
        const generationStatus = jobGenerationStatuses({
          ...app,
          processingStatus: terminal ? "Not Valid" : app.processingStatus,
        }, {
          tailor: group.find(task => task.action === "tailor"),
          salary: group.find(task => task.action === "salary"),
        });
        const statusText = formatGenerationStatus(generationStatus);
        if (
          published.get(key) === outcome + statusText + error &&
          app.processingStatus === outcome &&
          app.generationStatus?.tailor === generationStatus.tailor &&
          app.generationStatus?.salary === generationStatus.salary &&
          app.error === error
        )
          continue;
        published.set(key, outcome + statusText + error);
        const patch = {
          processingStatus: outcome,
          generationStatus,
          error,
          lastRunAt: Date.now(),
        };
        desiredStatuses.set(key, patch);
        repo.saveApplication({ ...app, ...patch });
        const ids = pendingStatus.get(app.profileId) || new Set<string>();
        ids.add(app.id);
        pendingStatus.set(app.profileId, ids);
      } catch {
        /* A workflow may have removed this row. */
      }
    }
  };
  const progressFlushes = new Map<string, Promise<void>>();
  const flushProgress = async (id: string, applicationId: string): Promise<void> => {
    let queued = progressFlushes.get(id);
    if (!queued) {
      // Let workers claimed in this turn share one Pending/Processing write.
      queued = Promise.resolve().then(() => flushStatuses(id, true)).finally(() => progressFlushes.delete(id));
      progressFlushes.set(id, queued);
    }
    await queued;
    // A worker that joined an in-flight write must publish its newer state too.
    if (pendingStatus.get(id)?.has(applicationId) && desiredStatuses.get(id + ":" + applicationId)?.processingStatus === "Processing")
      await flushProgress(id, applicationId);
  };
  const persist = (statusesChanged = true) => {
    if (statusesChanged) publishStatuses();
    repo.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('batch_queue',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(tasks));
  };
  persist();
  const profiles = (value: unknown, check = true) => {
    const result = [...new Set(ids.parse(value))];
    for (const id of result) {
      assertProfileWritable(repo.profile(id));
      if (check) ops.unlocked(id);
    }
    return result;
  };
  handle("career:batch:snapshot", (includeApplications = true, rawScope) => {
    const scope = z.object({profileIds: z.array(uuid), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()}).optional().parse(rawScope);
    const profiles = repo.profiles();
    const selected = scope ? profiles.filter(p => scope.profileIds.includes(p.id)) : profiles;
    return {
      sheets: Object.fromEntries(
        profiles.map((p) => [p.id, ops.summary?.(p.id)])
          .filter(([, value]) => value),
      ),
      profiles,
      otherDateJobs: includeApplications && scope?.date && ops.otherDateJobs
        ? selected.flatMap(p => ops.otherDateJobs!(p.id, scope.date!)) : undefined,
      applications:
        includeApplications === false
          ? []
          : selected.flatMap((p) =>
              applicationsFor(p.id, true, scope?.date).map((app) => ({
                ...app,
                description: "",
              })),
            ),
      updatedApplications:
        includeApplications === false
          ? [
              ...new Map(
                tasks
                  .filter((t) => t.applicationId && t.state !== "Queued")
                  .map((t) => {
                    try {
                      const app = repo.application(
                        t.profileId,
                        t.applicationId,
                        true,
                      );
                      return [app.id, { ...app, description: "" }] as const;
                    } catch {
                      return ["", undefined] as const;
                    }
                  }),
              ).values(),
            ].filter(Boolean)
          : undefined,
      tasks,
      running,
      stopReason,
      rateLimitWarning: slots.warning,
      rateLimitWarningId: slots.warningId,
    };
  });
  async function run() {
    if (running) return;
    running = true;
    cancelled = false;
    stopReason = "";
    controller = new AbortController();
    const batch = slots.beginBatch();
    await profileRequestContext.run(batch.rateLimited, () => runBatch(batch));
  }
  async function runBatch(batch: ReturnType<ProfileConcurrency["beginBatch"]>) {
    const touched = new Set<CareerBatchTask>();
    const syncedTasks = new Set<string>();
    const verifiedTasks = new Set<string>();
    // Keep successfully prepared workflow scopes independently of mutable task states.
    const preparedWorkflows = new Map<string, { task: CareerBatchTask; applicationIds: Set<string> }>();
    const sheetUpdates = new Map<string, Map<SheetResultKind, Set<string>>>();
    const recordSheetUpdates = (id: string, updates: BatchSheetUpdates) => {
      const pending = sheetUpdates.get(id) ?? new Map<SheetResultKind, Set<string>>();
      for (const kind of sheetResultKinds) {
        const keys = updates[kind];
        if (!keys?.length) continue;
        const jobs = pending.get(kind) ?? new Set<string>();
        for (const key of keys) jobs.add(key);
        pending.set(kind, jobs);
      }
      if (pending.size) sheetUpdates.set(id, pending);
    };
    const publishSheetUpdates = (id: string) => {
      const updates = sheetUpdates.get(id);
      if (!updates) return;
      sheetUpdates.delete(id);
      ops.sheetResultsSynced?.(id, updates);
    };
    const finishGenerationGroup = async (
      id: string,
      kind: SheetResultKind,
    ) => {
      const key = id + ":" + kind;
      const matches = (t: CareerBatchTask) => kind === "contents"
        ? t.action === "contents" || (t.action === "tailor" && t.fillDocumentContents)
        : t.action === kind;
      if (
        syncingGroups.has(key) ||
        tasks.some(
          (t) =>
            t.profileId === id &&
            matches(t) &&
            ["Queued", "Running"].includes(t.state),
        )
      )
        return;
      const completed = [...touched].filter(
        (t) =>
          t.profileId === id && matches(t) && !syncedTasks.has(kind + ":" + t.id) && (kind !== "contents" || t.state === "Done"),
      );
      if (!completed.length) return;
      syncingGroups.add(key);
      const savedStages = new Map(completed.map((t) => [t.id, t.stage]));
      const savedStates = new Map(completed.map((t) => [t.id, t.state]));
      for (const t of completed) {
        if (t.state === "Done") t.state = "Running";
        t.stage =
          kind === "contents" ? "Syncing profile document contents to Google Sheets" : kind === "salary"
            ? "Syncing profile salary results to Google Sheets"
            : "Syncing profile resume and cover-letter results to Google Sheets";
      }
      persist();
      try {
        // Use an independent signal: cancellation must still save completed/partial results.
        let remaining = completed;
        while (remaining.length) {
          try {
            const updates = await retryGenerationOperation(
              async () => {
                const keys = [...new Set(remaining.map(t => t.applicationId))];
                if (kind === "contents") {
                  if (!ops.fillDocumentContents) throw new Error("Document content syncing is unavailable.");
                  await ops.fillDocumentContents(id, keys);
                  return { contents: keys };
                }
                const contentKeys = kind === "tailor" ? remaining.filter(t => t.fillDocumentContents && savedStates.get(t.id) === "Done").map(t => t.applicationId) : [];
                return contentKeys.length
                  ? ops.generationResults?.(id, kind, keys, contentKeys)
                  : ops.generationResults?.(id, kind, keys);
              },
            );
            if (updates) recordSheetUpdates(id, updates);
            for (const t of remaining) {
              t.state = savedStates.get(t.id)!;
              t.stage = savedStages.get(t.id);
              if (kind === "tailor" && t.fillDocumentContents && t.state === "Done") syncedTasks.add("contents:" + t.id);
            }
            break;
          } catch (error) {
            const identity = error as { code?: string; applicationId?: string };
            const affected =
              (identity.code === "SHEET_JOB_IDENTITY" || kind === "contents" || kind === "tailor") &&
              remaining.some((t) => t.applicationId === identity.applicationId)
                ? remaining.filter(
                    (t) => t.applicationId === identity.applicationId,
                  )
                : remaining;
            for (const t of affected) {
              t.state =
                savedStates.get(t.id) === "Done"
                  ? "Error"
                  : savedStates.get(t.id)!;
              t.stage = "Results sync failed";
              t.retryableFailure = canRetryGeneration(error);
              if (t.state !== "Not Valid")
                t.error =
                  "Results saved locally; Google Sheets sync failed: " +
                  (error as Error).message;
            }
            if (affected === remaining) break;
            remaining = remaining.filter(
              (t) => t.applicationId !== identity.applicationId,
            );
          }
        }
      } finally {
        for (const t of completed) {
          syncedTasks.add(kind + ":" + t.id);
          if (kind !== "contents") t.awaitingResultSync = undefined;
        }
        syncingGroups.delete(key);
        persist();
        await flushStatuses(id);
        await flushStatuses(id, true);
      }
    };
    const jobControllers = new Map<string, AbortController>();
    const contextFor = (
      id: string,
      app?: string,
    ): {
      signal: AbortSignal;
      logResponse?: (body: string, httpStatus: number) => Promise<void>;
    } => {
      const key = id + ":" + app;
      if (app && !jobControllers.has(key))
        jobControllers.set(key, new AbortController());
      return {
        signal: AbortSignal.any([
          controller.signal,
          ...(app ? [jobControllers.get(key)!.signal] : []),
        ]),
      };
    };
    const failedCleanup = new Set<string>();
    const cleanupWorkflows = async (final: boolean, profileId?: string) => {
      for (const {task: workflow, applicationIds} of preparedWorkflows.values()) {
        if (profileId && workflow.profileId !== profileId) continue;
        if (["Done", "Cancelled", "Error"].includes(workflow.state)) continue;
        if (failedCleanup.has(workflow.profileId)) continue;
        if (cancelled) {
          workflow.state = "Cancelled";
          workflow.stage = "Cancelled";
          persist();
          continue;
        }
        const complete = (stage: string) => {
          workflow.state = final ? "Done" : "Running";
          workflow.stage = stage;
          if (!final) return;
          const live = applicationsFor(workflow.profileId, true, workflow.workflowScope?.date)
            .filter(app => applicationIds.has(app.id) && app.processingStatus !== "Not Valid");
          const issues = new Set(live.filter(app => generationSteps.some(step => !hasGenerationResult(app, step))).map(app => app.id));
          const liveIds = new Set(live.map(app => app.id));
          for (const task of touched) {
            if (task.profileId === workflow.profileId && liveIds.has(task.applicationId) &&
                (task.state === "Error" || task.state === "Cancelled")) issues.add(task.applicationId);
          }
          if (issues.size) {
            workflow.state = "Error";
            workflow.stage = "Workflow incomplete";
            workflow.error = `${issues.size} ${issues.size === 1 ? "job has" : "jobs have"} missing results or failed steps. Check the job statuses for details.`;
          }
        };
        if (!ops.remove || workflow.removeNotValid === false) {
          complete(
            workflow.removeNotValid === false
              ? final
                ? "Workflow complete; Not Valid rows retained"
                : "Pass complete; Not Valid rows retained"
              : final
                ? "Workflow complete"
                : "Pass complete",
          );
          persist();
          continue;
        }
        const scope = workflow.workflowScope || {};
        const rejected = new Set(
          tasks
            .filter(
              (task) =>
                task.profileId === workflow.profileId &&
                task.state === "Not Valid",
            )
            .map((task) => task.applicationId),
        );
        const invalid = applicationsFor(workflow.profileId, true, scope.date).filter(
          (app) =>
            (app.processingStatus === "Not Valid" ||
              rejected.has(app.id) ||
              desiredStatuses.get(workflow.profileId + ":" + app.id)
                ?.processingStatus === "Not Valid") &&
            (!scope.date || app.date === scope.date) &&
            (!scope.applicationIds || scope.applicationIds.includes(app.id)),
        );
        if (!invalid.length) {
          complete(final ? "Workflow complete" : "Pass complete");
          persist();
          continue;
        }
        workflow.stage = "Removing Not Valid results";
        persist();
        try {
          await retryGenerationOperation(
            () =>
              ops.locked(workflow.profileId, async () => {
                const keys = invalid.map((app) => app.id);
                const live = new Set(
                  applicationsFor(workflow.profileId, true).map(
                    (app) => app.id,
                  ),
                );
                const remaining = keys.filter((key) => live.has(key));
                if (remaining.length)
                  await ops.remove!(workflow.profileId, remaining);
                const after = new Set(
                  applicationsFor(workflow.profileId, true).map(
                    (app) => app.id,
                  ),
                );
                if (keys.some((key) => after.has(key)))
                  throw new Error(
                    "Not Valid rows were not removed from Google Sheets. Refresh this date and retry the workflow.",
                  );
              }),
            controller.signal,
          );
          complete(final
            ? "Workflow complete; Not Valid results removed"
            : "Pass complete; Not Valid results removed");
        } catch (error) {
          failedCleanup.add(workflow.profileId);
          workflow.state = "Error";
          workflow.stage = "Not Valid cleanup failed";
          workflow.error =
            "Not Valid cleanup failed: " + (error as Error).message;
        }
        persist();
      }
    };
    const verifyResults = async (profileId?: string) => {
      // Verify only the touched rows, after their independent writes finish.
      if (!cancelled && ops.reconcile) {
        const completed = [...touched].filter(
          (t) => t.action !== "contents" && t.state === "Done" && t.applicationId && !verifiedTasks.has(t.id) &&
            (!profileId || t.profileId === profileId),
        );
        const seen = new Set<string>();
        for (const t of completed) {
          if (cancelled) break;
          if (t.state !== "Done") continue;
          const context = contextFor(t.profileId, t.applicationId);
          const key = t.profileId + ":" + t.applicationId;
          verifiedTasks.add(t.id);
          if (seen.has(key)) continue;
          seen.add(key);
          t.stage = "Verifying Google Sheets";
          persist();
          try {
            await generationControl.run(context, () =>
              retryGenerationOperation(
                () => ops.reconcile!(t.profileId, t.applicationId),
                context.signal,
              ),
            );
            // A queued status flush can fail while this readback is awaiting Google.
            if (t.state === "Done") t.stage = "Verified";
          } catch (error) {
            t.state = "Error";
            t.retryableFailure = canRetryGeneration(error);
            t.retryAfterMs = (error as { retryAfterMs?: number }).retryAfterMs;
            t.error =
              "Saved, but final verification failed: " +
              (error as Error).message;
          }
          verifiedTasks.add(t.id);
          persist();
        }
      }
    };
    const taskLimit = repo.config().generationConcurrency;
    let activeTasks = 0;
    type Drain = { failure?: { cause: unknown }; active: number; hasWork: () => boolean; work: () => Promise<void>; done: () => void; fail: (error: unknown) => void };
    const drains = new Map<string, Drain>();
    // One global task budget. Rotate profiles after each claim so a large
    // profile cannot reserve the next available task slots ahead of its peers.
    const pump = () => {
      for (const [id, drain] of drains) {
        if (!drain.active && (drain.failure || !drain.hasWork())) {
          drains.delete(id);
          if (drain.failure) drain.fail(drain.failure.cause);
          else drain.done();
        }
      }
      while (activeTasks < taskLimit) {
        const next = [...drains].find(([id, drain]) => !drain.failure && slots.allowsTask(id) && drain.hasWork());
        if (!next) break;
        const [id, drain] = next;
        drains.delete(id);
        drains.set(id, drain);
        activeTasks++;
        drain.active++;
        void profileRequestContext.run(batch.rateLimited, () => generationControl.exit(drain.work)).catch(error => {
          drain.failure = { cause: error };
        }).finally(() => { activeTasks--; drain.active--; pump(); });
      }
    };
    const runProfile = async (profileScope: string) => {
      const isQueuedHere = (task: CareerBatchTask) => task.state === "Queued" && task.profileId === profileScope;
      if (!tasks.some(isQueuedHere)) return;
      while (true) {
        const work = async () => {
          const t = tasks.find(isQueuedHere);
          if (!t) return;
          if (cancelled) {
            t.state = "Cancelled";
            persist();
            return;
          }
          t.state = "Running";
          touched.add(t);
          let starting = true;
          const progress = (stage: string) => {
            t.stage = stage;
            persist(starting);
            starting = false;
          };
          progress(
            t.action === "salary"
              ? "Generating salary"
              : "Starting " + t.action,
          );
          const context = contextFor(t.profileId, t.applicationId);
          try {
            assertProfileWritable(repo.profile(t.profileId));
            if (["salary", "tailor", "workflow", "contents"].includes(t.action)) protectingProfiles.add(t.profileId);
            const retryable = ["salary", "tailor", "workflow", "ats"].includes(
              t.action,
            );
            for (
              let attempt = 1;
              attempt <= (retryable ? 4 : 1);
              attempt++
            ) {
              t.attempt = attempt;
              persist();
              try {
                context.signal.throwIfAborted();
                if (t.action === "contents" || (t.action === "tailor" && t.fillDocumentContents))
                  contentProfiles.add(t.profileId);
                if (["salary", "tailor", "workflow", "contents"].includes(t.action) && ops.protectGeneration && repo.generationProtectionEnabled(t.profileId)) {
                  progress("Checking Google Sheet protection");
                  await ops.protectGeneration(t.profileId);
                }
                if (ops.generationStatuses && t.applicationId && ["salary", "tailor", "contents"].includes(t.action)) {
                  progress("Publishing job processing status to Sheets");
                  await flushProgress(t.profileId, t.applicationId);
                }
                context.logResponse = (body, status) =>
                  ops.responseLogger?.(
                    t.profileId,
                    t.applicationId,
                    t.action === "salary" || t.action === "ats" ? t.action : "documents",
                    attempt,
                    body,
                    status,
                  ) || Promise.resolve();
                await generationControl.run(context, async () => {
                  const signal = context.signal;
                  signal.throwIfAborted();
                  if (
                    t.applicationId &&
                    ["salary", "tailor"].includes(t.action)
                  ) {
                    const app = repo.application(
                      t.profileId,
                      t.applicationId,
                      true,
                    );
                    if (app.processingStatus === "Not Valid")
                      throw new CareerNotValidError(
                        app.error || undefined,
                      );
                  }
                  if (t.action === "workflow") {
                    progress("Refreshing Links before generation");
                    const scope = t.workflowScope || {};
                    const selectedIds = scope.applicationIds && new Set(scope.applicationIds);
                    const inScope = (app: CareerApplication) =>
                      (!scope.date || app.date === scope.date) && (!selectedIds || selectedIds.has(app.id));
                    ops.debug?.(
                      `[Workflow / ${t.profileId}] START; date=${scope.date || "selected job dates"}; scope=${scope.applicationIds ? scope.applicationIds.length + " selected/copied IDs" : "all date rows"}; onlyEmptyOrFailed=${!!t.onlyMissingOrFailed}`,
                    );
                    const dates = scope.date
                      ? [scope.date]
                      : [...new Set(applicationsFor(t.profileId, true).filter(inScope).map(a => a.date))];
                    const readScope = () => applicationsFor(t.profileId, true, scope.date).filter(inScope);
                    const fresh = await ops.locked(t.profileId, async () => {
                      signal.throwIfAborted();
                      let formattingSince = performance.now();
                      if (ops.syncDate && dates.length)
                        for (const date of dates) {
                          signal.throwIfAborted();
                          progress("Reading job rows and formatting for " + date);
                          await ops.syncDate(t.profileId, date);
                        }
                      else {
                        await ops.sync(t.profileId);
                        // A full pull can move archived rows and restart recalculation.
                        formattingSince = performance.now();
                      }
                      signal.throwIfAborted();
                      let candidates = readScope();
                      if (ops.removeRed && candidates.length) {
                        const remaining = Math.ceil(5000 - (performance.now() - formattingSince));
                        if (remaining > 0) {
                          progress("Waiting for Google Sheets conditional formatting");
                          await waitGenerationDelay(remaining, signal);
                        }
                        signal.throwIfAborted();
                        progress("Checking current formatting on " + candidates.length + " job rows");
                        const removed = await ops.removeRed(
                          t.profileId,
                          candidates.map((a) => a.id),
                          progress,
                        );
                        ops.debug?.(
                          `[Workflow / ${t.profileId}] red cleanup complete; checked ${candidates.length} scoped rows; removed ${removed}`,
                        );
                        if (removed !== 0) candidates = readScope();
                      }
                      const invalid = candidates.filter(a => a.processingStatus === "Not Valid");
                      if (
                        invalid.length &&
                        ops.remove &&
                        t.removeNotValid !== false
                      ) {
                        progress(
                          "Removing Not Valid jobs before generation",
                        );
                        await ops.remove(
                          t.profileId,
                          invalid.map((a) => a.id),
                        );
                        candidates = readScope();
                      }
                      return candidates;
                    });
                    signal.throwIfAborted();
                    preparedWorkflows.set(t.id, {task: t, applicationIds: new Set(fresh.map(app => app.id))});
                    if (!fresh.length) {
                      progress(
                        "No jobs remain after refreshing Links and removing red rows",
                      );
                      return;
                    }
                    const planned = fresh
                      .filter(
                        (app) => app.processingStatus !== "Not Valid",
                      )
                      .flatMap((app) =>
                        generationSteps
                          .filter(
                            (kind) =>
                              !t.onlyMissingOrFailed ||
                              needsGeneration(t.profileId, app, kind),
                          )
                          .map((action) => ({ app, action })),
                      );
                    if(t.evaluateAts) {
                      for(const app of fresh) {
                        if(app.processingStatus==="Not Valid"||planned.some(item=>item.app.id===app.id&&item.action==="tailor")||!ops.hasAtsCandidate?.(t.profileId,app.id))continue;
                        tasks.push({id:randomUUID(),profileId:t.profileId,applicationId:app.id,action:"ats",aggressive:t.aggressive,state:"Queued",error:""});
                      }
                    }
                    const salaryCount = planned.filter(
                      (item) => item.action === "salary",
                    ).length;
                    const documentCount = planned.filter(
                      (item) => item.action === "tailor",
                    ).length;
                    const notValidCount = fresh.filter(
                      (app) => app.processingStatus === "Not Valid",
                    ).length;
                    const details = `scoped rows=${fresh.length}; salary queued=${salaryCount}; documents queued=${documentCount}; Not Valid skipped=${notValidCount}; salary already complete=${fresh.length - notValidCount - salaryCount}; documents already complete=${fresh.length - notValidCount - documentCount}`;
                    ops.debug?.(
                      `[Workflow / ${t.profileId}] PLAN ${details}`,
                    );
                    progress(
                      planned.length
                        ? `Queued ${salaryCount} salaries and ${documentCount} resume/cover-letter tasks`
                        : `No empty or failed results in ${fresh.length} scoped jobs`,
                    );
                    const keys = new Set(planned.map(({ app, action }) => app.id + ":" + action));
                    tasks = tasks.filter(
                      (other) =>
                        !(
                          other.profileId === t.profileId &&
                          keys.has(other.applicationId + ":" + other.action) &&
                          !["Queued", "Running"].includes(other.state)
                        ),
                    );
                    for (const { app } of planned)
                      currentJobs.add(t.profileId + ":" + app.id);
                    for (const { app, action } of planned)
                      tasks.push({
                        id: randomUUID(),
                        profileId: t.profileId,
                        applicationId: app.id,
                        action,
                        aggressive: t.aggressive,
                        fillDocumentContents: action === "tailor" && t.fillDocumentContents,
                        evaluateAts: action==="tailor"&&t.evaluateAts,
                        state: "Queued",
                        error: "",
                      });
                    persist();
                    wakeWorkers();
                  } else if (t.action === "salary")
                    await ops.salary(
                      t.profileId,
                      t.applicationId,
                      signal,
                      progress,
                    );
                  else if (t.action === "tailor") {
                    const result = await ops.generate(
                      t.profileId,
                      t.applicationId,
                      signal,
                      progress,
                      (t.attempt || 1) > 1 || t.reuseGenerated,
                    );
                    if (result.syncError)
                      throw new Error(
                        "Documents saved; " + result.syncError,
                      );
                  } else if (t.action === "contents") {
                    if (!ops.fillDocumentContents) throw new Error("Document content syncing is unavailable.");
                    progress("Document contents queued for profile batch sync");
                  } else if(t.action==="ats"){
                    const app=repo.application(t.profileId,t.applicationId,true);
                    if(app.processingStatus==="Not Valid")throw new CareerNotValidError(app.error||undefined);
                    if(!ops.evaluateAts)throw new Error("ATS evaluation is unavailable.");
                    progress("Evaluating resume against job description");
                    await ops.evaluateAts(t.profileId,t.applicationId,signal);
                  } else if (t.action === "prepare")
                    await ops.locked(t.profileId, async () => {
                      const result = await validateApplication(
                        repo.profile(t.profileId),
                        repo.application(t.profileId, t.applicationId),
                      );
                      signal.throwIfAborted();
                      await saveChecked(t.profileId, result);
                      if (result.validity !== "Valid")
                        throw new Error(result.validityReason);
                    });
                  else
                    await ops.locked(t.profileId, () =>
                      ops.sync(t.profileId),
                    );
                });
                break;
              } catch (error) {
                if (
                  cancelled ||
                  context.signal.aborted ||
                  !canRetryGeneration(error) ||
                  !retryable ||
                  attempt === 4
                )
                  throw error;
                progress(
                  "Retry " +
                    attempt +
                    "/3 after: " +
                    (error as Error).message.slice(0, 180),
                );
                await waitGenerationRetry(error, attempt, context.signal);
              }
            }
            // A parallel task may have invalidated this job while an operation ignored cancellation.
            context.signal.throwIfAborted();
            if (
              t.applicationId &&
              ["salary", "tailor"].includes(t.action)
            ) {
              const live = repo.application(
                t.profileId,
                t.applicationId,
                true,
              );
              if (live.processingStatus === "Not Valid")
                throw new CareerNotValidError(live.error || undefined);
            }
            t.state =
              t.action === "workflow" && preparedWorkflows.has(t.id)
                ? "Running"
                : "Done";
            if (ops.generationResults && (t.action === "salary" || t.action === "tailor"))
              t.awaitingResultSync = true;
            if(t.action==="tailor"&&t.evaluateAts) {
              tasks.push({id:randomUUID(),profileId:t.profileId,applicationId:t.applicationId,action:"ats",aggressive:t.aggressive,state:"Queued",error:""});
              wakeWorkers();
            }
            t.retryableFailure = false;
            t.error = "";
            t.stage =
              t.action === "workflow"
                ? t.stage?.startsWith("No jobs") ||
                  t.stage?.startsWith("No empty")
                  ? t.stage
                  : "Links refreshed; generating and syncing results"
                : "Saved";
          } catch (error) {
            if (
              isCareerNotValid(error) ||
              isCareerNotValid(context.signal.reason)
            ) {
              t.state = "Not Valid";
              t.error = (
                (isCareerNotValid(context.signal.reason)
                  ? context.signal.reason
                  : error) as Error
              ).message;
              t.stage = "Not Valid";
              jobControllers
                .get(t.profileId + ":" + t.applicationId)
                ?.abort(error);
              for (const other of tasks)
                if (
                  other !== t &&
                  other.profileId === t.profileId &&
                  other.applicationId === t.applicationId &&
                  ["Queued", "Done", "Error", "Cancelled"].includes(
                    other.state,
                  )
                ) {
                  other.state = "Not Valid";
                  other.error = t.error;
                  other.stage = "Not Valid";
                }
            } else {
              t.retryableFailure = canRetryGeneration(error);
              t.retryAfterMs = (
                error as { retryAfterMs?: number }
              ).retryAfterMs;
              t.state =
                cancelled ||
                context.signal.aborted ||
                (error as Error).name === "AbortError"
                  ? "Cancelled"
                  : "Error";
              t.error =
                t.state === "Cancelled"
                  ? stopReason || "Cancelled"
                  : (error as Error).message.slice(0, 2000);
              t.stage = t.state;
            }
          }
          persist();
          if (["salary", "tailor"].includes(t.action))
            await finishGenerationGroup(
              t.profileId,
              t.action as "salary" | "tailor",
            );
        };
        await new Promise<void>((done, fail) => {
          drains.set(profileScope, { active: 0, hasWork: () => tasks.some(isQueuedHere), work, done, fail });
          queueMicrotask(pump);
        });
        await finishGenerationGroup(profileScope, "contents");
        await flushStatuses(profileScope);
        finalizingProfiles.add(profileScope);
        await verifyResults(profileScope);
        await cleanupWorkflows(false, profileScope);
        await flushStatuses(profileScope);
        let repeat = tasks.filter(
          (task) =>
            task.aggressive &&
            task.retryableFailure &&
            task.state === "Error" &&
            task.profileId === profileScope &&
            (["salary", "tailor", "contents", "ats"].includes(task.action) ||
              (task.action === "workflow" && !preparedWorkflows.has(task.id))),
        );
        const liveByProfile = new Map<string, Set<string>>();
        repeat = repeat.filter((task) => {
          if (failedCleanup.has(task.profileId)) return false;
          // A startup failure has no application ID yet. Retry protection and
          // refresh before releasing this profile or starting the next one.
          if (task.action === "workflow") return true;
          if (!liveByProfile.has(task.profileId))
            liveByProfile.set(
              task.profileId,
              new Set(
                applicationsFor(task.profileId, true)
                  .filter((app) => app.processingStatus !== "Not Valid")
                  .map((app) => app.id),
              ),
            );
          return (
            task.state === "Error" &&
            !!liveByProfile.get(task.profileId)?.has(task.applicationId)
          );
        });
        if (cancelled || !repeat.length) {
          // New work may have arrived while verification/cleanup awaited Sheets.
          if (tasks.some(task => task.profileId === profileScope && task.state === "Queued")) {
            finalizingProfiles.delete(profileScope);
            continue;
          }
          await cleanupWorkflows(true, profileScope);
          await flushStatuses(profileScope);
          finalizingProfiles.delete(profileScope);
          if (tasks.some(task => task.profileId === profileScope && task.state === "Queued")) {
            continue;
          }
          // Finished profiles must not republish statuses or re-enter cleanup
          // after their sheet is unlocked for the bidder.
          for (const key of currentJobs) if (key.startsWith(profileScope + ":")) {
            currentJobs.delete(key); published.delete(key); desiredStatuses.delete(key);
          }
          pendingStatus.delete(profileScope);
          try {
            if (protectingProfiles.delete(profileScope)) await ops.releaseProtection?.(profileScope);
            contentProfiles.delete(profileScope);
          }
          catch (error) {
            protectingProfiles.add(profileScope);
            stopReason = (error as Error).message;
            cancelled = true;
            controller.abort();
            for (const task of tasks) if (task.state === "Queued") task.state = "Cancelled";
            persist();
          }
          if (!tasks.some(task => task.profileId === profileScope && task.state === "Queued"))
            publishSheetUpdates(profileScope);
          if (tasks.some(isQueuedHere)) continue;
          break;
        }
        finalizingProfiles.delete(profileScope);
        for (const task of repeat) {
          task.retryCycle = (task.retryCycle || 0) + 1;
          task.state = "Queued";
          task.stage = "Waiting for aggressive retry pass " + task.retryCycle;
        }
        persist();
        try {
          await waitGenerationRetry(
            {
              retryAfterMs: Math.max(
                ...repeat.map((task) =>
                  Math.max(
                    task.retryAfterMs || 0,
                    Math.min(
                      30000,
                      1000 * 2 ** Math.min((task.retryCycle || 1) - 1, 5),
                    ),
                  ),
                ),
              ),
            },
            1,
            controller.signal,
          );
        } catch (error) {
          if (cancelled || controller.signal.aborted) break;
          throw error;
        }
        for (const task of repeat) {
          if (task.state !== "Queued") continue;
          task.error = "";
          task.reuseGenerated = true;
          syncedTasks.delete(task.action + ":" + task.id);
          syncedTasks.delete("contents:" + task.id);
          verifiedTasks.delete(task.id);
        }
        persist();
      }
    };
    const sessions = new Map<string, Promise<void>>();
    const admitProfiles = () => {
      for (const id of new Set(tasks.filter(task => task.state === "Queued").map(task => task.profileId))) {
        if (sessions.has(id)) continue;
        const session = Promise.resolve().then(() => slots.run(id, () => runProfile(id)))
          .catch(error => {
            stopReason = error instanceof Error ? error.message : String(error);
            for (const task of tasks) {
              if (task.profileId === id && (task.state === "Queued" || task.state === "Running")) {
                task.state = "Error";
                task.error = stopReason;
              }
            }
            finalizingProfiles.delete(id);
          })
          .finally(() => sessions.delete(id));
        sessions.set(id, session);
      }
      pump();
    };
    try {
      slots.onCapacity = pump;
      wakeWorkers = admitProfiles;
      do {
        admitProfiles();
        await Promise.all(sessions.values());
      } while (sessions.size || tasks.some(task => task.state === "Queued"));
      await flushStatuses();
      await verifyResults();
      // Cleanup is the final workflow step, after BOTH result groups and readbacks.
      // Task outcomes remain authoritative if a sheet readback contained an older status.
      await flushStatuses();
      await cleanupWorkflows(true);
    } finally {
      slots.onCapacity = undefined;
      wakeWorkers = () => {};
      finalizingProfiles.clear();
      try { await flushStatuses(); } catch (error) { stopReason = "Final status sync failed: " + (error as Error).message; }
      for (const id of [...protectingProfiles]) {
        protectingProfiles.delete(id);
        try { await ops.releaseProtection?.(id); contentProfiles.delete(id); }
        catch (error) { stopReason = (error as Error).message + ". Uncheck Protect Google Sheets during generation to retry unlocking."; }
      }
      for (const id of sheetUpdates.keys()) publishSheetUpdates(id);
      batch.finish(cancelled);
      running = false;
      // Completed history stays visible, but must not republish over a later Sheet refresh.
      const stillActive = new Set(
        tasks
          .filter((t) => ["Queued", "Running"].includes(t.state))
          .map((t) => t.profileId + ":" + t.applicationId),
      );
      for (const key of currentJobs)
        if (!stillActive.has(key)) {
          currentJobs.delete(key);
          published.delete(key);
          desiredStatuses.delete(key);
        }
      persist();
      // A new request may have arrived during final verification.
      if (tasks.some((t) => t.state === "Queued")) void run();
    }
  }
  const startBatch = (kind: unknown, value: unknown, selection: unknown, scopeValue: unknown) => {
    const scope = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        allForDate: z.boolean().optional(),
        aggressive: z.boolean().optional(),
        onlyMissingOrFailed: z.boolean().optional(),
        removeNotValid: z.boolean().optional(),
        fillDocumentContents: z.boolean().optional(),
        evaluateAts: z.boolean().optional(),
      })
      .optional()
      .parse(scopeValue);
    if (running && cancelled)
      throw new Error(
        "Cancellation is finishing. Wait before starting another batch.",
      );
    const targets = profiles(value, false);
    if (
      [...syncingGroups].some((key) =>
        targets.some((id) =>
          ["salary", "tailor"].includes(String(kind))
            ? key === id + ":" + kind
            : key.startsWith(id + ":"),
        ),
      )
    )
      throw new Error(
        "This profile is syncing generated results to Google Sheets. Wait for that sync to finish.",
      );
    const selected =
      selection === undefined
        ? undefined
        : z.array(uuid).max(50000).parse(selection);
    const pending: CareerBatchTask[] = [];
    const add = (
      profileId: string,
      applicationId: string,
      mode: CareerBatchTask["action"],
      options?: Pick<CareerBatchTask, "evaluateAts" | "fillDocumentContents">,
    ) => {
      for (const operation of mode === "workflow"
        ? (["salary", "tailor"] as const)
        : [mode]) {
        if (
          [...tasks, ...pending].some(
            (t) =>
              t.profileId === profileId &&
              t.applicationId === applicationId &&
              t.action === operation &&
              ["Running", "Queued"].includes(t.state),
          )
        )
          continue;
        if (
          applicationId &&
          ["salary", "tailor"].includes(operation) &&
          repo.application(profileId, applicationId, true).processingStatus ===
            "Not Valid"
        )
          continue;
        if (
          scope?.onlyMissingOrFailed &&
          applicationId &&
          ["salary", "tailor"].includes(operation) &&
          !needsGeneration(
            profileId,
            repo.application(profileId, applicationId, true),
            operation as "salary" | "tailor",
          )
        )
          continue;
        pending.push({
          aggressive: scope?.aggressive,
          fillDocumentContents: operation === "tailor" && (options?.fillDocumentContents ?? scope?.fillDocumentContents),
          evaluateAts: operation === "tailor" && options?.evaluateAts,
          id: randomUUID(),
          profileId,
          applicationId,
          action: operation,
          reuseGenerated:
            kind === "retry" ||
            (applicationId &&
              repo.application(profileId, applicationId, true)
                .processingStatus === "Failed") ||
            undefined,
          state: "Queued",
          error: "",
        });
      }
    };
    if (kind === "retry") {
      const latest = new Map(tasks.map(t => [t.profileId + ":" + t.applicationId + ":" + t.action, t]));
      for (const t of tasks.filter(
        (t) =>
          t.state === "Error" &&
          t.applicationId &&
          targets.includes(t.profileId) &&
          (!selected || selected.includes(t.applicationId)),
      ))
        add(t.profileId, t.applicationId, t.action, t);
      for (const id of targets)
        for (const app of applicationsFor(id, true)) {
          if (selected && !selected.includes(app.id)) continue;
          const previousSteps = generationSteps.map(step => latest.get(id + ":" + app.id + ":" + step));
          const knownFailure = previousSteps.some(task => task?.state === "Error");
          for (const step of generationSteps) {
            const previous = latest.get(id + ":" + app.id + ":" + step);
            const status = generationStepStatus(app, step, previous);
            if ((selected && status === "Missing") ||
                (status === "Failed" && (!knownFailure || app.generationStatus?.[step] === "Failed"))) add(id, app.id, step);
          }
        }
      if (!pending.length) throw new Error("No failed jobs selected.");
    } else {
      const mode = action.parse(kind);
      if (["workflow", "tailor"].includes(mode))
        for (const id of targets) ops.validateDocuments?.(id);
      if (
        tasks.some(
          (t) =>
            targets.includes(t.profileId) &&
            ["Queued", "Running"].includes(t.state) &&
            (mode === "workflow" ||
              t.action === "workflow" ||
              t.action === mode),
        )
      )
        throw new Error(
          "This operation is already running for a selected profile.",
        );
      if (mode === "workflow") {
        for (const id of targets) {
          const memberIds = !scope?.allForDate && selected
            ? new Set(applicationsFor(id, true).map(app => app.id))
            : undefined;
          const chosen = memberIds && selected?.filter(key => memberIds.has(key));
          if (!scope?.allForDate && chosen && !chosen.length) continue;
          pending.push({
            id: randomUUID(),
            profileId: id,
            applicationId: "",
            action: "workflow",
            aggressive: scope?.aggressive,
            onlyMissingOrFailed: scope?.onlyMissingOrFailed,
            removeNotValid: scope?.removeNotValid,
            fillDocumentContents: scope?.fillDocumentContents,
            evaluateAts: scope?.evaluateAts,
            state: "Queued",
            error: "",
            workflowScope: {
              date: scope?.date || (scope?.allForDate ? profileToday(repo.profile(id)) : undefined),
              applicationIds: scope?.allForDate ? undefined : chosen,
            },
          });
        }
      } else
        for (const id of targets)
          for (const app of mode === "sync"
            ? [{ id: "" }]
            : applicationsFor(id).filter(
                (a) => !selected || selected.includes(a.id),
              ))
            add(id, app.id, mode);
      if (!pending.length)
        throw new Error(
          "No eligible empty/failed jobs remain, or these operations are already queued or running.",
        );
    }
    for (const task of pending)
      if (task.applicationId && ["salary", "tailor"].includes(task.action))
        currentJobs.add(task.profileId + ":" + task.applicationId);
    const activeProfiles = new Set(generationProfiles());
    const keepTask = (t: CareerBatchTask) => ["Queued", "Running"].includes(t.state) || activeProfiles.has(t.profileId);
    const history = tasks.filter(t => ["Queued", "Running"].includes(t.state) || !pending.some(n =>
      n.profileId === t.profileId && n.applicationId === t.applicationId && n.action === t.action));
    tasks = [
      ...history.filter(t => !keepTask(t)).slice(-500),
      ...history.filter(keepTask),
      ...pending,
    ];
    persist();
    wakeWorkers();
    void run();
  };
  handle("career:batch:start", startBatch);
  handle("career:batch:cancel", () => {
    cancelled = true;
    controller.abort();
    for (const task of tasks)
      if (task.state === "Queued") {
        task.state = "Cancelled";
        task.stage = "Cancelled";
      }
    persist();
  });
  const importRows = async (value: unknown, text: unknown, html: unknown, dateValue: unknown, destinationSheetId?: string) => {
    const importDate =
      dateValue === undefined
        ? undefined
        : z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .parse(dateValue);
    const targets = profiles(value),
      rows = parseTsv(z.string().max(10_000_000).parse(text)),
      excluded = html
        ? excludedClipboardLinks(z.string().max(10_000_000).parse(html))
        : new Set<string>();
    if (
      tasks.some(
        (t) =>
          targets.includes(t.profileId) &&
          ["Queued", "Running"].includes(t.state),
      )
    )
      throw new Error(
        "Wait for generation in the selected profiles before copying.",
      );
    const results = await Promise.all(targets.map(id => slots.run(id, async () => {
      let imported = 0, skipped = 0;
      const applications: string[] = [],
        duplicates: CareerImportMatch[] = [],
        errors: { profileId: string; message: string }[] = [];
      try {
        let pending = importLogRows(id, rows, [], {
          date: importDate || profileToday(repo.profile(id)),
          forceDate: true,
          inferColumns: true,
          preserveRows: true,
          excluded,
        }).map((row) => ({ ...row, id: randomUUID() }));
        if (!pending.length) return {imported, skipped, applications, duplicates, errors};
        if (ops.append) {
          const added = await ops.locked(id, async () => {
            if (destinationSheetId) {
              const profile = repo.profile(id);
              assertProfileWritable(profile);
              if (profile.sheetId !== destinationSheetId) throw new Error("This profile's destination sheet changed.");
              const known = await ops.existingJobLinkUrls?.(id) ??
                new Set(applicationsFor(id, true).map(job => normalizedJobUrl(job.url)));
              pending = pending.filter(job => {
                const key = normalizedJobUrl(job.url);
                if (known.has(key)) { skipped++; return false; }
                known.add(key);
                return true;
              });
            }
            if (!pending.length) return 0;
            ops.linksAdding?.(id, pending);
            return ops.append!(id, pending);
          });
          imported += added;
          skipped += pending.length - added;
          duplicates.push(...(ops.importDuplicates?.(id) || []));
          const copiedIds = new Set<string>(pending.map(app => app.id));
          for (const row of applicationsFor(id, true))
            if (copiedIds.has(row.id)) applications.push(row.id);
        } else {
          ops.linksAdding?.(id, pending);
          for (const row of pending) {
            repo.saveApplication(row);
            applications.push(row.id);
            imported++;
          }
        }
      } catch (error) {
        errors.push({ profileId: id, message: (error as Error).message });
      }
      return { imported, skipped, applications, errors, duplicates };
    })));
    return {
      imported: results.reduce((sum, result) => sum + result.imported, 0),
      skipped: results.reduce((sum, result) => sum + result.skipped, 0),
      applications: results.flatMap(result => result.applications),
      errors: results.flatMap(result => result.errors),
      duplicates: results.flatMap(result => result.duplicates),
    };
  };
  handle("career:batch:import", (value, text, html, date) => importRows(value, text, html, date));
  handle("career:batch:remove", async (value, selection, flaggedOnly) => {
    const targets = profiles(value),
      selected =
        selection === undefined
          ? undefined
          : z.array(uuid).max(50000).parse(selection),
      flagged = z.boolean().parse(flaggedOnly ?? false);
    if (
      tasks.some(
        (t) =>
          targets.includes(t.profileId) &&
          ["Queued", "Running"].includes(t.state),
      )
    )
      throw new Error(
        "Wait for generation in the selected profiles before removing jobs.",
      );
    const counts = await Promise.allSettled(targets.map(id => slots.run(id, async () => {
      const apps = applicationsFor(id),
        rules = jobRuleReasons(repo.profile(id), apps),
        keys = apps
          .filter(
            (a) =>
              (!selected || selected.includes(a.id)) &&
              (!flagged || !!rules.get(a.id)?.length),
          )
          .map((a) => a.id);
      if (!keys.length) return 0;
      if (ops.remove) return ops.locked(id, () => ops.remove!(id, keys));
      repo.deleteApplications(id, keys);
      return keys.length;
    })));
    return counts.reduce((total, result) => {
      if (result.status === "rejected") throw result.reason;
      return total + result.value;
    }, 0);
  });
  return {
    importSourceRows: (id: string, sheetId: string, tsv: string, date: string) => importRows([id], tsv, "", date, sheetId),
    startImportedWorkflow: (id: string, date: string, options: Pick<CareerJobPreferences, "aggressive" | "removeNotValid" | "fillDocumentContents" | "evaluateAts">) =>
      startBatch("workflow", [id], undefined, { ...options, date, allForDate: true, onlyMissingOrFailed: true }),
    running: () => running,
    generationProfiles,
    protectionProfiles: () => [...new Set([
      ...protectingProfiles,
      ...tasks.filter(t => ["salary", "tailor", "workflow", "contents"].includes(t.action) && t.state === "Running").map(t => t.profileId),
      ...[...syncingGroups].map(key => key.split(":")[0]),
      ...finalizingProfiles,
    ])],
    active: (id: string) =>
      tasks.some(
        (t) => t.profileId === id && ["Queued", "Running"].includes(t.state),
      ),
    flushStatuses,
    generationStatusesFor: (apps: CareerApplication[]) => {
      const latest = new Map(tasks.filter(task => task.action === "salary" || task.action === "tailor")
        .map(task => [task.applicationId + ":" + task.action, task]));
      return apps.map(app => ({
        ...app,
        generationStatus: jobGenerationStatuses(app, {
          tailor: latest.get(app.id + ":tailor"),
          salary: latest.get(app.id + ":salary"),
        }),
      }));
    },
    clearTasks: (
      id: string,
      selected: string[],
      kind: "salary" | "documents" | "all",
    ) => {
      const keys = new Set(selected);
      tasks = tasks.filter(
        (t) => !(t.profileId === id && keys.has(t.applicationId) &&
          (t.state === "Not Valid" || kind === "all" ||
            (kind === "salary" ? t.action === "salary" : ["tailor", "contents", "ats"].includes(t.action)))),
      );
      for (const applicationId of selected) {
        const key = id + ":" + applicationId;
        currentJobs.delete(key);
        published.delete(key);
        desiredStatuses.delete(key);
        pendingStatus.get(id)?.delete(applicationId);
      }
      persist();
    },
  };
}
