import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({ app: {}, dialog: {}, shell: {} }));
vi.mock("../../electron/features/capture/register", () => ({
  registerCapture: () => ({
    attach: () => {},
    bridge: { shutdown: () => {}, source: () => undefined },
  }),
}));
vi.mock("../../electron/features/notes/register", () => ({
  registerNotes: () => ({ reload: () => {} }),
}));
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { WorkspaceDatabase } from "../../electron/infrastructure/database";
import { registerWorkspace } from "../../electron/features/recordings/register";
import { settingsSchema } from "../../shared/schema";
import type { Recording } from "../../shared/workspace";

for (const enabled of [false, true])
  it(`recording live captions ${enabled ? "enabled" : "disabled"} controls backend startup even with a stale capture request`, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "recording-captions-"));
    const db = new WorkspaceDatabase(root),
      handlers = new Map<string, Function>();
    const settings = settingsSchema.parse({
      recordingDirectory: root,
      recordingLiveCaptions: enabled,
    });
    const request = vi.fn(async () => ({ provider: "test-live" }));
    const service = registerWorkspace(
      (name, callback) => handlers.set(name, callback),
      root,
      db,
      { request } as any,
      () => settings,
      () => undefined,
      async () => {},
      { request } as any,
      { request } as any,
    );
    try {
      const recording = await handlers.get("recording:begin")!({
        name: "Test",
        screen: false,
        microphone: true,
        systemAudio: false,
        sourceAudio: false,
        transcribe: true,
        notes: true,
      });
      expect(recording.options.transcribe).toBe(enabled);
      expect(recording.options.notes).toBe(enabled);
      expect(request).toHaveBeenCalledTimes(enabled ? 1 : 0);
      if (enabled)
        expect(request).toHaveBeenCalledWith("liveStart", expect.any(Object));
    } finally {
      service.shutdown();
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

it("preserves written recording chunks and closes live sessions after a renderer crash", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "recording-interrupted-"));
  const db = new WorkspaceDatabase(root), handlers = new Map<string, Function>();
  const settings = settingsSchema.parse({ recordingDirectory: root, recordingLiveCaptions: true });
  const segment = { start: 0, end: 1, text: "Saved caption" };
  const request = vi.fn(async (type: string) => type === "liveFeed" ? { segments: [segment] } : {});
  const service = registerWorkspace(
    (name, callback) => handlers.set(name, callback), root, db,
    { request } as any, () => settings, () => undefined, async () => {},
    { request } as any, { request } as any,
  );
  try {
    const recording = await handlers.get("recording:begin")!({
      name: "Interrupted recording", screen: false, microphone: true,
      systemAudio: false, transcribe: true, notes: false, format: "webm",
    });
    handlers.get("recording:append")!(recording.id, Uint8Array.of(1, 2, 3));
    await handlers.get("recording:live")!(recording.id, Float32Array.of(0.1));

    expect(service.recoverInterruptedRecordings()).toBe(1);
    expect(service.recoverInterruptedRecordings()).toBe(0);
    expect(service.activeCount()).toBe(0);
    expect(db.list<Recording>("recordings")[0]).toMatchObject({
      id: recording.id, path: recording.path, status: "interrupted",
      endedAt: expect.any(Number), segments: [segment],
    });
    expect([...fs.readFileSync(recording.path)]).toEqual([1, 2, 3]);
    expect(request).toHaveBeenCalledWith("liveAbort", { sessionId: recording.id });
    expect((await handlers.get("recording:finish")!(recording.id)).status).toBe("interrupted");
  } finally {
    service.shutdown();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
