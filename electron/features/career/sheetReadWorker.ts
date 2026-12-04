import { parentPort, workerData } from "node:worker_threads";
import { apiJson } from "./poe";
import { readSheetTab } from "./readSheetTab";
const port = parentPort!;
let sequence = 0;
const permits = new Map<
  number,
  { resolve: () => void; reject: (e: Error) => void }
>();
port.on("message", (message) => {
  const permit = permits.get(message.id);
  if (!permit) return;
  permits.delete(message.id);
  message.error ? permit.reject(new Error(message.error)) : permit.resolve();
});
const beforeAttempt = () =>
  new Promise<void>((resolve, reject) => {
    const id = ++sequence;
    permits.set(id, { resolve, reject });
    port.postMessage({ type: "permit", id });
  });
void readSheetTab(workerData.sheet, workerData.tab, (url) =>
  apiJson(
    url,
    { headers: { Authorization: "Bearer " + workerData.token } },
    0,
    {
      beforeAttempt,
      onRateLimit: retryAfterMs => port.postMessage({ type: "rateLimit", retryAfterMs }),
      maxRetries: 5,
      maxResponseBytes: 2000000,
      timeoutMs: 185000,
    },
  ),
).then(
  (result) => port.postMessage({ type: "result", result }),
  (error) =>
    port.postMessage({
      type: "error",
      message: (error as Error).message,
      status: error.status,
      retryAfterMs: error.retryAfterMs,
    }),
);
