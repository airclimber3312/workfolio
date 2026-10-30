import { isMainThread, parentPort } from "node:worker_threads";
import type {
  BrowserWindow,
  OpenDialogOptions,
  SaveDialogOptions,
  MessageBoxOptions,
} from "electron";

let sequence = 0;
const pending = new Map<
  number,
  { resolve: (value: any) => void; reject: (error: Error) => void }
>();
if (!isMainThread)
  parentPort!.on("message", (message) => {
    if (message.type !== "hostResult") return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    message.error
      ? request.reject(new Error(message.error))
      : request.resolve(message.value);
  });
export function hostCall(method: string, value?: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    parentPort!.postMessage({ type: "host", id, method, value });
  });
}
// Only OS key storage needs a synchronous reply. The waiting thread is the worker.
export function hostCipher(method: "seal" | "open", value: string): string {
  const state = new Int32Array(new SharedArrayBuffer(8));
  const bytes = new Uint8Array(
    new SharedArrayBuffer(Math.max(65536, Buffer.byteLength(value) * 3 + 4096)),
  );
  parentPort!.postMessage({
    type: "cipher",
    method,
    value,
    state: state.buffer,
    bytes: bytes.buffer,
  });
  if (Atomics.wait(state, 0, 0, 60000) === "timed-out")
    throw new Error("OS secure storage did not respond.");
  const result = JSON.parse(
    Buffer.from(bytes.subarray(0, state[1])).toString("utf8"),
  );
  if (result.error) throw new Error(result.error);
  return result.value;
}
export const careerDialog = {
  showSaveDialog: (window: BrowserWindow, options: SaveDialogOptions) =>
    isMainThread
      ? (require("electron") as typeof import("electron")).dialog.showSaveDialog(window, options)
      : hostCall("saveDialog", options),
  showOpenDialog: (window: BrowserWindow, options: OpenDialogOptions) =>
    isMainThread
      ? (
          require("electron") as typeof import("electron")
        ).dialog.showOpenDialog(window, options)
      : hostCall("openDialog", options),
  showMessageBox: (window: BrowserWindow, options: MessageBoxOptions) =>
    isMainThread
      ? (
          require("electron") as typeof import("electron")
        ).dialog.showMessageBox(window, options)
      : hostCall("messageBox", options),
};
export const careerShell = {
  openPath: (file: string) =>
    isMainThread
      ? (require("electron") as typeof import("electron")).shell.openPath(file)
      : hostCall("openPath", file),
  openExternal: (url: string) =>
    isMainThread
      ? (require("electron") as typeof import("electron")).shell.openExternal(
          url,
        )
      : hostCall("openExternal", url),
};
export async function readCareerClipboard(): Promise<{
  text: string;
  html: string;
}> {
  if (!isMainThread) return hostCall("readClipboard");
  const { clipboard } = require("electron") as typeof import("electron");
  const text = await clipboard.readText(),
    items = await clipboard.read();
  const item = items.find((item) => item.types.includes("text/html"));
  return {
    text,
    html: item ? await (await item.getType("text/html")).text() : "",
  };
}
export async function writeCareerClipboard(text: string) {
  if (isMainThread)
    (require("electron") as typeof import("electron")).clipboard.writeText(
      text,
    );
  else await hostCall("writeClipboard", text);
}

export async function emitCareerLog(
  message: string,
  level: "normal" | "debug" = "normal",
) {
  if (!isMainThread) await hostCall("careerLog", { message, level });
}
