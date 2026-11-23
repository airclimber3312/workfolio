import { BrowserWindow, clipboard, ipcMain, screen, shell } from "electron";
import path from "node:path";
import { z } from "zod";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { callReminderDue, callReminderKey, type CallReminderPayload, type CallReminderReceipt, type CallReminderSnapshot } from "../../../shared/careerCallReminders";
import { interviewReminderHTML } from "./reminderView";
import { meetingLinkTarget } from "../../../shared/careerMeetingLink";

const receiptSchema = z.record(z.object({ shownAt: z.number(), snoozeUntil: z.number().optional(), dismissed: z.boolean().optional() }));
type VisibleReminder = { payload: CallReminderPayload; key?: string; preview: boolean };

export function createInterviewReminders(options: {
  db: WorkspaceDatabase; main: () => BrowserWindow | undefined; paused: () => boolean;
  snapshot: () => Promise<CallReminderSnapshot>; payload: (id?: string) => Promise<CallReminderPayload>;
  register: (name: string, callback: (...args: any[]) => any) => void; log?: (message: string) => void;
}) {
  let popup: BrowserWindow | undefined, ready: Promise<void> | undefined, current: VisibleReminder | undefined;
  let checking = false, checkAgain = false, destroyed = false, lastError = "";
  const readReceipts = () => receiptSchema.parse(JSON.parse(String(options.db.connection.prepare("SELECT data FROM career_settings WHERE key='call-reminder-deliveries'").get()?.data || "{}")));
  const putReceipt = (key: string, receipt: CallReminderReceipt) => options.db.transaction(() => {
    const entries = Object.entries({ ...readReceipts(), [key]: receipt }).sort((a, b) => b[1].shownAt - a[1].shownAt).slice(0, 10000);
    options.db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-reminder-deliveries',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(JSON.stringify(Object.fromEntries(entries)));
  });
  const ensureWindow = async () => {
    if (!popup || popup.isDestroyed()) {
      const main = options.main();
      const area = main && !main.isDestroyed() ? screen.getDisplayMatching(main.getBounds()).workArea : screen.getPrimaryDisplay().workArea;
      const width = Math.min(440, area.width - 24), height = Math.min(620, area.height - 32);
      const created = new BrowserWindow({
        title: "Workfolio interview reminder", width, height, x: area.x + area.width - width - 16, y: area.y + area.height - height - 16,
        frame: false, resizable: false, minimizable: false, maximizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
        transparent: true, backgroundColor: "#00000000", hasShadow: true,
        webPreferences: { preload: path.join(__dirname, "reminderPreload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
      });
      popup = created;
      created.setAlwaysOnTop(true, "screen-saver");
      created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      created.webContents.on("will-navigate", event => event.preventDefault());
      created.on("close", event => { if (!destroyed) { event.preventDefault(); void finish(false).catch(error => options.log?.("Interview reminder: " + error.message)); } });
      created.on("closed", () => { if (popup === created) { popup = undefined; ready = undefined; current = undefined; } });
      ready = created.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(interviewReminderHTML));
    }
    await ready;
    if (destroyed || !popup || popup.isDestroyed()) throw new Error("The interview reminder window is closed.");
    return popup;
  };
  const show = async (item: VisibleReminder) => {
    const window = await ensureWindow();
    current = item;
    window.setTitle("Interview reminder · " + item.payload.call.company);
    window.webContents.send("interview:reminder:data", { ...item.payload, preview: item.preview });
    window.setAlwaysOnTop(true, "screen-saver");
    window.showInactive();
    if (item.key) putReceipt(item.key, { shownAt: Date.now() });
  };
  const finish = async (snooze: boolean) => {
    if (options.paused()) throw new Error("Wait for workspace backup or restore to finish.");
    const previous = current;
    if (previous?.key) putReceipt(previous.key, { shownAt: Date.now(), ...(snooze ? { snoozeUntil: Date.now() + 5 * 60000 } : { dismissed: true }) });
    current = undefined; popup?.hide();
    void check();
  };
  const check = async () => {
    if (destroyed || options.paused() || current?.preview) return;
    if (checking) { checkAgain = true; return; }
    checking = true;
    try {
      const snapshot = await options.snapshot();
      if (destroyed || options.paused()) return;
      if (current && (!snapshot.settings.enabled || !snapshot.calls.some(call => call.id === current?.payload.call.id && ["Scheduled", "Awaiting feedback"].includes(call.outcome) && call.reminderMinutes !== null && callReminderKey(call, snapshot.settings) === current.key && Date.parse(call.startsAt) + call.duration * 60000 > Date.now()))) {
        current = undefined; popup?.hide();
      }
      if (current || !snapshot.settings.enabled) return;
      const receipts = readReceipts(), now = Date.now();
      const due = snapshot.calls.filter(call => callReminderDue(call, snapshot.settings, now, receipts[callReminderKey(call, snapshot.settings)])).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
      if (due[0]) {
        await ensureWindow();
        const payload = await options.payload(due[0].id);
        const key = callReminderKey(payload.call, snapshot.settings);
        if (!destroyed && !options.paused() && !current && payload.call.startsAt === due[0].startsAt &&
            callReminderDue(payload.call, snapshot.settings, Date.now(), receipts[key]))
          await show({ payload, key, preview: false });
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
    if (!popup || event.sender !== popup.webContents || event.senderFrame !== popup.webContents.mainFrame) throw new Error("Untrusted reminder sender.");
    const value = z.object({ action: z.enum(["copy", "dismiss", "snooze", "meeting"]), text: z.string().max(1000000).optional() }).strict().parse(input);
    if (!current) throw new Error("This reminder is no longer active.");
    if (value.action === "copy") { clipboard.writeText(value.text ?? current.payload.prompt); return; }
    if (value.action === "meeting") {
      await shell.openExternal(meetingLinkTarget(current.payload.call.meetingUrl)); return;
    }
    if (value.action === "snooze" && current.preview) return;
    await finish(value.action === "snooze");
  });
  options.register("interview:reminder:preview", async input => {
    const id = z.string().uuid().optional().parse(input);
    const payload = await options.payload();
    const prompt = id ? payload.prompts.find(prompt => prompt.id === id) : undefined;
    await show({ payload: prompt ? { ...payload, prompt: prompt.text, promptId: prompt.id } : payload, preview: true });
  });
  const timer = setInterval(() => void check(), 10000);
  timer.unref();
  void check();
  return {
    check,
    destroy: () => { destroyed = true; clearInterval(timer); current = undefined; popup?.destroy(); popup = undefined; ipcMain.removeHandler("interview:reminder:action"); },
  };
}
