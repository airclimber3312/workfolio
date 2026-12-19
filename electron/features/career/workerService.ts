import { Worker } from "node:worker_threads";
import path from "node:path";
import { dialog, shell, type BrowserWindow } from "electron";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { CareerRepository } from "./repository";
import { readCareerClipboard, writeCareerClipboard } from "./workerHost";
import { printDocument } from "./documents";
import { ProfileDocuments } from "./profileDocuments";
import { registerCalendarWorker } from "./calendarWorkerService";
import { registerBackgroundWorker } from "./backgroundWorkerService";
import { registerCareerLocalActions } from "./localHostActions";
import { replyCareerCipher } from "./workerCipher";
import type { JobLinksMcpOperation } from "./jobLinksMcp";

/** Profile I/O, parsing, cache transactions and AI orchestration never execute on Electron's UI thread. */
export async function registerCareerWorker(
  handle: (name: string, callback: (...args: any[]) => any) => void,
  db: WorkspaceDatabase,
  window: () => BrowserWindow,
  log: (message: string, level?: "normal" | "debug") => void = () => {},
  prepareLocalAts?:()=>Promise<void>,
) {
  let worker: Worker,
    sequence = 0,
    running = false,
    closed = false,
    stopped: Error | undefined;
  const pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >();
  const channels = new Set<string>();
  registerCareerLocalActions((name, callback) => { channels.add(name); handle(name, callback); }, new CareerRepository(db), window, id => invoke("career:sheet", [id, "pull"]));
  const profileDocuments = new ProfileDocuments(new CareerRepository(db));
  const fail = (error: Error) => {
    running = false;
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  const invoke = (channel: string, args: any[]) =>
    new Promise<any>((resolve, reject) => {
      if (closed || stopped) {
        reject(stopped || new Error("Profile service is closed."));
        return;
      }
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ type: "call", id, channel, args });
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  let prints = 0;
  const printWaiters: (() => void)[] = [];
  async function host(method: string, value: any) {
    switch (method) {
      case "prepareLocalAts":
        return prepareLocalAts?.();
      case "careerLog":
        return typeof value === "string"
          ? log(value)
          : log(
              String(value.message),
              value.level === "debug" ? "debug" : "normal",
            );
      case "openDialog":
        return dialog.showOpenDialog(window(), value);
      case "saveDialog":
        return dialog.showSaveDialog(window(), value);
      case "messageBox":
        return dialog.showMessageBox(window(), value);
      case "openPath":
        return shell.openPath(value);
      case "openExternal":
        return shell.openExternal(value);
      case "readClipboard":
        return readCareerClipboard();
      case "writeClipboard":
        return writeCareerClipboard(value);
      case "print":
        if (prints >= 2)
          await new Promise<void>((resolve) => printWaiters.push(resolve));
        else prints++;
        try {
          return await printDocument(value, true);
        } finally {
          const next = printWaiters.shift();
          if (next) next();
          else prints--;
        }

      default:
        throw new Error("Unsupported profile host operation.");
    }
  }
  const start = () =>
    new Promise<void>((resolve, reject) => {
      const instance = new Worker(path.join(__dirname, "careerWorker.js"), {
        workerData: { root: db.root },
      });
      worker = instance;
      stopped = undefined;
      let ready = false;
      instance.on("error", (error) => {
        if (worker !== instance) return;
        stopped = error;
        fail(error);
        if (!ready) reject(error);
      });
      instance.on("exit", (code) => {
        if (worker !== instance || closed) return;
        const error = new Error(
          "Profile service stopped (" +
            code +
            "). Restart the app to try again.",
        );
        stopped = error;
        fail(error);
        if (!ready) reject(error);
      });
      instance.on("message", (message) => {
        if (worker !== instance) return;
        if (message.type === "ready") {
          ready = true;
          for (const name of message.channels)
            if (!name.startsWith("career:calls:") && !name.startsWith("career:mcp:") && !channels.has(name)) {
              channels.add(name);
              handle(name, (...args) => invoke(name, args));
            }
          resolve();
        } else if (message.type === "busy") running = message.value;
        else if (message.type === "result") {
          running = message.busy;
          const p = pending.get(message.id);
          if (!p) return;
          pending.delete(message.id);
          message.error
            ? p.reject(new Error(message.error))
            : p.resolve(message.value);
        } else if (message.type === "host")
          void host(message.method, message.value).then(
            (value) =>
              instance.postMessage({
                type: "hostResult",
                id: message.id,
                value,
              }),
            (error) =>
              instance.postMessage({
                type: "hostResult",
                id: message.id,
                error: (error as Error).message,
              }),
          );
        else if (message.type === "cipher") replyCareerCipher(message);
      });
    });
  const calendar = await registerCalendarWorker(handle, db.root);
  let reads: Awaited<ReturnType<typeof registerBackgroundWorker>>;
  try {
    reads = await registerBackgroundWorker((name, callback) => { channels.add(name); handle(name, callback); }, db.root, "localReadWorker.js", "Local read");
  } catch (error) { await calendar.close(); throw error; }
  try { await start(); } catch (error) { await Promise.all([calendar.close(), reads.close()]); throw error; }
  return {
    jobLinksMcp: (operation: JobLinksMcpOperation, ...args: unknown[]) => invoke("career:mcp:" + operation, args),
    reminderSnapshot: (): Promise<import("../../../shared/careerCallReminders").CallReminderSnapshot> => calendar.invoke("career:calls:reminder-snapshot", []),
    reminderPayload: (id?: string): Promise<import("../../../shared/careerCallReminders").CallReminderPayload> => calendar.invoke("career:calls:reminder-payload", [id]),
    busy: () => running || pending.size > 0 || calendar.busy() || reads.busy(),
    profileDocumentResponse: (request: Request) =>
      profileDocuments.response(request),
    close: async () => {
      closed = true;
      fail(new Error("Profile service closed."));
      await Promise.all([worker.terminate(), calendar.close(), reads.close()]);
    },
    reload: async () => {
      fail(new Error("Profile service reloaded."));
      const old = worker;
      worker = null as any;
      await old.terminate();
      await Promise.all([calendar.reload(), reads.reload()]);
      await start();
    },
  };
}
