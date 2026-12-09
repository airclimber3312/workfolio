import {
  sampleResumeHtml,
  sampleCoverHtml,
} from "../../electron/features/career/sampleTemplates";
import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({
  dialog: {},
  BrowserWindow: class {},
  safeStorage: {},
}));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  profileSchema,
  applicationSchema,
  applyStatuses,
} from "../../shared/career";
import { jobRuleReasons } from "../../shared/careerRules";
import { salaryRangeLabel } from "../../shared/careerSalary";
import { profileToday } from "../../shared/careerWorkbook";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { CareerRepository } from "../../electron/features/career/repository";
import { registerCareerBatch } from "../../electron/features/career/batch";
import { normalizeCareerResponse } from "../../electron/features/career/poe";
import { renderDocument } from "../../electron/features/career/documents";
import { generationStepStatus } from "../../shared/careerGeneration";
const documentLinks = { resumeUrl: "https://example.com/resume", coverUrl: "https://example.com/cover" };
const profile = () =>
  profileSchema.parse({
    id: randomUUID(),
    name: "Sample",
    createdAt: 1,
    updatedAt: 1,
  });
it.each([
  ["contents", false, true], ["workflow", true, false], ["workflow", true, true], ["workflow", false, false],
] as const)("fills document contents for %s with option %s and complete documents %s", async (action, fill, complete) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-content-batch-"));
  const db = new WorkspaceDatabase(root), repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    const app = repo.saveApplication({ ...job(p.id), salaryText: "120k", resumeUrl: complete ? "https://example.com/resume" : "", coverUrl: complete ? "https://example.com/cover" : "" });
    let generated = complete;
    const generate = vi.fn(async () => {
      repo.saveApplication({ ...repo.application(p.id, app.id), ...documentLinks });
      generated = true;
      return {};
    });
    const contents = vi.fn(async (id: string, keys: string[]) => { expect(id).toBe(p.id); expect(keys).toEqual([app.id]); expect(generated).toBe(true); });
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, { unlocked: () => {}, locked: async (_, fn) => fn(), generate, salary: async () => {}, sync: async () => {}, fillDocumentContents: contents,
      generationResults: async (id, _kind, _keys, contentKeys) => { if (contentKeys?.length) await contents(id, contentKeys); } });
    handlers.get("career:batch:start")!(action, [p.id], [app.id], { fillDocumentContents: fill, onlyMissingOrFailed: true });
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(contents).toHaveBeenCalledTimes(action === "contents" || (fill && !complete) ? 1 : 0);
    expect(generate).toHaveBeenCalledTimes(action === "workflow" && !complete ? 1 : 0);
    expect(handlers.get("career:batch:snapshot")!().tasks.every((t: any) => t.state === "Done")).toBe(true);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
const job = (p: string, i = 0) =>
  applicationSchema.parse({
    id: randomUUID(),
    profileId: p,
    date: "2026-10-17",
    title: "Engineer " + i,
    company: "Company " + i,
    url: "https://example.com/" + i,
    createdAt: i + 1,
    updatedAt: 1,
  });
