import { dialog, type BrowserWindow } from "electron";
import { z } from "zod";
import type { BackupProgress } from "../../../shared/backupProgress";
import type { Settings } from "../../../shared/schema";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { openBackupWorker } from "./workerClient";

const filters = [{ name: "Compressed Workfolio backup", extensions: ["gz"] }];

export function registerBackup(handle: (channel: string, callback: (...args: any[]) => Promise<unknown>) => void, options: {
  database: WorkspaceDatabase;
  window: () => BrowserWindow;
  assertIdle: () => void;
  lock: (value: boolean) => void;
  notify: (value: BackupProgress | null) => void;
  restored: (settings: Settings) => void | Promise<void>;
}) {
  const { database, window, assertIdle, lock, notify, restored } = options;
  async function withWorker<T>(initialStage: string, action: (worker: ReturnType<typeof openBackupWorker>) => Promise<T>) {
    assertIdle();
    lock(true);
    notify({ stage: initialStage, done: 0, total: 0 });
    let worker: ReturnType<typeof openBackupWorker> | undefined;
    try {
      worker = openBackupWorker(database.root, notify);
      return await action(worker);
    } finally {
      try { await worker?.close(); }
      finally { lock(false); notify(null); }
    }
  }

  handle("workspace:backup", value => {
    const selections = z.object({ scope: z.enum(["all", "career", "calendar"]).default("all"), includeMedia: z.boolean().optional() }).parse(value ?? {});
    return withWorker("Choose a backup location", async worker => {
      const scope = selections.scope === "all" ? "" : selections.scope === "career" ? "Career-" : "Calendar-";
      const result = await dialog.showSaveDialog(window(), {
        title: "Back up workspace", defaultPath: "Workfolio-" + scope + new Date().toISOString().slice(0, 10) + ".wfb.gz", filters,
      });
      if (result.canceled || !result.filePath) return null;
      if (!result.filePath.endsWith(".wfb.gz")) throw new Error("Use a .wfb.gz backup filename.");
      return worker.run({ type: "create", file: result.filePath, options: selections });
    });
  });

  handle("workspace:restore", async () => {
    const applied = await withWorker("Choose a backup to restore", async worker => {
      const result = await dialog.showOpenDialog(window(), { title: "Restore workspace backup", properties: ["openFile"], filters });
      if (result.canceled) return false;
      const m = await worker.run({ type: "inspect", file: result.filePaths[0] });
      const data = m.scope === "calendar" ? `${m.calls} interview records.`
        : m.scope === "career" ? `${m.profiles} career profiles and ${m.calls} interview records.`
        : `${m.notes} notes, ${m.recordings ? `${m.recordings} recordings, ` : ""}${m.jobs} transcription jobs, and ${m.profiles} career profiles.`;
      notify({ stage: "Review restore confirmation", done: 0, total: 0 });
      const confirmation = await dialog.showMessageBox(window(), {
        type: "warning", buttons: ["Cancel", "Restore backup"], defaultId: 0, cancelId: 0,
        message: m.scope === "calendar" ? "Replace the call calendar?"
          : m.scope === "career" ? "Replace career profiles and call calendar?" : "Restore this backup and replace current workspace data?",
        detail: `${data} Backup date: ${new Date(m.createdAt).toLocaleString("en-US")}. ${m.missing} unavailable files were skipped. ${m.media} archived media files will be restored as new copies. Save any unsaved edits first. An automatic safety backup will be created before replacement.`,
      });
      if (confirmation.response !== 1) return false;
      const settings = await worker.run({ type: "restore" });
      notify({ stage: "Refreshing workspace", done: 0, total: 0 });
      await restored(settings);
      return true;
    });
    if (applied) {
      const contents = window().webContents;
      contents.once("will-prevent-unload", event => event.preventDefault());
      contents.reload();
    }
    return applied;
  });
}
