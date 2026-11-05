import { parentPort, workerData } from "node:worker_threads";
import { WorkspaceDatabase } from "../../infrastructure/database";
import { createCalendarDispatcher, registerInterviewCalendar } from "./calendarService";

const port = parentPort!;
const database = new WorkspaceDatabase(workerData.root);
// Wait asynchronously for writes so other calendar reads can still be served.
database.connection.exec("PRAGMA busy_timeout=0;");
const handlers = new Map<string, (...args: any[]) => any>();
registerInterviewCalendar((name, handler) => handlers.set(name, handler), database);
const dispatch = createCalendarDispatcher(handlers);
port.on("message", async message => {
  if (message.type !== "call") return;
  try {
    const value = await dispatch(message.channel, message.args);
    port.postMessage({ type: "result", id: message.id, value });
  } catch (error) {
    const value = error as Error & { issues?: { path: (string | number)[]; message: string }[] };
    port.postMessage({ type: "result", id: message.id, error: value.issues ? value.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ") : value.message });
  }
});
port.postMessage({ type: "ready", channels: [...handlers.keys()] });