it("flags an incomplete workflow and retries only the missing generation step", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-missing-result-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s });
  const handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    const app = repo.saveApplication({ ...job(p.id), ...documentLinks, processingStatus: "Done" });
    let saveSalary = false;
    const salary = vi.fn(async (_id, key) => {
      if (saveSalary) repo.saveApplication({ ...repo.application(p.id, key), salaryText: "120k" });
    });
    const generate = vi.fn(async () => ({}));
    const batch = registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), salary, generate, sync: async () => {},
    });
    const start = handlers.get("career:batch:start")!;
    const snapshot = handlers.get("career:batch:snapshot")!;
    expect(generationStepStatus(app, "salary")).toBe("Missing");
    start("workflow", [p.id], undefined, { date: app.date, onlyMissingOrFailed: true });
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(snapshot().tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "workflow", state: "Error", stage: "Workflow incomplete" }),
    ]));
    const saved = repo.application(p.id, app.id);
    expect(saved.processingStatus).toBe("Failed");
    expect(generationStepStatus(saved, "tailor")).toBe("Done");
    expect(generationStepStatus(saved, "salary", snapshot().tasks.find((t: any) => t.action === "salary"))).toBe("Missing");
    saveSalary = true;
    start("retry", [p.id], [app.id]);
    await vi.waitFor(() => expect(batch.running()).toBe(false));
    expect(salary).toHaveBeenCalledTimes(2);
    expect(generate).not.toHaveBeenCalled();
    expect(repo.application(p.id, app.id).processingStatus).toBe("Done");
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("notifies once per profile when clipboard links start being added", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-link-import-notification-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s });
  const handlers = new Map<string, Function>();
  const linksAdding = vi.fn();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    const first = repo.saveProfile(profile());
    const second = repo.saveProfile(profile());
    const append = vi.fn(async (id: string, jobs: ReturnType<typeof job>[]) => {
      expect(linksAdding).toHaveBeenLastCalledWith(id, jobs);
      if (id === first.id) await gate;
      return jobs.length;
    });
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), generate: async () => ({}),
      salary: async () => {}, sync: async () => {}, linksAdding, append,
    });
    const importLinks = handlers.get("career:batch:import")!;
    const pending = importLinks([first.id, second.id], "https://example.com/job1\nhttps://example.com/job2", "");
    await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(2));
    expect(linksAdding).toHaveBeenNthCalledWith(1, first.id, expect.arrayContaining([
      expect.objectContaining({ url: "https://example.com/job1" }),
      expect.objectContaining({ url: "https://example.com/job2" }),
    ]));
    release();
    expect(await pending).toMatchObject({ imported: 4, errors: [] });
    expect(linksAdding).toHaveBeenCalledTimes(2);
    expect(linksAdding).toHaveBeenLastCalledWith(second.id, expect.any(Array));
    await importLinks([first.id], "Invalid clipboard text", "");
    expect(linksAdding).toHaveBeenCalledTimes(2);
  } finally {
    release();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it.each([false, true])("publishes one Sheet update per profile before later profiles finish (protect=%s)", async protect => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-sheet-notification-"));
  const db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s });
  const handlers = new Map<string, Function>();
  const sheetResultsSynced = vi.fn();
  let finishFirstDocuments!: () => void;
  let finishSecondProfile!: () => void;
  const firstDocuments = new Promise<void>(resolve => { finishFirstDocuments = resolve; });
  const secondProfile = new Promise<void>(resolve => { finishSecondProfile = resolve; });
  try {
    const first = repo.saveProfile(profile());
    const second = repo.saveProfile(profile());
    const a = repo.saveApplication(job(first.id));
    const b = repo.saveApplication(job(second.id));
    repo.saveConfig({ generationConcurrency: 4, lockSheetsDuringGeneration: protect });
    const results = vi.fn(async (id: string, kind: "salary" | "tailor", keys: string[]) => {
      if (id === first.id && kind === "tailor") await firstDocuments;
      if (id === second.id) await secondProfile;
      return { [kind]: keys };
    });
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), generate: async () => ({}),
      salary: async () => {}, sync: async () => {}, generationResults: results, sheetResultsSynced,
    });
    handlers.get("career:batch:start")!("workflow", [first.id, second.id], [a.id, b.id]);
    await vi.waitFor(() => expect(results).toHaveBeenCalledWith(first.id, "salary", [a.id]));
    expect(sheetResultsSynced).not.toHaveBeenCalled();
    finishFirstDocuments();
    await vi.waitFor(() => expect(sheetResultsSynced).toHaveBeenCalledTimes(1));
    expect(sheetResultsSynced).toHaveBeenNthCalledWith(1, first.id, new Map([
      ["salary", new Set([a.id])], ["tailor", new Set([a.id])],
    ]));
    expect(handlers.get("career:batch:snapshot")!().running).toBe(true);
    finishSecondProfile();
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(sheetResultsSynced).toHaveBeenCalledTimes(2);
    expect(sheetResultsSynced).toHaveBeenNthCalledWith(2, second.id, new Map([
      ["salary", new Set([b.id])], ["tailor", new Set([b.id])],
    ]));
  } finally {
    finishFirstDocuments();
    finishSecondProfile();
    if (handlers.has("career:batch:snapshot"))
      await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it.each([
  ["contents", true], ["workflow", true], ["contents", false], ["workflow", false],
] as const)("batches %s content with temporary protection enabled=%s", async (action, enabled) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-batched-content-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  let held = false;
  try {
    const p = repo.saveProfile(profile());
    repo.saveConfig({ generationProtectionByProfile: { [p.id]: enabled } });
    const apps = Array.from({ length: 3 }, (_, i) => repo.saveApplication(job(p.id, i)));
    const generated = new Set<string>();
    const protect = vi.fn(async () => { held = true; });
    const release = vi.fn(async () => { held = false; });
    const contents = vi.fn(async (_id: string, keys: string[]) => {
      expect(held).toBe(enabled);
      expect(new Set(keys)).toEqual(new Set(apps.map(app => app.id)));
      if (action === "workflow") expect(generated.size).toBe(3);
      await gate;
      expect(held).toBe(enabled);
    });
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), protectGeneration: protect, releaseProtection: release,
      generate: async (id, key) => {
        repo.saveApplication({ ...repo.application(id, key), ...documentLinks });
        generated.add(key);
        return {};
      },
      salary: async (id, key) => { repo.saveApplication({ ...repo.application(id, key), salaryText: "120k" }); },
      sync: async () => {},
      fillDocumentContents: contents, reconcile: async () => { expect(held).toBe(enabled); },
      generationResults: async (id, _kind, _keys, contentKeys) => { if (contentKeys?.length) await contents(id, contentKeys); },
    });
    handlers.get("career:batch:start")!(action, [p.id], apps.map(app => app.id), { fillDocumentContents: true });
    await vi.waitFor(() => expect(contents).toHaveBeenCalledTimes(1));
    expect(held).toBe(enabled);
    if (enabled) expect(protect).toHaveBeenCalled();
    else expect(protect).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(handlers.get("career:batch:snapshot")!().running).toBe(true);
    finish();
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(held).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
    expect(handlers.get("career:batch:snapshot")!().tasks.every((t: any) => t.state === "Done")).toBe(true);
  } finally { finish(); db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
it("isolates a failed content row, syncs the remaining jobs and releases protection", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-content-error-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  let held = false;
  try {
    const p = repo.saveProfile(profile()), bad = repo.saveApplication(job(p.id)), good = repo.saveApplication(job(p.id, 1));
    repo.saveConfig({ generationProtectionByProfile: { [p.id]: true } });
    const contents = vi.fn(async (_id: string, keys: string[]) => {
      expect(held).toBe(true);
      if (keys.includes(bad.id)) throw Object.assign(new Error("Generate documents first"), { applicationId: bad.id });
      expect(keys).toEqual([good.id]);
    });
    const sheetResultsSynced = vi.fn();
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), generate: async () => ({}), salary: async () => {}, sync: async () => {},
      fillDocumentContents: contents, protectGeneration: async () => { held = true; }, releaseProtection: async () => { held = false; },
      sheetResultsSynced,
    });
    handlers.get("career:batch:start")!("contents", [p.id], [bad.id, good.id]);
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(contents).toHaveBeenCalledTimes(2);
    const tasks = handlers.get("career:batch:snapshot")!().tasks;
    expect(tasks.find((t: any) => t.applicationId === bad.id).state).toBe("Error");
    expect(tasks.find((t: any) => t.applicationId === good.id).state).toBe("Done");
    expect(sheetResultsSynced).toHaveBeenCalledExactlyOnceWith(p.id, new Map([["contents", new Set([good.id])]]));
    expect(held).toBe(false);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
