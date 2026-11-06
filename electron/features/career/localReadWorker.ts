import { parentPort, workerData } from "node:worker_threads";
import { WorkspaceDatabase } from "../../infrastructure/database";
import { CareerRepository } from "./repository";
import { registerCareerLocalReads } from "./localReadService";

const port = parentPort!;
const database = new WorkspaceDatabase(workerData.root, { readOnly: true });
const handlers = new Map<string, (...args: any[]) => any>();
registerCareerLocalReads((name, handler) => handlers.set(name, handler), new CareerRepository(database));
port.on("message", async message => {
  if (message.type !== "call") return;
  try {
    const handler = handlers.get(message.channel);
    if (!handler) throw new Error("Unknown local read operation.");
    port.postMessage({ type: "result", id: message.id, value: await handler(...message.args) });
  } catch (error) {
    port.postMessage({ type: "result", id: message.id, error: (error as Error).message });
  }
});
port.postMessage({ type: "ready", channels: [...handlers.keys()] });
