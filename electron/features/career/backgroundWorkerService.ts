import { Worker } from "node:worker_threads";
import path from "node:path";
import { replyCareerCipher } from "./workerCipher";

/** A dedicated service keeps local actions independent of generation workloads. */
export async function registerBackgroundWorker(handle: (name: string, callback: (...args: any[]) => any) => void, root: string, entry: string, label: string) {
  let worker: Worker | undefined, sequence = 0, closed = false, stopped: Error | undefined;
  const channels = new Set<string>();
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  const fail = (error: Error) => { for (const request of pending.values()) request.reject(error); pending.clear(); };
  const invoke = (channel: string, args: any[]) => new Promise<any>((resolve, reject) => {
    if (closed || stopped || !worker) { reject(stopped || new Error(`${label} service is closed.`)); return; }
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    try { worker.postMessage({ type: "call", id, channel, args }); }
    catch (error) { pending.delete(id); reject(error); }
  });
  const start = () => new Promise<void>((resolve, reject) => {
    const instance = new Worker(path.join(__dirname, entry), { workerData: { root } });
    worker = instance; stopped = undefined;
    let ready = false;
    const stop = (error: Error) => { if (worker !== instance || closed) return; stopped = error; fail(error); if (!ready) reject(error); };
    instance.on("error", stop);
    instance.on("exit", code => stop(new Error(`${label} service stopped (${code}). Restart Workfolio to try again.`)));
    instance.on("message", message => {
      if (worker !== instance) return;
      if (message.type === "ready") {
        ready = true;
        for (const name of message.channels) if (!channels.has(name)) { channels.add(name); handle(name, (...args) => invoke(name, args)); }
        resolve();
      } else if (message.type === "cipher") replyCareerCipher(message);
      else if (message.type === "result") {
        const request = pending.get(message.id); if (!request) return;
        pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error)); else request.resolve(message.value);
      }
    });
  });
  await start();
  return {
    invoke,
    busy: () => pending.size > 0,
    close: async () => { closed = true; fail(new Error(`${label} service closed.`)); const old = worker; worker = undefined; await old?.terminate(); },
    reload: async () => { fail(new Error(`${label} service reloaded.`)); const old = worker; worker = undefined; await old?.terminate(); await start(); },
  };
}