it("waits for Processing on the sheet before generating and combines content with the link batch", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-progress-sheet-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  let sheetStatus = "";
  try {
    const p = repo.saveProfile(profile()), app = repo.saveApplication(job(p.id));
    const generate = vi.fn(async () => {
      expect(sheetStatus).toBe("Processing");
      repo.saveApplication({ ...repo.application(p.id, app.id), ...documentLinks });
      return {};
    });
    const contents = vi.fn(async () => {});
    const results = vi.fn(async (_id: string, kind: string, keys: string[], contentKeys?: string[]) => {
      expect(kind).toBe("tailor"); expect(keys).toEqual([app.id]); expect(contentKeys).toEqual([app.id]);
    });
    const statuses = vi.fn(async (_id: string, apps: typeof app[]) => {
      if (apps.some(a => a.processingStatus === "Processing")) await gate;
      sheetStatus = apps[0].processingStatus;
    });
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, { unlocked: () => {}, locked: async (_, fn) => fn(), generate, salary: async () => {}, sync: async () => {}, fillDocumentContents: contents, generationResults: results, generationStatuses: statuses });
    handlers.get("career:batch:start")!("tailor", [p.id], [app.id], { fillDocumentContents: true });
    await vi.waitFor(() => expect(statuses).toHaveBeenCalled());
    expect(generate).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(generate).toHaveBeenCalledTimes(1); expect(results).toHaveBeenCalledTimes(1);
    expect(contents).not.toHaveBeenCalled(); expect(sheetStatus).toBe("Ready");
  } finally { finish(); db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
it.each([false, true])("leaves completed jobs' generation status and last run untouched when adding links (whole-date scope: %s)", async wholeDate => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-additional-links-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    const old = repo.saveApplication({ ...job(p.id), processingStatus: "Done", lastRunAt: 1234, salaryText: "120k", resumeUrl: "https://example.com/resume", coverUrl: "https://example.com/cover" });
    const history = ["salary", "tailor", "contents"].map(action => ({ id: randomUUID(), profileId: p.id, applicationId: old.id, action, state: "Done", error: "" }));
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('batch_queue',?)").run(JSON.stringify(history));
    const generate = vi.fn(async (_id: string, _key: string) => ({})), salary = vi.fn(async (_id: string, _key: string) => {});
    const statuses = vi.fn(async (_id: string, apps: typeof old[]) => { expect(apps.every(app => app.id !== old.id)).toBe(true); });
    const contents = vi.fn(async () => {});
    const results = vi.fn(async (_id: string, _kind: string, _keys: string[], _contentKeys?: string[]) => {});
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), generate, salary, sync: async () => {},
      generationStatuses: statuses, fillDocumentContents: contents,
      generationResults: results,
    });
    const imported = await handlers.get("career:batch:import")!([p.id], "Job Title\tCompany Name\tApplication Link\nAdditional job\tAdditional company\thttps://example.com/additional", "", old.date);
    expect(imported.applications).toHaveLength(1);
    const added = imported.applications[0];
    handlers.get("career:batch:start")!("workflow", [p.id], imported.applications, { date: old.date, allForDate: wholeDate, onlyMissingOrFailed: wholeDate, fillDocumentContents: true });
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(generate).toHaveBeenCalledTimes(1); expect(generate.mock.calls[0][1]).toBe(added);
    expect(salary).toHaveBeenCalledTimes(1); expect(salary.mock.calls[0][1]).toBe(added);
    expect(results).toHaveBeenCalledWith(p.id, "tailor", [added], [added]);
    expect(contents).not.toHaveBeenCalled();
    expect(repo.application(p.id, old.id)).toMatchObject({ processingStatus: "Done", lastRunAt: 1234 });
    expect(statuses).toHaveBeenCalled();
    expect(handlers.get("career:batch:snapshot")!().tasks.filter((task: any) => history.some(item => item.id === task.id))).toHaveLength(3);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
