import { parentPort, workerData } from "node:worker_threads";
import { WorkspaceDatabase } from "../../infrastructure/database";
import { registerCareer } from "./register";
const port = parentPort!;
const handlers = new Map<string, (...args: any[]) => any>();
const database = new WorkspaceDatabase(workerData.root);
const service = registerCareer(
  (name, callback) => handlers.set(name, callback),
  database,
  () => null as any,
);
let lastBusy = false;
const publishBusy = () => {
  const value = service.busy();
  if (value !== lastBusy) {
    lastBusy = value;
    port.postMessage({ type: "busy", value });
  }
};
const timer = setInterval(publishBusy, 200);
timer.unref();
port.on("message", async (message) => {
  if (message.type !== "call") return;
  try {
    const handler = handlers.get(message.channel);
    if (!handler) throw new Error("Unknown profile operation.");
    const value = await handler(...message.args);
    port.postMessage({
      type: "result",
      id: message.id,
      value,
      busy: service.busy(),
    });
  } catch (error) {
    const e = error as Error & {
      issues?: { path: string[]; message: string }[];
    };
    const text = e.issues
      ? e.issues
          .map(
            (issue) =>
              (issue.path.length ? issue.path.join(".") + ": " : "") +
              issue.message,
          )
          .join("; ")
      : e.message;
    port.postMessage({
      type: "result",
      id: message.id,
      error: text,
      busy: service.busy(),
    });
  } finally {
    publishBusy();
  }
});
port.postMessage({ type: "ready", channels: [...handlers.keys()] });
