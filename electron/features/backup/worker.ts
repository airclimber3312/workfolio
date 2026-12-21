import fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import type { BackupProgress } from "../../../shared/backupProgress";
import { WorkspaceDatabase } from "../../infrastructure/database";
import { createBackup, inspectBackup, restoreBackup } from "./archive";
import type { BackupCommand } from "./workerClient";

const port = parentPort!;
const root = workerData.root as string;
let backup: Awaited<ReturnType<typeof inspectBackup>> | undefined;
let lastStage = "", lastProgressTime = 0;

function progress(value: BackupProgress) {
  const now = performance.now();
  if (value.stage !== lastStage || now - lastProgressTime >= 120 || (value.total > 0 && value.done === value.total)) {
    lastStage = value.stage;
    lastProgressTime = now;
    port.postMessage({ progress: value });
  }
}

port.on("message", async (command: BackupCommand) => {
  let db: WorkspaceDatabase | undefined;
  try {
    let value;
    if (command.type === "inspect") {
      backup = await inspectBackup(command.file, root, progress);
      const m = backup.manifest;
      value = {
        scope: m.scope, createdAt: m.createdAt, missing: m.missing.length,
        notes: m.notes.length, recordings: m.recordings.length, jobs: m.jobs.length,
        profiles: m.career?.profiles.length ?? 0,
        calls: (m.callCalendar ?? m.career?.callCalendar)?.calls.length ?? 0,
        media: m.files.filter(file => file.media).length,
      };
    } else if (command.type === "dispose") {
      backup?.dispose();
      backup = undefined;
    } else {
      db = new WorkspaceDatabase(root, { readOnly: command.type === "create" });
      if (command.type === "create") {
        value = await createBackup(db, command.file, progress, command.options);
      } else {
        if (!backup) throw new Error("Open a backup before restoring it.");
        const safety = path.join(root, "backups");
        fs.mkdirSync(safety, { recursive: true });
        await createBackup(db, path.join(safety, "Before-restore-" + Date.now() + ".wfb.gz"), item => {
          progress({ ...item, stage: "Safety backup · " + item.stage });
        });
        value = restoreBackup(db, backup, progress);
      }
    }
    db?.close();
    db = undefined;
    port.postMessage({ value });
  } catch (error) {
    db?.close();
    port.postMessage({ error: (error as Error).message });
  }
});
