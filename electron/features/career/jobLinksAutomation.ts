import { z } from "zod";
import { zonedCallInput } from "../../../shared/careerCallTime";
import { normalizeProfileTimezone } from "../../../shared/careerTimezones";
import { assertProfileWritable } from "../../../shared/careerReadiness";
import { normalizedJobUrl } from "../../../shared/careerRules";
import type { CareerRepository } from "./repository";
import { jobLinksSourceSchema, jobSourceSheet, type JobLinksSource, type SourceJobRow } from "./jobLinksSource";

const profileId = z.string().uuid();
const dailyTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 09:00.");
const importDate = z.string().date().optional();
const requestSchema = z.object({
  source: jobLinksSourceSchema,
  time: dailyTime.nullable(),
  timeZone: z.string().trim().min(1).max(100).optional(),
}).strict();
type Route = {
  source: JobLinksSource;
  destinationSheetId: string;
  time: string | null;
  timeZone: string;
  seen: string[];
  manualImport?: { date: string };
  pendingWorkflowDate?: string;
  lastAttemptAt?: number;
  lastCompletedDate?: string;
  stage?: string;
  lastResult?: {
    imported: number; candidates: number; workflowQueued: boolean; date: string;
    sourceLinks?: number; previouslySeen?: number;
  };
  lastError?: string;
};
const settingsKey = "job-links:daily-routes";
const retryDelay = 15 * 60 * 1000;

function describeRoute(route?: Route, running = false) {
  if (!route) return null;
  const { seen, manualImport, ...summary } = route;
  const importStatus = running ? "Running" : manualImport ? "Queued" : route.lastError ? "Failed" : route.lastResult ? "Completed" : "Idle";
  return { ...summary, importStatus, queuedDate: manualImport?.date, knownLinks: seen.length };
}

