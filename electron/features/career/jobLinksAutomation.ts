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
  pendingWorkflowDate?: string;
  lastAttemptAt?: number;
  lastCompletedDate?: string;
  lastResult?: { imported: number; candidates: number; workflowQueued: boolean; date: string };
  lastError?: string;
};
const settingsKey = "job-links:daily-routes";
const retryDelay = 15 * 60 * 1000;

function describeRoute(route?: Route) {
  if (!route) return null;
  const { seen, ...summary } = route;
  return { ...summary, knownLinks: seen.length };
}

export function registerJobLinksAutomation(
  handle: (channel: string, callback: (...args: any[]) => unknown) => void,
  repo: CareerRepository,
  options: {
    readRows: (id: string, source: JobLinksSource) => Promise<SourceJobRow[]>;
    importRows: (id: string, sheetId: string, rows: SourceJobRow[], date: string) => Promise<{ imported: number }>;
    queueWorkflow: (id: string, date: string) => void;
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
  const save = (id: string, route: Route) => db.transaction(() => {
    const routes = read();
    routes[id] = route;
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data")
      .run(settingsKey, JSON.stringify(routes));
  });
  const running = new Set<string>();
  const run = async (id: string, route: Route, selectedDate?: string) => {
    if (running.has(id)) throw new Error("Job Links import is already running for this profile.");
    const profile = repo.profile(id);
    assertProfileWritable(profile);
    if (profile.sheetId !== route.destinationSheetId) throw new Error("The profile's destination sheet changed. Save the Job Links route again.");
    running.add(id);
    try {
      const attemptedAt = clock();
      const date = selectedDate ?? zonedCallInput(attemptedAt, normalizeProfileTimezone(profile.timezone)).slice(0, 10);
      route = { ...route, lastAttemptAt: attemptedAt };
      save(id, route);
      let workflowQueued = false;
      if (route.pendingWorkflowDate) {
        options.queueWorkflow(id, route.pendingWorkflowDate);
        const result = { imported: 0, candidates: 0, workflowQueued: true, date: route.pendingWorkflowDate };
        save(id, { ...route, lastAttemptAt: undefined, pendingWorkflowDate: undefined, lastResult: result, lastError: undefined });
        return result;
      }
      const seen = new Set(route.seen);
      const rows = (await options.readRows(id, route.source)).filter(row => !seen.has(normalizedJobUrl(row[2])));
      const imported = rows.length ? await options.importRows(id, route.destinationSheetId, rows, date) : { imported: 0 };
      for (const row of rows) seen.add(normalizedJobUrl(row[2]));
      if (route.source.runWorkflow && imported.imported) {
        // Checkpoint the import before starting generation so a failed queue request can be retried.
        route = { ...route, seen: [...seen], pendingWorkflowDate: date };
        save(id, route);
        options.queueWorkflow(id, date);
        workflowQueued = true;
      }
      const result = { imported: imported.imported, candidates: rows.length, workflowQueued, date };
      save(id, {
        ...route, seen: [...seen], pendingWorkflowDate: undefined, lastError: undefined, lastResult: result,
        lastCompletedDate: selectedDate ? route.lastCompletedDate : zonedCallInput(attemptedAt, route.timeZone).slice(0, 10),
      });
      return result;
    } catch (error) {
      save(id, { ...route, lastError: (error as Error).message.slice(0, 500) });
      throw error;
    } finally {
      running.delete(id);
    }
  };

  handle("career:mcp:profiles", () => {
    const routes = read();
    return repo.profiles().map(({ id, label, preferredName, name, sheetId, status }) => ({
      id, name: label || preferredName || name, destinationSheetId: sheetId, status, jobLinksRoute: describeRoute(routes[id]),
    }));
  });
  handle("career:mcp:save-route", (value, input) => {
    const id = profileId.parse(value), request = requestSchema.parse(input);
    if (running.has(id)) throw new Error("Wait for this profile's Job Links import to finish.");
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
  handle("career:mcp:run-route", (value, date) => {
    const id = profileId.parse(value), route = read()[id];
    if (!route) throw new Error("Set up this profile's Job Links route first.");
    return run(id, route, importDate.parse(date));
  });
  handle("career:mcp:run-due", async () => {
    const profiles = new Map(repo.profiles().map(profile => [profile.id, profile]));
    for (const [id, route] of Object.entries(read())) {
      const profile = profiles.get(id);
      if (!route.time || !profile || profile.sheetId !== route.destinationSheetId || running.has(id)) continue;
      try { assertProfileWritable(profile); } catch { continue; }
      const now = clock(), wall = zonedCallInput(now, route.timeZone);
      if (wall.slice(11, 16) < route.time || wall.slice(0, 10) === route.lastCompletedDate || now - (route.lastAttemptAt ?? -Infinity) < retryDelay) continue;
      // An earlier profile's network request can yield to a pause or edit.
      if (JSON.stringify(read()[id]) !== JSON.stringify(route)) continue;
      try { await run(id, route); }
      catch (error) { options.log("Daily Job Links import failed for " + (profile.label || profile.name) + ". " + (error as Error).message); }
    }
  });
}
