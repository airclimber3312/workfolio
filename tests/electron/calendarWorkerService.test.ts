import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ workers: [] as any[] }));
vi.mock("electron", () => ({ dialog: {}, shell: {}, safeStorage: {}, BrowserWindow: class {} }));
vi.mock("node:worker_threads", async importOriginal => {
  const original = await importOriginal<typeof import("node:worker_threads")>();
  const { EventEmitter } = await import("node:events");
  return { ...original, Worker: class extends EventEmitter {
    calendar: boolean; calls: any[] = []; terminated = false;
    constructor(entry: string) {
      super(); this.calendar = String(entry).endsWith("calendarWorker.js"); state.workers.push(this);
      queueMicrotask(() => this.emit("message", { type: "ready", channels: this.calendar
        ? ["career:calls:profiles", "career:calls:read", "career:calls:reminder-snapshot", "career:calls:reminder-payload"]
        : ["career:snapshot", "career:calls:profiles", "career:calls:read"] }));
    }
    postMessage(message: any) {
      this.calls.push(message);
      if (!this.calendar) return; // Simulate a sheet worker occupied by a long operation.
      const value = message.channel === "career:calls:profiles" ? [{ id: "local-profile", name: "Local candidate" }]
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
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { registerCareerWorker } from "../../electron/features/career/workerService";

it("routes profiles, calendar reads and reminders independently of a blocked sheet worker and reloads both services", async () => {
  state.workers.length = 0;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-worker-service-")), db = new WorkspaceDatabase(root);
  const handlers = new Map<string, (...args: any[]) => any>();
  const service = await registerCareerWorker((key, handler) => {
    if (handlers.has(key)) throw new Error("IPC handler registered twice: " + key);
    handlers.set(key, handler);
  }, db, () => null as any);
  try {
    const sheet = state.workers.find(worker => !worker.calendar), calendar = state.workers.find(worker => worker.calendar);
    const blocked = handlers.get("career:snapshot")!();
    const rejectedOnReload = expect(blocked).rejects.toThrow("Profile service reloaded");
    expect(await handlers.get("career:calls:profiles")!()).toEqual([{ id: "local-profile", name: "Local candidate" }]);
    expect(await handlers.get("career:calls:read")!()).toMatchObject({ calls: [] });
    expect(await service.reminderSnapshot()).toMatchObject({ calls: [] });
    expect(await service.reminderPayload()).toMatchObject({ userName: "Local candidate" });
    expect(sheet.calls.map((message: any) => message.channel)).toEqual(["career:snapshot"]);
    expect(calendar.calls.map((message: any) => message.channel)).toEqual(["career:calls:profiles", "career:calls:read", "career:calls:reminder-snapshot", "career:calls:reminder-payload"]);
    expect(service.busy()).toBe(true);
    await service.reload(); await rejectedOnReload;
    expect(sheet.terminated).toBe(true); expect(calendar.terminated).toBe(true);
    expect(state.workers).toHaveLength(4);
    expect(await handlers.get("career:calls:profiles")!()).toHaveLength(1);
    expect(service.busy()).toBe(false);
  } finally { await service.close(); db.close(); fs.rmSync(root, { recursive: true, force: true }); }
  expect(state.workers.every(worker => worker.terminated)).toBe(true);
});