export function registerJobLinksAutomation(
  handle: (channel: string, callback: (...args: any[]) => unknown) => void,
  repo: CareerRepository,
  options: {
    readRows: (id: string, source: JobLinksSource) => Promise<SourceJobRow[]>;
    importRows: (id: string, sheetId: string, rows: SourceJobRow[], date: string) => Promise<{ imported: number }>;
    queueWorkflow: (id: string, date: string) => void;
    profileBusy?: (id: string) => boolean;
    log: (message: string) => void;
    clock?: () => number;
  },
) {
  const db = repo.db;
  const clock = options.clock ?? Date.now;
  const read = (): Record<string, Route> => {
    const row = db.connection.prepare("SELECT data FROM career_settings WHERE key=?").get(settingsKey);
    return row ? JSON.parse(String(row.data)) : {};
  };
  const write = (routes: Record<string, Route>) => {
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data")
      .run(settingsKey, JSON.stringify(routes));
  };
  const save = (id: string, route: Route) => db.transaction(() => write({ ...read(), [id]: route }));
  const running = new Set<string>();
  const run = async (id: string, route: Route, copiesFinished: () => Promise<void>, selectedDate?: string) => {
    if (running.has(id)) throw new Error("Job Links import is already running for this profile.");
    const profile = repo.profile(id);
    assertProfileWritable(profile);
    if (profile.sheetId !== route.destinationSheetId) throw new Error("The profile's destination sheet changed. Save the Job Links route again.");
    running.add(id);
    try {
      const attemptedAt = clock();
      const date = selectedDate ?? zonedCallInput(attemptedAt, normalizeProfileTimezone(profile.timezone)).slice(0, 10);
      const setStage = (stage: string) => {
        route = { ...route, stage };
        save(id, route);
      };
      route = { ...route, lastAttemptAt: attemptedAt, lastError: undefined, stage: undefined };
      save(id, route);
      let workflowQueued = false;
      const pendingDate = route.pendingWorkflowDate;
      if (pendingDate) {
        setStage("Waiting for the other imports before queuing workflow");
        await copiesFinished();
        setStage("Queue workflow");
        options.queueWorkflow(id, pendingDate);
        const result = { imported: 0, candidates: 0, ...route.lastResult, workflowQueued: true, date: pendingDate };
        save(id, { ...route, stage: undefined, manualImport: undefined, lastAttemptAt: undefined, pendingWorkflowDate: undefined, lastResult: result, lastError: undefined });
        return result;
      }
      const seen = new Set(route.seen);
      setStage("Read source spreadsheet");
      const source = await options.readRows(id, route.source);
      const rows = route.manualImport ? source : source.filter(row => !seen.has(normalizedJobUrl(row[2])));
      const counts = { sourceLinks: source.length, previouslySeen: source.length - rows.length, candidates: rows.length };
      if (rows.length) setStage("Copy source rows to the destination");
      const imported = rows.length ? await options.importRows(id, route.destinationSheetId, rows, date) : { imported: 0 };
      const summary = { imported: imported.imported, ...counts, date };
      for (const row of rows) seen.add(normalizedJobUrl(row[2]));
      if (route.source.runWorkflow && imported.imported) {
        // Checkpoint the import before starting generation so a failed queue request can be retried.
        route = {
          ...route, seen: [...seen], pendingWorkflowDate: date,
          lastResult: { ...summary, workflowQueued: false },
        };
        setStage("Waiting for the other imports before queuing workflow");
        await copiesFinished();
        setStage("Queue workflow");
        options.queueWorkflow(id, date);
        workflowQueued = true;
      }
      const result = { ...summary, workflowQueued };
      save(id, {
        ...route, stage: undefined, manualImport: undefined, seen: [...seen], pendingWorkflowDate: undefined, lastError: undefined, lastResult: result,
        lastCompletedDate: selectedDate ? route.lastCompletedDate : zonedCallInput(attemptedAt, route.timeZone).slice(0, 10),
      });
      return result;
    } catch (error) {
      const message = (route.stage ? route.stage + ". " : "") + (error as Error).message;
      save(id, { ...route, stage: undefined, manualImport: undefined, lastError: message.slice(0, 500) });
      throw new Error(message);
    } finally {
      running.delete(id);
    }
  };

  const startGroup = (entries: { id: string; route: Route; name: string }[]) => {
    const remaining = new Set(entries.map(item => item.id));
    let finishCopies!: () => void;
    const copied = new Promise<void>(resolve => { finishCopies = resolve; });
    return Promise.all(entries.map(async ({ id, route, name }) => {
      const copiesFinished = () => {
        remaining.delete(id);
        if (!remaining.size) finishCopies();
        return copied;
      };
      try { await run(id, route, copiesFinished, route.manualImport?.date); }
      catch (error) {
        const message = (error as Error).message;
        const current = read()[id];
        if (current?.manualImport) save(id, { ...current, manualImport: undefined, lastError: message.slice(0, 500) });
        options.log("Job Links import failed for " + name + ". " + message);
      } finally {
        void copiesFinished();
      }
    }));
  };

  const queue = (ids: string[], date?: string) => {
    const now = clock();
    const submissions = db.transaction(() => {
      const routes = read();
      let changed = false;
      const entries = ids.map(id => {
        const route = routes[id];
        if (!route) return { profileId: id, status: "Rejected", error: "Set up this profile's Job Links route first." };
        if (running.has(id) || route.manualImport) {
          return { profileId: id, status: running.has(id) ? "Running" : "Queued", date: route.manualImport?.date };
        }
        if (options.profileBusy?.(id)) {
          return { profileId: id, status: "Busy", error: "This profile already has a job operation queued or running." };
        }
        try {
          const profile = repo.profile(id);
          assertProfileWritable(profile);
          if (profile.sheetId !== route.destinationSheetId) throw new Error("The profile's destination sheet changed. Save the Job Links route again.");
          const selectedDate = date ?? zonedCallInput(now, normalizeProfileTimezone(profile.timezone)).slice(0, 10);
          const updated = { ...route, manualImport: { date: selectedDate }, lastError: undefined };
          routes[id] = updated;
          changed = true;
          return { profileId: id, status: "Queued", date: selectedDate, name: profile.label || profile.name, route: updated };
        } catch (error) {
          return { profileId: id, status: "Rejected", error: (error as Error).message };
        }
      });
      if (changed) write(routes);
      return entries;
    });
    const accepted = submissions.flatMap(item => item.route ? [{ id: item.profileId, route: item.route, name: item.name }] : []);
    void startGroup(accepted).catch(error => options.log("Job Links queue failed. " + (error as Error).message));
    return submissions.map(({ route, name, ...item }) => item);
  };

  handle("career:mcp:profiles", () => {
    const routes = read();
    return repo.profiles().map(({ id, label, preferredName, name, sheetId, status }) => ({
      id, name: label || preferredName || name, destinationSheetId: sheetId, status,
      jobOperationBusy: options.profileBusy?.(id) ?? false,
      jobLinksRoute: describeRoute(routes[id], running.has(id)),
    }));
  });
  handle("career:mcp:save-route", (value, input) => {
    const id = profileId.parse(value), request = requestSchema.parse(input);
    if (running.has(id) || read()[id]?.manualImport) throw new Error("Wait for this profile's Job Links import to finish.");
    const profile = repo.profile(id);
    assertProfileWritable(profile);
    if (!profile.sheetId) throw new Error("Connect a destination Google Sheet to this profile in Workfolio first.");
    if (jobSourceSheet(request.source.sheet).id === profile.sheetId) throw new Error("Choose a source sheet separate from this profile's destination sheet.");
    const timeZone = request.timeZone
      ? new Intl.DateTimeFormat("en", { timeZone: request.timeZone }).resolvedOptions().timeZone
      : normalizeProfileTimezone(profile.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone);
    const previous = read()[id];
    const sameSource = previous && previous.destinationSheetId === profile.sheetId &&
      previous.source.sheet === request.source.sheet && previous.source.tab === request.source.tab;
    if (previous && !sameSource && previous.pendingWorkflowDate) {
      throw new Error("Run the saved route to finish queuing its imported jobs before changing its source.");
    }
    const next: Route = { ...(sameSource ? previous : { seen: [] }), ...request, timeZone, destinationSheetId: profile.sheetId };
    save(id, next);
    return { profileId: id, jobLinksRoute: describeRoute(next) };
  });
  handle("career:mcp:pause-route", value => {
    const id = profileId.parse(value), route = read()[id];
    if (!route) throw new Error("Set up this profile's Job Links route first.");
    if (running.has(id)) throw new Error("Wait for this profile's Job Links import to finish.");
    save(id, { ...route, time: null });
    return { profileId: id, dailyImportPaused: true };
  });
  handle("career:mcp:run-route", (value, date) => queue([profileId.parse(value)], importDate.parse(date))[0]);
  handle("career:mcp:run-routes", (value, date) => ({
    imports: queue([...new Set(z.array(profileId).min(1).max(100).parse(value))], importDate.parse(date)),
  }));
  handle("career:mcp:run-due", async () => {
    const profiles = new Map(repo.profiles().map(profile => [profile.id, profile]));
    const work: { id: string; route: Route; name: string }[] = [];
    for (const [id, route] of Object.entries(read())) {
      const profile = profiles.get(id);
      if (!profile || running.has(id) || options.profileBusy?.(id)) continue;
      if (route.manualImport) {
        work.push({ id, route, name: profile.label || profile.name });
        continue;
      }
      if (!route.time || profile.sheetId !== route.destinationSheetId) continue;
      try { assertProfileWritable(profile); } catch { continue; }
      const now = clock(), wall = zonedCallInput(now, route.timeZone);
      if (wall.slice(11, 16) < route.time || wall.slice(0, 10) === route.lastCompletedDate || now - (route.lastAttemptAt ?? -Infinity) < retryDelay) continue;
      work.push({ id, route, name: profile.label || profile.name });
    }
    await startGroup(work);
  });
  return { busy: () => running.size > 0 };
}
