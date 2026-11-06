import { registerBackgroundWorker } from "./backgroundWorkerService";

/** A separate worker keeps local interview actions independent of sheet workloads. */
export function registerCalendarWorker(handle: (name: string, callback: (...args: any[]) => any) => void, root: string) {
  return registerBackgroundWorker(handle, root, "calendarWorker.js", "Calendar");
}
