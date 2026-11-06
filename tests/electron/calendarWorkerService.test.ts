import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ workers: [] as any[], readClipboard: vi.fn(), openExternal: vi.fn(), openPath: vi.fn(), chooseFolder: vi.fn() }));
vi.mock("../../electron/features/career/workerHost", async importOriginal => ({
  ...await importOriginal<typeof import("../../electron/features/career/workerHost")>(),
  readCareerClipboard: state.readClipboard,
  careerShell: { openExternal: state.openExternal, openPath: state.openPath },
  careerDialog: { showOpenDialog: state.chooseFolder },
}));
vi.mock("electron", () => ({ dialog: {}, shell: {}, safeStorage: {}, BrowserWindow: class {} }));
vi.mock("node:worker_threads", async importOriginal => {
  const original = await importOriginal<typeof import("node:worker_threads")>();
  const { EventEmitter } = await import("node:events");
  return { ...original, Worker: class extends EventEmitter {
    calendar: boolean; reader: boolean; calls: any[] = []; terminated = false;
    constructor(entry: string) {
      super(); this.calendar = String(entry).endsWith("calendarWorker.js"); this.reader = String(entry).endsWith("localReadWorker.js"); state.workers.push(this);
      queueMicrotask(() => this.emit("message", { type: "ready", channels: this.calendar
        ? ["career:calls:profiles", "career:calls:read", "career:calls:reminder-snapshot", "career:calls:reminder-payload"]
        : this.reader ? ["career:private", "career:jobs:preferences", "career:urls:rules"]
        : ["career:snapshot", "career:calls:profiles", "career:calls:read", "career:clipboard:read", "career:password", "career:url", "career:folder:choose", "career:sheet-template:open", "career:private", "career:jobs:preferences", "career:urls:rules"] }));
    }
    postMessage(message: any) {
      this.calls.push(message);
      if (!this.calendar && !this.reader) return; // Simulate a sheet worker occupied by a long operation.
      const value = this.reader ? { localRead: message.channel } : message.channel === "career:calls:profiles" ? [{ id: "local-profile", name: "Local candidate" }]
        : message.channel === "career:calls:reminder-payload" ? { userName: "Local candidate" }
        : { calls: [], settings: { enabled: true } };
      queueMicrotask(() => this.emit("message", { type: "result", id: message.id, value }));
    }
    async terminate() { this.terminated = true; this.emit("exit", 0); return 0; }
  } };
});
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { profileSchema } from "../../shared/career";
import { CareerRepository } from "../../electron/features/career/repository";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { registerCareerWorker } from "../../electron/features/career/workerService";

it("routes profiles, calendar reads, clipboard and reminders independently of a blocked sheet worker and reloads all services", async () => {
  state.workers.length = 0;
  const clipboard = { text: "Engineer\tExample\tReact", html: "<table><tr><td>Engineer</td><td>Example</td><td>React</td></tr></table>" };
  state.readClipboard.mockReset().mockResolvedValue(clipboard);
  state.openExternal.mockReset().mockResolvedValue(undefined);
  state.chooseFolder.mockReset().mockResolvedValue({ canceled: false, filePaths: ["F:/output"] });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-worker-service-")), db = new WorkspaceDatabase(root);
  const profile = new CareerRepository(db).saveProfile(profileSchema.parse({ id: randomUUID(), name: "Candidate", sheetId: "example-sheet", createdAt: 1, updatedAt: 1 }));
  const handlers = new Map<string, (...args: any[]) => any>();
  const service = await registerCareerWorker((key, handler) => {
    if (handlers.has(key)) throw new Error("IPC handler registered twice: " + key);
    handlers.set(key, handler);
  }, db, () => null as any);
  try {
    const sheet = state.workers.find(worker => !worker.calendar && !worker.reader), calendar = state.workers.find(worker => worker.calendar);
    const blocked = handlers.get("career:snapshot")!();
    const rejectedOnReload = expect(blocked).rejects.toThrow("Profile service reloaded");
    expect(await handlers.get("career:clipboard:read")!()).toEqual(clipboard);
    expect(state.readClipboard).toHaveBeenCalledTimes(1);
    expect(await handlers.get("career:password")!()).toEqual(expect.any(String));
    expect(await handlers.get("career:folder:choose")!()).toBe("F:/output");
    await handlers.get("career:url")!("https://example.com/meeting");
    await handlers.get("career:sheet-template:open")!();
    expect(state.openExternal).toHaveBeenCalledWith("https://example.com/meeting");
    expect(await handlers.get("career:sheet")!(profile.id, "open")).toEqual({ message: "Google Sheet opened." });
    expect(state.openExternal).toHaveBeenCalledWith("https://docs.google.com/spreadsheets/d/example-sheet/edit");
    await expect(handlers.get("career:url")!("javascript:alert(1)")).rejects.toThrow("HTTP or HTTPS");
    await expect(handlers.get("career:url")!("https://user:secret@example.com")).rejects.toThrow("without credentials");
    await expect(handlers.get("career:url")!("file:///C:/unknown.pdf")).rejects.toThrow("not available");
    for (const name of ["career:private", "career:jobs:preferences", "career:urls:rules"])
      expect(await handlers.get(name)!()).toEqual({ localRead: name });
    expect(await handlers.get("career:calls:profiles")!()).toEqual([{ id: "local-profile", name: "Local candidate" }]);
    expect(await handlers.get("career:calls:read")!()).toMatchObject({ calls: [] });
    expect(await service.reminderSnapshot()).toMatchObject({ calls: [] });
    expect(await service.reminderPayload()).toMatchObject({ userName: "Local candidate" });
    expect(sheet.calls.map((message: any) => message.channel)).toEqual(["career:snapshot"]);
    expect(calendar.calls.map((message: any) => message.channel)).toEqual(["career:calls:profiles", "career:calls:read", "career:calls:reminder-snapshot", "career:calls:reminder-payload"]);
    expect(service.busy()).toBe(true);
    await service.reload(); await rejectedOnReload;
    expect(sheet.terminated).toBe(true); expect(calendar.terminated).toBe(true);
    expect(state.workers).toHaveLength(6);
    expect(await handlers.get("career:calls:profiles")!()).toHaveLength(1);
    expect(await handlers.get("career:clipboard:read")!()).toEqual(clipboard);
    expect(state.readClipboard).toHaveBeenCalledTimes(2);
    expect(state.workers.filter(worker => !worker.calendar).at(-1).calls).toEqual([]);
    expect(await handlers.get("career:jobs:preferences")!()).toEqual({ localRead: "career:jobs:preferences" });
    expect(service.busy()).toBe(false);
  } finally { await service.close(); db.close(); fs.rmSync(root, { recursive: true, force: true }); }
  expect(state.workers.every(worker => worker.terminated)).toBe(true);
});