it.each([true, false])("processes unfinished first and second batches on the copied date while preserving completed jobs (explicit date: %s)", async explicitDate => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-whole-date-paste-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile({ ...profile(), timezone: "Pacific/Kiritimati" });
    const date = explicitDate ? "2026-10-17" : profileToday(p);
    const completed = repo.saveApplication({ ...job(p.id), date, processingStatus: "Done", lastRunAt: 1234, salaryText: "120k", resumeUrl: "https://example.com/resume", coverUrl: "https://example.com/cover" });
    const otherDate = repo.saveApplication({ ...job(p.id, 9), date: "2020-01-01" });
    const generate = vi.fn(async (id: string, key: string) => {
      repo.saveApplication({ ...repo.application(id, key), resumeUrl: "https://example.com/resume/" + key, coverUrl: "https://example.com/cover/" + key }); return {};
    });
    const salary = vi.fn(async (id: string, key: string) => { repo.saveApplication({ ...repo.application(id, key), salaryText: "120k" }); });
    const statuses = vi.fn(async (_id: string, apps: typeof completed[]) => { expect(apps.every(app => ![completed.id, otherDate.id].includes(app.id))).toBe(true); });
    const syncDate = vi.fn(async (_id: string, actual: string) => { expect(actual).toBe(date); });
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), generate, salary, sync: async () => {}, syncDate,
      generationStatuses: statuses, generationResults: async () => {}, fillDocumentContents: async () => {},
    });
    const rows = (suffix: string) => "Job Title\tCompany Name\tApplication Link\nJob " + suffix + "\tCompany " + suffix + "\thttps://example.com/" + suffix;
    const first = await handlers.get("career:batch:import")!([p.id], rows("first"), "", date);
    expect(generate).not.toHaveBeenCalled();
    const second = await handlers.get("career:batch:import")!([p.id], rows("second"), "", date);
    handlers.get("career:batch:start")!("workflow", [p.id], undefined, { date: explicitDate ? date : undefined, allForDate: true, onlyMissingOrFailed: true, fillDocumentContents: true });
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    const expected = new Set([...first.applications, ...second.applications]);
    expect(new Set(generate.mock.calls.map(call => call[1]))).toEqual(expected);
    expect(new Set(salary.mock.calls.map(call => call[1]))).toEqual(expected);
    expect(syncDate).toHaveBeenCalledTimes(1);
    expect(repo.application(p.id, completed.id)).toMatchObject({ processingStatus: "Done", lastRunAt: 1234 });
    expect(repo.application(p.id, otherDate.id).processingStatus).toBe(otherDate.processingStatus);
    expect(repo.application(p.id, otherDate.id).lastRunAt).toBe(otherDate.lastRunAt);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

