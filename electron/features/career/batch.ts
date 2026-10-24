import type { BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  CareerApplication,
  CareerBatchTask,
} from "../../../shared/career";
import { jobRuleReasons, normalizedJobUrl } from "../../../shared/careerRules";
import { profileToday } from "../../../shared/careerWorkbook";
import { CareerRepository } from "./repository";
import { parseTsv, importLogRows } from "./tabular";
import { excludedClipboardLinks } from "./clipboard";
import { validateApplication } from "./jobs";
type Handle = (channel: string, callback: (...args: any[]) => unknown) => void;
export function registerCareerBatch(
  handle: Handle,
  repo: CareerRepository,
  window: () => BrowserWindow,
  ops: {
    unlocked: (id: string) => void;
    locked: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
    generate: (id: string, app: string) => Promise<{ syncError?: string }>;
    salary: (id: string, app: string) => Promise<unknown>;
    sync: (id: string) => Promise<unknown>;
    applications?: (id: string) => CareerApplication[];
    append?: (id: string, apps: CareerApplication[]) => Promise<number>;
    remove?: (id: string, ids: string[]) => Promise<number>;
    prepared?: (id: string, app: CareerApplication) => Promise<void>;
  },
) {
  const applicationsFor = (id: string) =>
    ops.applications?.(id) || repo.applications(id);
  const saveChecked = async (id: string, app: CareerApplication) => {
    await ops.prepared?.(id, app);
    repo.saveApplication(app);
  };
  const uuid = z.string().uuid(),
    ids = z.array(uuid).min(1).max(500),
    action = z.enum(["prepare", "salary", "tailor", "sync", "workflow"]);
  let running = false,
    cancelled = false;
  const stored = repo.db.connection
    .prepare("SELECT data FROM career_settings WHERE key='batch_queue'")
    .get();
  let tasks: CareerBatchTask[] = stored ? JSON.parse(String(stored.data)) : [];
  for (const task of tasks)
    if (task.state === "Running" || task.state === "Queued") {
      task.state = "Error";
      task.error =
        "Interrupted by app shutdown. Select Retry failed to continue.";
    }
  const persist = () =>
    repo.db.connection
      .prepare(
        "INSERT INTO career_settings(key,data) VALUES('batch_queue',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(JSON.stringify(tasks));
  persist();
  const profiles = (value: unknown) => {
    const result = [...new Set(ids.parse(value))];
    for (const id of result) {
      repo.profile(id);
      ops.unlocked(id);
    }
    return result;
  };
  handle("career:batch:snapshot", () => ({
    profiles: repo.profiles(),
    applications: repo.profiles().flatMap((p) => applicationsFor(p.id)),
    tasks,
    running,
  }));
  async function run() {
    running = true;
    cancelled = false;
    try {
      // Sequential per profile, with up to three independent profiles in flight.
      const groups = [
        ...new Set(
          tasks.filter((t) => t.state === "Queued").map((t) => t.profileId),
        ),
      ];
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(3, groups.length) }, async () => {
          while (next < groups.length) {
            const id = groups[next++];
            for (const t of tasks.filter(
              (t) => t.profileId === id && t.state === "Queued",
            )) {
              if (cancelled) {
                t.state = "Cancelled";
                persist();
                continue;
              }
              t.state = "Running";
              persist();
              try {
                if (t.action === "workflow") {
                  await ops.locked(id, async () => {
                    const a = await validateApplication(
                      repo.profile(id),
                      repo.application(id, t.applicationId),
                    );
                    await saveChecked(id, a);
                    if (a.validity !== "Valid")
                      throw new Error(a.validityReason);
                  });
                  if (cancelled) throw new Error("Cancelled");
                  await ops.salary(id, t.applicationId);
                  if (cancelled) throw new Error("Cancelled");
                  const result = await ops.generate(id, t.applicationId);
                  if (result.syncError)
                    throw new Error("Documents saved; " + result.syncError);
                  const p = repo.profile(id);
                  if (p.sheetId) await ops.locked(id, () => ops.sync(id));
                } else if (t.action === "prepare")
                  await ops.locked(id, async () => {
                    const a = repo.application(id, t.applicationId),
                      p = repo.profile(id);
                    if (
                      jobRuleReasons(p, applicationsFor(id)).get(a.id)?.length
                    )
                      return;
                    const result = await validateApplication(p, a);
                    await saveChecked(id, result);
                    if (result.validity !== "Valid")
                      throw new Error(result.validityReason);
                  });
                else if (t.action === "salary")
                  await ops.salary(id, t.applicationId);
                else if (t.action === "tailor") {
                  const result = await ops.generate(id, t.applicationId);
                  if (result.syncError)
                    throw new Error("Documents saved; " + result.syncError);
                } else await ops.locked(id, () => ops.sync(id));
                t.state = "Done";
                t.error = "";
              } catch (error) {
                t.state =
                  (error as Error).message === "Cancelled"
                    ? "Cancelled"
                    : "Error";
                t.error = (error as Error).message.slice(0, 2000);
              }
              persist();
            }
          }
        }),
      );
    } finally {
      running = false;
      persist();
    }
  }
  handle("career:batch:start", (kind, value, selection) => {
    if (running) throw new Error("Wait for the batch or stop it first.");
    if (kind === "retry") {
      const targets = profiles(value),
        chosen =
          selection === undefined
            ? undefined
            : z.array(uuid).max(50000).parse(selection);
      const failures = tasks.filter(
        (t) =>
          t.state === "Error" &&
          targets.includes(t.profileId) &&
          (!chosen || chosen.includes(t.applicationId)),
      );
      if (!failures.length) throw new Error("No failed tasks selected.");
      for (const task of failures) {
        task.state = "Queued";
        task.error = "";
      }
      persist();
      void run();
      return;
    }
    const selected =
        selection === undefined
          ? undefined
          : z.array(uuid).max(50000).parse(selection),
      mode = action.parse(kind),
      targets = profiles(value);
    const pending: CareerBatchTask[] = [];
    for (const id of targets) {
      const apps = applicationsFor(id),
        rules = jobRuleReasons(repo.profile(id), apps);
      for (const a of mode === "sync"
        ? [{ id: "" }]
        : apps.filter(
            (a) =>
              (!selected || selected.includes(a.id)) &&
              !rules.get(a.id)?.length,
          ))
        pending.push({
          id: randomUUID(),
          profileId: id,
          applicationId: a.id,
          action: mode,
          state: "Queued",
          error: "",
        });
    }
    if (!pending.length)
      throw new Error("No eligible rows selected. Flagged rows are skipped.");
    tasks = [
      ...tasks
        .filter(
          (t) =>
            t.state === "Error" &&
            !pending.some(
              (n) =>
                n.profileId === t.profileId &&
                n.applicationId === t.applicationId &&
                n.action === t.action,
            ),
        )
        .slice(-500),
      ...pending,
    ];
    persist();
    void run();
  });
  handle("career:batch:cancel", () => {
    cancelled = true;
  });
  handle("career:batch:import", async (value, text, html) => {
    if (running)
      throw new Error("Wait for the batch or stop it before pasting.");
    const targets = profiles(value),
      rows = parseTsv(z.string().max(10_000_000).parse(text)),
      excluded = html
        ? excludedClipboardLinks(z.string().max(10_000_000).parse(html))
        : new Set<string>();
    let imported = 0,
      skipped = 0;
    const applications: string[] = [],
      errors: { profileId: string; message: string }[] = [];
    for (const id of targets) {
      try {
        const existing = applicationsFor(id),
          seen = new Set(existing.map((a) => normalizedJobUrl(a.url)));
        const pending: CareerApplication[] = [];
        for (const row of importLogRows(id, rows, existing, {
          date: profileToday(repo.profile(id)),
          excluded,
        })) {
          const key = normalizedJobUrl(row.url);
          if (seen.has(key)) {
            skipped++;
            continue;
          }
          seen.add(key);
          pending.push({ ...row, id: randomUUID() });
        }
        if (ops.append) {
          const added = await ops.locked(id, () => ops.append!(id, pending));
          imported += added;
          skipped += pending.length - added;
          for (const row of applicationsFor(id))
            if (
              pending.some(
                (a) => normalizedJobUrl(a.url) === normalizedJobUrl(row.url),
              )
            )
              applications.push(row.id);
        } else
          for (const row of pending) {
            repo.saveApplication(row);
            applications.push(row.id);
            imported++;
          }
      } catch (error) {
        errors.push({ profileId: id, message: (error as Error).message });
      }
    }
    return { imported, skipped, applications, errors };
  });
  handle("career:batch:remove", async (value, selection, flaggedOnly) => {
    if (running) throw new Error("Stop the batch before removing jobs.");
    const targets = profiles(value),
      selected =
        selection === undefined
          ? undefined
          : z.array(uuid).max(50000).parse(selection),
      flagged = z.boolean().parse(flaggedOnly ?? false);
    let count = 0;
    for (const id of targets) {
      const apps = applicationsFor(id),
        rules = jobRuleReasons(repo.profile(id), apps),
        keys = apps
          .filter(
            (a) =>
              (!selected || selected.includes(a.id)) &&
              (!flagged || !!rules.get(a.id)?.length),
          )
          .map((a) => a.id);
      if (keys.length) {
        if (ops.remove)
          count += await ops.locked(id, () => ops.remove!(id, keys));
        else {
          repo.deleteApplications(id, keys);
          count += keys.length;
        }
      }
    }
    return count;
  });
  return { running: () => running };
}
