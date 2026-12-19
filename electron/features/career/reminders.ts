import { BrowserWindow, clipboard, ipcMain, screen, shell } from "electron";
import path from "node:path";
import { z } from "zod";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { callReminderDue, callReminderKey, type CallReminderPayload, type CallReminderReceipt, type CallReminderSnapshot } from "../../../shared/careerCallReminders";
import { interviewReminderHTML } from "./reminderView";
import { meetingLinkTarget } from "../../../shared/careerMeetingLink";
import { isUntimedInterviewStage } from "../../../shared/careerInterviewTypes";

const receiptSchema = z.record(z.object({ shownAt: z.number(), snoozeUntil: z.number().optional(), dismissed: z.boolean().optional() }));
type ReminderWindow = { window?: BrowserWindow; ready?: Promise<void>; payload?: CallReminderPayload };

export function createInterviewReminders(options: {
  db: WorkspaceDatabase; main: () => BrowserWindow | undefined; paused: () => boolean;
  snapshot: () => Promise<CallReminderSnapshot>; payload: (id?: string) => Promise<CallReminderPayload>;
  register: (name: string, callback: (...args: any[]) => any) => void; log?: (message: string) => void;
}) {
  const scheduled: ReminderWindow = {}, preview: ReminderWindow = {};
  let scheduledKey: string | undefined;
  let previewRequest = 0;
  let checking = false, checkAgain = false, destroyed = false, lastError = "";
  const readReceipts = () => receiptSchema.parse(JSON.parse(String(options.db.connection.prepare("SELECT data FROM career_settings WHERE key='call-reminder-deliveries'").get()?.data || "{}")));
  const putReceipt = (key: string, receipt: CallReminderReceipt) => options.db.transaction(() => {
    const entries = Object.entries({ ...readReceipts(), [key]: receipt }).sort((a, b) => b[1].shownAt - a[1].shownAt).slice(0, 10000);
    options.db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-reminder-deliveries',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(JSON.stringify(Object.fromEntries(entries)));
  });
  const ensureWindow = async (popup: ReminderWindow) => {
    if (!popup.window || popup.window.isDestroyed()) {
      const main = options.main();
      const area = main && !main.isDestroyed() ? screen.getDisplayMatching(main.getBounds()).workArea : screen.getPrimaryDisplay().workArea;
      const width = Math.min(440, area.width - 24), height = Math.min(620, area.height - 32);
      const created = new BrowserWindow({
        title: "Workfolio interview reminder", width, height,
        x: popup === preview ? area.x + 16 : area.x + area.width - width - 16, y: area.y + area.height - height - 16,
        frame: false, resizable: false, minimizable: false, maximizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
        transparent: true, backgroundColor: "#00000000", hasShadow: true,
        webPreferences: { preload: path.join(__dirname, "reminderPreload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
      });
      popup.window = created;
      created.setAlwaysOnTop(true, "screen-saver");
      created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      created.webContents.on("will-navigate", event => event.preventDefault());
      created.on("close", event => {
        if (destroyed) return;
        event.preventDefault();
        try { finish(popup, false); } catch (error) { options.log?.("Interview reminder: " + (error as Error).message); }
      });
      created.on("closed", () => {
        if (popup.window !== created) return;
        popup.window = undefined;
        popup.ready = undefined;
        popup.payload = undefined;
        if (popup === scheduled) scheduledKey = undefined;
      });
      popup.ready = created.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(interviewReminderHTML)).catch(error => {
        if (!created.isDestroyed()) created.destroy();
        throw error;
      });
    }
    await popup.ready;
    if (destroyed || !popup.window || popup.window.isDestroyed()) throw new Error("The interview reminder window is closed.");
    return popup.window;
  };
  const show = (popup: ReminderWindow, window: BrowserWindow, payload: CallReminderPayload) => {
    popup.payload = payload;
    window.setTitle("Interview reminder · " + payload.call.company);
    window.webContents.send("interview:reminder:data", { ...payload, preview: popup === preview });
    window.setAlwaysOnTop(true, "screen-saver");
    if (popup === preview) window.show();
    else window.showInactive();
  };
  const finish = (popup: ReminderWindow, snooze: boolean) => {
    if (popup === scheduled) {
      if (options.paused()) throw new Error("Wait for workspace backup or restore to finish.");
      if (scheduledKey) putReceipt(scheduledKey, { shownAt: Date.now(), ...(snooze ? { snoozeUntil: Date.now() + 5 * 60000 } : { dismissed: true }) });
      scheduledKey = undefined;
    } else {
      previewRequest++;
    }
    popup.payload = undefined;
    popup.window?.hide();
    if (popup === scheduled) void check();
  };
  const check = async () => {
    if (destroyed || options.paused()) return;
    if (checking) { checkAgain = true; return; }
    checking = true;
    try {
      const snapshot = await options.snapshot();
      if (destroyed || options.paused()) return;
      if (scheduled.payload && (!snapshot.settings.enabled || !snapshot.calls.some(call => call.id === scheduled.payload?.call.id && ["Scheduled", "Awaiting feedback"].includes(call.outcome) && call.reminderMinutes !== null && callReminderKey(call, snapshot.settings) === scheduledKey && Date.parse(call.startsAt) + call.duration * 60000 > Date.now()))) {
        scheduledKey = undefined;
        scheduled.payload = undefined;
        scheduled.window?.hide();
      }
      if (scheduled.payload || !snapshot.settings.enabled) return;
      const receipts = readReceipts(), now = Date.now();
      const due = snapshot.calls.filter(call => callReminderDue(call, snapshot.settings, now, receipts[callReminderKey(call, snapshot.settings)])).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
      if (due[0]) {
        const payload = await options.payload(due[0].id);
        const window = await ensureWindow(scheduled);
        const key = callReminderKey(payload.call, snapshot.settings);
        if (!destroyed && !options.paused() && !scheduled.payload && payload.call.startsAt === due[0].startsAt &&
            callReminderDue(payload.call, snapshot.settings, Date.now(), receipts[key])) {
          putReceipt(key, { shownAt: Date.now() });
          scheduledKey = key;
          show(scheduled, window, payload);
        }
      }
      lastError = "";
    } catch (error) {
      const message = (error as Error).message;
      if (message !== lastError && !destroyed) options.log?.("Interview reminder: " + message);
      lastError = message;
    } finally {
      checking = false;
      if (checkAgain) { checkAgain = false; void check(); }
    }
  };
  ipcMain.handle("interview:reminder:action", async (event, input) => {
    const popup = [scheduled, preview].find(item => item.window?.webContents === event.sender);
    if (!popup || event.senderFrame !== event.sender.mainFrame) throw new Error("Untrusted reminder sender.");
    const value = z.object({ action: z.enum(["copy", "dismiss", "snooze", "meeting"]), text: z.string().max(1000000).optional() }).strict().parse(input);
    if (!popup.payload) throw new Error("This reminder is no longer active.");
    if (value.action === "copy") { clipboard.writeText(value.text ?? popup.payload.prompt); return; }
    if (value.action === "meeting") {
      await shell.openExternal(meetingLinkTarget(popup.payload.call.meetingUrl)); return;
    }
    if (value.action === "snooze" && popup === preview) return;
    finish(popup, value.action === "snooze");
  });
  const showPreview = async (callId?: string, promptId?: string) => {
    const request = ++previewRequest;
    const payload = await options.payload(callId);
    if (isUntimedInterviewStage(payload.call.stage)) throw new Error("This step has no scheduled time.");
    const window = await ensureWindow(preview);
    if (request !== previewRequest) return;
    const prompt = payload.prompts.find(item => item.id === promptId);
    show(preview, window, prompt ? { ...payload, prompt: prompt.text, promptId: prompt.id } : payload);
  };
  options.register("interview:reminder:preview", input => showPreview(undefined, z.string().uuid().optional().parse(input)));
  options.register("interview:reminder:preview-call", input => showPreview(z.string().uuid().parse(input)));
  const timer = setInterval(() => void check(), 10000);
  timer.unref();
  void check();
  return {
    check,
    destroy: () => { destroyed = true; clearInterval(timer); scheduled.window?.destroy(); preview.window?.destroy(); ipcMain.removeHandler("interview:reminder:action"); },
  };
}
