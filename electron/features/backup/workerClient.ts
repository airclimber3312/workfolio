import path from "node:path";
import { Worker } from "node:worker_threads";
import type { BackupProgress } from "../../../shared/backupProgress";
import type { Settings } from "../../../shared/schema";

type BackupOptions = { scope?: "all" | "career" | "calendar"; includeMedia?: boolean };
export type BackupCommand =
  | { type: "create"; file: string; options: BackupOptions }
  | { type: "inspect"; file: string }
  | { type: "restore" }
  | { type: "dispose" };

type BackupResult = {
  create: { path: string; missing: number };
  inspect: {
    scope: NonNullable<BackupOptions["scope"]>; createdAt: number; missing: number;
    notes: number; recordings: number; jobs: number; profiles: number; calls: number; media: number;
  };
  restore: Settings;
  dispose: undefined;
};

export function openBackupWorker(root: string, notify: (value: BackupProgress) => void) {
  const worker = new Worker(path.join(__dirname, "worker.js"), { workerData: { root } });
  let pending: { resolve: (value: unknown) => void; reject: (error: Error) => void } | undefined;
  let stopped: Error | undefined;
  const stop = (error: Error) => {
    stopped ??= error;
    pending?.reject(stopped);
    pending = undefined;
  };
  worker.on("error", stop);
  worker.on("exit", () => stop(new Error("The workspace backup worker stopped.")));
  worker.on("message", (message: { progress?: BackupProgress; error?: string; value?: unknown }) => {
    if (message.progress) { notify(message.progress); return; }
    const request = pending;
    pending = undefined;
    if (message.error) request?.reject(new Error(message.error));
    else request?.resolve(message.value);
  });
  function run<C extends BackupCommand>(command: C): Promise<BackupResult[C["type"]]> {
    return new Promise((resolve, reject) => {
      if (stopped) { reject(stopped); return; }
      if (pending) { reject(new Error("A backup operation is already running.")); return; }
      pending = { resolve: value => resolve(value as BackupResult[C["type"]]), reject };
      try { worker.postMessage(command); }
      catch (error) { pending = undefined; reject(error); }
    });
  }
  return {
    run,
    close: async () => {
      try { if (!stopped) await run({ type: "dispose" }); }
      finally { await worker.terminate(); }
    },
  };
}
