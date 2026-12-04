import { profileRequestContext } from "./profileConcurrency";
import { Worker } from "node:worker_threads";
import path from "node:path";
import fs from "node:fs";
import { CareerHttpError } from "./generationControl";
import type { SheetTabResult } from "./readSheetTab";
export function backgroundSheetRead(
  sheet: string,
  tab: "Overview" | "Blacklist",
  token: string,
  permit: () => Promise<void>,
  createWorker?: (file: string, data: object) => Worker,
): Promise<SheetTabResult> {
  const slots = profileRequestContext.getStore();
  const adjacent = path.join(__dirname, "sheetReadWorker.js");
  const file = fs.existsSync(adjacent)
    ? adjacent
    : path.resolve(
        __dirname,
        "../../../dist-electron/electron/features/career/sheetReadWorker.js",
      );
  return new Promise((resolve, reject) => {
    const data = { sheet, tab, token },
      worker = createWorker
        ? createWorker(file, data)
        : new Worker(file, { workerData: data });
    let completed = false;
    const finish = (error: Error | undefined, result?: SheetTabResult) => {
      if (completed) return;
      completed = true;
      void worker.terminate();
      error ? reject(error) : resolve(result!);
    };
    worker.on("message", (message) => {
      if (message.type === "rateLimit" && !completed) slots?.rateLimited(message.retryAfterMs);
      if (message.type === "permit")
        void permit().then(
          () => {
            if (!completed) worker.postMessage({ id: message.id });
          },
          (error) => {
            if (!completed)
              worker.postMessage({
                id: message.id,
                error: (error as Error).message,
              });
          },
        );
      if (message.type === "result") finish(undefined, message.result);
      if (message.type === "error")
        finish(
          message.status
            ? new CareerHttpError(
                message.message,
                message.status,
                message.retryAfterMs,
              )
            : new Error(message.message),
        );
    });
    worker.on("error", (error) => finish(error));
    worker.on("exit", (code) => {
      if (!completed)
        finish(
          new Error(
            "Background sheet reader exited before completing (" + code + ").",
          ),
        );
    });
  });
}
