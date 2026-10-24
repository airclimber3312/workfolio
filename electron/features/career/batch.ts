import { dialog, BrowserWindow } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { CareerBatchTask } from "../../../shared/career";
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
  },
) {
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
    applications: repo.profiles().flatMap((p) => repo.applications(p.id)),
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
                    repo.saveApplication(a);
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
                  if (
                    !p.autoSync &&
                    (p.workbookMode === "Local file"
                      ? p.workbookPath
                      : p.sheetId)
                  )
                    await ops.locked(id, () => ops.sync(id));
                } else if (t.action === "prepare")
                  await ops.locked(id, async () => {
                    const a = repo.application(id, t.applicationId),
                      p = repo.profile(id);
                    if (
                      jobRuleReasons(p, repo.applications(id)).get(a.id)?.length
                    )
                      return;
                    const result = await validateApplication(p, a);
                    repo.saveApplication(result);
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
    const selected =
        selection === undefined
          ? undefined
          : z.array(uuid).max(50000).parse(selection),
      mode = action.parse(kind),
      targets = profiles(value);
    const pending: CareerBatchTask[] = [];
    for (const id of targets) {
      const apps = repo.applications(id),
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
  handle("career:batch:import", (value, text, html) => {
    if (running)
      throw new Error("Wait for the batch or stop it before pasting.");
    const targets = profiles(value),
      rows = parseTsv(z.string().max(10_000_000).parse(text)),
      excluded = html
        ? excludedClipboardLinks(z.string().max(10_000_000).parse(html))
        : new Set<string>();
    let imported = 0,
      skipped = 0;
    const applications: string[] = [];
    repo.db.transaction(() => {
      for (const id of targets) {
        const existing = repo.applications(id),
          seen = new Set(existing.map((a) => normalizedJobUrl(a.url)));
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
          const saved = repo.saveApplication({
            ...row,
            id: randomUUID(),
          });
          applications.push(saved.id);
          imported++;
        }
      }
    });
    return { imported, skipped, applications };
  });
  handle("career:batch:remove", (value, selection, flaggedOnly) => {
    if (running) throw new Error("Stop the batch before removing jobs.");
    const targets = profiles(value),
      selected =
        selection === undefined
          ? undefined
          : z.array(uuid).max(50000).parse(selection),
      flagged = z.boolean().parse(flaggedOnly ?? false);
    let count = 0;
    repo.db.transaction(() => {
      for (const id of targets) {
        const apps = repo.applications(id),
          rules = jobRuleReasons(repo.profile(id), apps),
          keys = apps
            .filter(
              (a) =>
                (!selected || selected.includes(a.id)) &&
                (!flagged || !!rules.get(a.id)?.length),
            )
            .map((a) => a.id);
        if (keys.length) repo.deleteApplications(id, keys);
        count += keys.length;
      }
    });
    return count;
  });
  handle("career:prompt:import", async (value, kind) => {
    const id = uuid.parse(value),
      type = z.enum(["tailoring", "salary"]).parse(kind);
    ops.unlocked(id);
    const result = await dialog.showOpenDialog(window(), {
      title: "Select " + type + " prompt",
      properties: ["openFile"],
      filters: [{ name: "Prompt text", extensions: ["txt", "md", "json"] }],
    });
    if (result.canceled) return false;
    const file = result.filePaths[0];
    if ((await fs.stat(file)).size > 100000)
      throw new Error("Prompt file must be smaller than 100 KB.");
    const text = await fs.readFile(file, "utf8");
    ops.unlocked(id);
    repo.saveProfile({
      ...repo.profile(id),
      [type === "tailoring" ? "tailoringPrompt" : "salaryPrompt"]: text,
      [type === "tailoring" ? "tailoringPromptName" : "salaryPromptName"]:
        path.basename(file),
    });
    return true;
  });
  return { running: () => running };
}