it("keeps the first completed workflow untouched when a second paste starts a whole-date workflow in the same session", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-consecutive-paste-")), db = new WorkspaceDatabase(root);
  const repo = new CareerRepository(db, { seal: s => s, open: s => s }), handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()), old = repo.saveApplication(job(p.id));
    const generate = vi.fn(async (id: string, key: string) => {
      repo.saveApplication({ ...repo.application(id, key), resumeUrl: "https://example.com/resume/" + key, coverUrl: "https://example.com/cover/" + key });
      return {};
    });
    const salary = vi.fn(async (id: string, key: string) => { repo.saveApplication({ ...repo.application(id, key), salaryText: "120k" }); });
    const statuses = vi.fn(async (_id: string, _apps: typeof old[]) => {});
    registerCareerBatch((key, fn) => handlers.set(key, fn), repo, () => null as any, {
      unlocked: () => {}, locked: async (_, fn) => fn(), generate, salary, sync: async () => {}, generationStatuses: statuses,
      generationResults: async () => {}, fillDocumentContents: async () => {},
    });
    handlers.get("career:batch:start")!("workflow", [p.id], [old.id], { date: old.date, onlyMissingOrFailed: true, fillDocumentContents: true });
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    const completed = repo.application(p.id, old.id);
    expect(completed.processingStatus).toBe("Done");
    generate.mockClear(); salary.mockClear(); statuses.mockClear();
    const imported = await handlers.get("career:batch:import")!([p.id], "Job Title\tCompany Name\tApplication Link\nAdditional job\tAdditional company\thttps://example.com/additional", "", old.date);
    handlers.get("career:batch:start")!("workflow", [p.id], undefined, { date: old.date, allForDate: true, onlyMissingOrFailed: true, fillDocumentContents: true });
    await vi.waitFor(() => expect(handlers.get("career:batch:snapshot")!().running).toBe(false));
    expect(generate.mock.calls.map(call => call[1])).toEqual(imported.applications);
    expect(salary.mock.calls.map(call => call[1])).toEqual(imported.applications);
    expect(statuses.mock.calls.flatMap(call => call[1]).every(app => app.id !== old.id)).toBe(true);
    expect(repo.application(p.id, old.id)).toMatchObject({ processingStatus: "Done", lastRunAt: completed.lastRunAt, resumeUrl: completed.resumeUrl, coverUrl: completed.coverUrl });
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
it("evaluates all six supplied conditional rules per profile and leaves red tech labels irrelevant", () => {
  const p = {
      ...profile(),
      allowedStacks: ["Python"],
      globalBlacklist: ["Blocked"],
    },
    a = job(p.id),
    b = { ...job(p.id, 1), url: a.url },
    c = { ...job(p.id, 2), company: a.company, title: a.title },
    d = { ...job(p.id, 3), url: "https://micro1.ai/job" },
    e = { ...job(p.id, 4), company: "Blocked" },
    f = { ...job(p.id, 5), stack: "Ruby" },
    g = { ...job(p.id, 6), company: a.company },
    h = { ...job(p.id, 7), company: a.company },
    rules = jobRuleReasons(p, [a, b, c, d, e, f, g, h]);
  expect(rules.get(a.id)).toEqual([]);
  expect(rules.get(b.id)).toContain("Duplicate application link");
  expect(rules.get(c.id)).toContain("Duplicate job title and company");
  expect(rules.get(d.id)).toContain("micro1 link");
  expect(rules.get(e.id)).toContain("Blacklisted company");
  expect(rules.get(f.id)).toContain("Resume type is not allowed");
  expect(rules.get(h.id)).toContain("More than three jobs from this company");
  expect(
    jobRuleReasons(p, [{ ...a, stack: "Python backend" }]).get(a.id),
  ).toEqual([]);
});
it("keeps Apply Status separate and displays final salary ranges without bid adjustments", () => {
  const p = profile(),
    a = job(p.id);
  expect(applyStatuses).not.toContain("Interview");
  expect(
    applicationSchema.parse({
      ...a,
      status: "Interview",
      progress: "Interview",
    }),
  ).toMatchObject({ status: "Interview", progress: "Interview" });
  expect(
    salaryRangeLabel({ ...a, salaryMin: 100000, salaryMax: 240000 }),
  ).toContain("$100k - $240k");
  expect(
    salaryRangeLabel({ ...a, salaryMin: 110000, salaryMax: 180000 }),
  ).toContain("$110k - $180k");
  expect(
    salaryRangeLabel({ ...a, salaryMin: 132456.78, salaryMax: 174321.12 }),
  ).toContain("$132,456.78 - $174,321.12");
});
it("keeps historical JSON readable but requires text-field regeneration instead of inferring template layout", () => {
  const p = profile();
  const legacy = normalizeCareerResponse(
    {
      summary: "Actual summary",
      tech_stack: ["Python"],
      cover_letter: "Actual letter",
    },
    p,
  );
  expect(legacy.summary).toBe("Actual summary");
  expect(() =>
    renderDocument(p, job(p.id), legacy, "resume", sampleResumeHtml),
  ).toThrow("old document format");
  expect(() =>
    normalizeCareerResponse({ summary: "FAILED: incompatible role" }, p),
  ).toThrow("incompatible");
});
it("pastes once into selected profiles with unique identities, preserves duplicate/struck links, batches salary independently and removes flagged rows together", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-batch-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile()),
      untouched = repo.saveProfile(profile());
    const salary = vi.fn(async (id: string, key: string) => { repo.saveApplication({ ...repo.application(id, key), salaryText: "120k" }); }),
      generate = vi.fn(async (id: string, key: string) => {
        repo.saveApplication({ ...repo.application(id, key), ...documentLinks });
        return {};
      }),
      sync = vi.fn(async () => {});
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate,
        salary,
        sync,
      },
    );
    const row = (link: string, i: number) =>
        [
          i,
          "10/17/2026",
          "Engineer " + i,
          "Company " + i,
          link,
          "Actual job description",
          "Python",
        ].join("\t"),
      text = [
        row("https://example.com/good", 1),
        row("https://example.com/bad", 2),
      ].join("\n"),
      html =
        "<table><tr>" +
        Array.from({ length: 4 }, () => "<td/>").join("") +
        '<td style="text-decoration:line-through">https://example.com/bad</td></tr></table>';
    expect(
      await handlers.get("career:batch:import")!(
        [p.id, q.id],
        text,
        html,
        "2026-10-24",
      ),
    ).toMatchObject({ imported: 4 });
    expect(repo.applications(p.id)).toHaveLength(2);
    expect(repo.applications(q.id)).toHaveLength(2);
    expect(repo.applications(untouched.id)).toHaveLength(0);
    expect(repo.applications(p.id)[0].id).not.toBe(
      repo.applications(q.id)[0].id,
    );
    expect(
      await handlers.get("career:batch:import")!(
        [p.id, q.id],
        text,
        html,
        "2026-10-24",
      ),
    ).toMatchObject({ imported: 4, skipped: 0 });
    handlers.get("career:batch:start")!("salary", [p.id, q.id]);
    for (
      let i = 0;
      i < 1000 && handlers.get("career:batch:snapshot")!().running;
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    expect(salary).toHaveBeenCalledTimes(8);
    expect(
      repo.applications(p.id).every((row) => row.date === "2026-10-24"),
    ).toBe(true);
    const flagged = repo.applications(p.id).find((row) => row.excluded)!;
    handlers.get("career:batch:start")!("workflow", [p.id, q.id], [flagged.id]);
    while (handlers.get("career:batch:snapshot")!().running)
      await new Promise((resolve) => setTimeout(resolve, 5));
    expect(generate).toHaveBeenCalledWith(
      p.id,
      flagged.id,
      expect.any(AbortSignal),
      expect.any(Function),
      undefined,
    );
    expect(salary).toHaveBeenCalledTimes(9);
    expect(sync).toHaveBeenCalledTimes(1);
    const oldFailure = repo.saveApplication({
      ...job(p.id, 77),
      processingStatus: "Failed",
      error: "Old sheet failure",
    });
    handlers.get("career:batch:start")!("retry", [p.id], [oldFailure.id]);
    while (handlers.get("career:batch:snapshot")!().running)
      await new Promise((resolve) => setTimeout(resolve, 5));
    expect(generate).toHaveBeenCalledWith(
      p.id,
      oldFailure.id,
      expect.any(AbortSignal),
      expect.any(Function),
      true,
    );
    expect(
      handlers.get("career:batch:snapshot")!().tasks.find(
        (t: any) => t.applicationId === oldFailure.id,
      ).state,
    ).toBe("Done");
    repo.deleteApplications(p.id, [oldFailure.id]);

    expect(
      handlers.get("career:batch:snapshot")!().tasks.every(
        (t: any) => t.state === "Done",
      ),
    ).toBe(true);
    for (const id of [p.id, q.id])
      repo.saveApplication({ ...job(id, 8), url: "https://micro1.ai/role" });
    expect(
      await handlers.get("career:batch:remove")!([p.id, q.id], undefined, true),
    ).toBe(8);
    expect(repo.applications(p.id)).toHaveLength(1);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("records per-row failures, continues other profiles and exposes interrupted work for explicit retry", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-queue-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile());
    repo.saveApplication(job(p.id));
    repo.saveApplication(job(q.id));
    const ops = {
      unlocked: () => {},
      locked: async <T>(_: string, fn: () => Promise<T>) => fn(),
      generate: async () => ({}),
      salary: async (id: string) => {
        if (id === p.id) throw new Error("Quota unavailable");
      },
      sync: async () => {},
    };
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      ops,
    );
    handlers.get("career:batch:start")!("salary", [p.id, q.id]);
    for (
      let i = 0;
      i < 1000 && handlers.get("career:batch:snapshot")!().running;
      i++
    )
      await new Promise((r) => setTimeout(r, 5));
    const tasks = handlers.get("career:batch:snapshot")!().tasks;
    expect(tasks.find((t: any) => t.profileId === p.id)).toMatchObject({
      state: "Error",
      error: "Quota unavailable",
    });
    expect(tasks.find((t: any) => t.profileId === q.id).state).toBe("Done");
    ops.salary = vi.fn(async () => {});
    handlers.get("career:batch:start")!("retry", [p.id, q.id]);
    while (handlers.get("career:batch:snapshot")!().running)
      await new Promise((r) => setTimeout(r, 5));
    expect(ops.salary).toHaveBeenCalledTimes(1);
    expect(ops.salary).toHaveBeenCalledWith(
      p.id,
      expect.any(String),
      expect.any(AbortSignal),
      expect.any(Function),
    );
    expect(
      handlers.get("career:batch:snapshot")!().tasks.every(
        (t: any) => t.state === "Done",
      ),
    ).toBe(true);
    repo.db.connection
      .prepare("UPDATE career_settings SET data=? WHERE key='batch_queue'")
      .run(JSON.stringify([{ ...tasks[0], state: "Running" }]));
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      ops,
    );
    expect(handlers.get("career:batch:snapshot")!().tasks[0]).toMatchObject({
      state: "Error",
      error: expect.stringContaining("shutdown"),
    });
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("continues native paste to other profiles when one Google Sheet is inaccessible", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-native-paste-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile()),
      append = vi.fn(async (id: string, apps: ReturnType<typeof job>[]) => {
        if (id === p.id) throw new Error("Google Sheet permission denied");
        for (const a of apps) repo.saveApplication(a);
        return apps.length;
      });
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate: async () => ({}),
        salary: async () => {},
        sync: async () => {},
        append,
      },
    );
    const result = await handlers.get("career:batch:import")!(
      [p.id, q.id],
      "https://example.com/new",
    );
    expect(result).toMatchObject({
      imported: 1,
      errors: [{ profileId: p.id, message: "Google Sheet permission denied" }],
    });
    expect(repo.applications(q.id)).toHaveLength(1);
    expect(repo.applications(p.id)).toHaveLength(0);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("lets the native adapter verify duplicates instead of rejecting from stale local rows", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-native-copy-")),
    db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      a = repo.saveApplication(job(p.id));
    const append = vi.fn(async (_id: string, rows: any[]) => {
      expect(rows).toHaveLength(1);
      return 1;
    });
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        generate: async () => ({}),
        salary: async () => {},
        sync: async () => {},
        append,
      },
    );
    expect(
      await handlers.get("career:batch:import")!([p.id], a.url, "", a.date),
    ).toMatchObject({ imported: 1, skipped: 0 });
    expect(append).toHaveBeenCalledTimes(1);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("runs salary and documents together, accepts another action while running, exposes live results and verifies each row once", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-parallel-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  const handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      a = repo.saveApplication(job(p.id));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const salary = vi.fn(async () => {
      await gate;
      repo.saveApplication({
        ...repo.application(p.id, a.id),
        salaryMin: 145000,
        salaryMax: 165000,
      });
    });
    const generate = vi.fn(async () => {
      await gate;
      return {};
    });
    const reconcile = vi.fn(async () => {});
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate,
        reconcile,
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("salary", [p.id], [a.id]);
    await vi.waitFor(() => expect(salary).toHaveBeenCalledTimes(1));
    handlers.get("career:batch:start")!("tailor", [p.id], [a.id]);
    // The existing salary worker claims the appended document task when another
    // worker is available; requests should not have to wait for salary completion.
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(
      handlers.get("career:batch:snapshot")!().tasks.filter(
        (t: any) => t.state === "Running",
      ),
    ).toHaveLength(2);
    release();
    await vi.waitFor(() =>
      expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(
      handlers.get("career:batch:snapshot")!(false).updatedApplications[0]
        .salaryMin,
    ).toBe(145000);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("cancels active requests without including cancelled tasks in Retry failed", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-cancel-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  const handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    for (let i = 0; i < 3; i++) repo.saveApplication(job(p.id, i));
    let hold = true;
    const work = vi.fn(async (_p: string, _a: string, signal?: AbortSignal) => {
      if (hold)
        await new Promise<void>((_resolve, reject) =>
          signal!.addEventListener("abort", () => reject(signal!.reason), {
            once: true,
          }),
        );
      return {};
    });
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary: work,
        generate: work,
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("workflow", [p.id]);
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(6));
    handlers.get("career:batch:cancel")!();
    await vi.waitFor(() =>
      expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(
      handlers.get("career:batch:snapshot")!()
        .tasks.filter((t: any) => t.action !== "workflow")
        .every((t: any) => t.state === "Cancelled"),
    ).toBe(true);
    hold = false;
    expect(() => handlers.get("career:batch:start")!("retry", [p.id])).toThrow(
      "No failed jobs selected",
    );
    expect(
      repo.applications(p.id).every((a) => a.processingStatus === "Ready"),
    ).toBe(true);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it.each([
  ["salary", undefined],
  ["salary", 5],
  ["salary", 55],
  ["salary", Number.MAX_SAFE_INTEGER],
  ["workflow", 55],
] as const)(
  "drains %s tasks using the configured concurrency %s",
  async (action, configured) => {
    const limit = Math.min(configured ?? 30, 60);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-concurrency-"));
    const db = new WorkspaceDatabase(root),
      repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
    const handlers = new Map<string, Function>();
    try {
      if (configured !== undefined)
        repo.saveConfig({ model: "test", generationConcurrency: configured });
      const p = repo.saveProfile(profile());
      for (let i = 0; i < 60; i++) repo.saveApplication(job(p.id, i));
      let release!: () => void,
        active = 0,
        peak = 0;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const salary = vi.fn(async () => {
        active++;
        peak = Math.max(peak, active);
        await gate;
        active--;
      });
      registerCareerBatch(
        (k, fn) => handlers.set(k, fn),
        repo,
        () => null as any,
        {
          unlocked: () => {},
          locked: async (_, fn) => fn(),
          salary,
          generate: async () => ({}),
          sync: async () => {},
        },
      );
      handlers.get("career:batch:start")!(action, [p.id]);
      await vi.waitFor(() => expect(salary).toHaveBeenCalledTimes(limit));
      expect(
        handlers.get("career:batch:snapshot")!().tasks.filter(
          (t: any) => t.action === "salary" && t.state === "Queued",
        ),
      ).toHaveLength(60 - limit);
      release();
      await vi.waitFor(() =>
        expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
      );
      expect(salary).toHaveBeenCalledTimes(60);
      expect(peak).toBe(limit);
    } finally {
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
it("retries failed salary and document operations three times after the initial attempt", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-auto-retry-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  const handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      a = repo.saveApplication(job(p.id));
    const salary = vi.fn(async () => {
      if (salary.mock.calls.length < 4)
        throw Object.assign(new Error("Temporary salary failure"), {
          status: 503,
        });
    });
    const generate = vi.fn(async () => {
      throw Object.assign(new Error("Document failure"), { status: 502 });
    });
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate,
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("workflow", [p.id], [a.id]);
    await vi.waitFor(
      () =>
        expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
      { timeout: 4000 },
    );
    const tasks = handlers.get("career:batch:snapshot")!().tasks;
    expect(salary).toHaveBeenCalledTimes(4);
    expect(generate).toHaveBeenCalledTimes(4);
    expect(tasks.find((t: any) => t.action === "salary")).toMatchObject({
      state: "Done",
      attempt: 4,
    });
    expect(tasks.find((t: any) => t.action === "tailor")).toMatchObject({
      state: "Error",
      attempt: 4,
      error: "Document failure",
    });
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("retries HTTP 429 while continuing the same profile's active and queued jobs", async () => {
  vi.useFakeTimers();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-rate-retry-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s });
  const handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    const apps = Array.from({ length: 40 }, (_, i) =>
      repo.saveApplication(job(p.id, i)),
    );
    let first = true;
    const salary = vi.fn(
      async (_id: string, app: string, signal?: AbortSignal) => {
        signal!.throwIfAborted();
        if (app === apps[0].id && first) {
          first = false;
          throw Object.assign(new Error("HTTP 429"), {
            status: 429,
            retryAfterMs: 3000,
          });
        }
      },
    );
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate: async () => ({}),
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("salary", [p.id]);
    await vi.advanceTimersByTimeAsync(2999);
    expect(salary).toHaveBeenCalledTimes(40);
    expect(
      handlers.get("career:batch:snapshot")!().tasks.filter(
        (t: any) => t.state === "Done",
      ),
    ).toHaveLength(39);
    await vi.advanceTimersByTimeAsync(1);
    await vi.runAllTimersAsync();
    const snapshot = handlers.get("career:batch:snapshot")!();
    expect(snapshot.running).toBe(false);
    expect(snapshot.stopReason).toBe("");
    expect(snapshot.tasks.every((t: any) => t.state === "Done")).toBe(true);
    expect(salary).toHaveBeenCalledTimes(41);
  } finally {
    vi.useRealTimers();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("exhausts only the rate-limited job's retry budget without cancelling other profiles", async () => {
  vi.useFakeTimers();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-profile-rate-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      q = repo.saveProfile(profile());
    repo.saveApplication(job(p.id));
    repo.saveApplication(job(q.id));
    const salary = vi.fn(async (id: string) => {
      if (id === p.id)
        throw Object.assign(new Error("HTTP 429"), { status: 429 });
    });
    registerCareerBatch(
      (key, fn) => handlers.set(key, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate: async () => ({}),
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("salary", [p.id, q.id]);
    await vi.runAllTimersAsync();
    const snapshot = handlers.get("career:batch:snapshot")!();
    expect(snapshot.running).toBe(false);
    expect(snapshot.stopReason).toBe("");
    expect(snapshot.tasks.find((t: any) => t.profileId === p.id)).toMatchObject(
      { state: "Error", attempt: 4 },
    );
    expect(snapshot.tasks.find((t: any) => t.profileId === q.id).state).toBe(
      "Done",
    );
    expect(salary).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
it("does not automatically retry permanent HTTP errors or invalid inputs", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "career-permanent-"));
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    repo.saveApplication(job(p.id));
    const salary = vi.fn(async () => {
      throw Object.assign(new Error("HTTP 403"), { status: 403 });
    });
    const generate = vi.fn(async () => {
      throw new Error("Add a job description before generating.");
    });
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate,
        sync: async () => {},
      },
    );
    handlers.get("career:batch:start")!("workflow", [p.id]);
    await vi.waitFor(() =>
      expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(salary).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("refreshes the selected date, removes red jobs, then generates only fresh rows in that date", async () => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "career-workflow-refresh-"),
  );
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile()),
      old = repo.saveApplication(job(p.id)),
      red = repo.saveApplication({ ...job(p.id, 1), excluded: true }),
      anotherDate = repo.saveApplication({
        ...job(p.id, 2),
        date: "2026-10-16",
      });
    const added = { ...job(p.id, 3), description: "New sheet row" };
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const salary = vi.fn(async (_p: string, id: string) => {
      events.push("salary");
      expect(repo.application(p.id, id).description).not.toBe("");
    });
    const generate = vi.fn(async () => {
      events.push("documents");
      return {};
    });
    const sync = vi.fn(async () => {});
    const syncDate = vi.fn(async (_p: string, date: string) => {
      events.push("sync");
      expect(date).toBe("2026-10-17");
      await gate;
      repo.saveApplication({ ...old, description: "Fresh job description" });
      repo.saveApplication(added);
    });
    const removeRed = vi.fn(async (_p: string, ids: string[]) => {
      events.push("remove red");
      expect(ids).toContain(red.id);
      expect(ids).not.toContain(anotherDate.id);
      repo.deleteApplications(p.id, [red.id]);
    });
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate,
        sync,
        syncDate,
        removeRed,
      },
    );
    const listReads = vi.spyOn(repo, "applications");
    handlers.get("career:batch:start")!("workflow", [p.id], [old.id, red.id], {
      date: "2026-10-17",
      allForDate: true,
    });
    expect(salary).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(listReads).not.toHaveBeenCalled();
    release();
    await vi.waitFor(
      () =>
        expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
      { timeout: 8000 },
    );
    expect(events.slice(0, 2)).toEqual(["sync", "remove red"]);
    expect(salary).toHaveBeenCalledTimes(2);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(salary.mock.calls.map((call) => call[1]).sort()).toEqual(
      [old.id, added.id].sort(),
    );
    expect(syncDate).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 10000);
it("stops before generation if the Links refresh fails", async () => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "career-workflow-refresh-error-"),
  );
  const db = new WorkspaceDatabase(root),
    repo = new CareerRepository(db, { seal: (s) => s, open: (s) => s }),
    handlers = new Map<string, Function>();
  try {
    const p = repo.saveProfile(profile());
    repo.saveApplication(job(p.id));
    const salary = vi.fn(async () => {}),
      generate = vi.fn(async () => ({})),
      removeRed = vi.fn(async () => {});
    registerCareerBatch(
      (k, fn) => handlers.set(k, fn),
      repo,
      () => null as any,
      {
        unlocked: () => {},
        locked: async (_, fn) => fn(),
        salary,
        generate,
        removeRed,
        sync: async () => {},
        syncDate: async () => {
          throw Object.assign(new Error("HTTP 403"), { status: 403 });
        },
      },
    );
    handlers.get("career:batch:start")!("workflow", [p.id], undefined, {
      date: "2026-10-17",
      allForDate: true,
    });
    await vi.waitFor(() =>
      expect(handlers.get("career:batch:snapshot")!().running).toBe(false),
    );
    expect(salary).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(removeRed).not.toHaveBeenCalled();
    expect(handlers.get("career:batch:snapshot")!().tasks[0]).toMatchObject({
      state: "Error",
      error: "HTTP 403",
    });
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
