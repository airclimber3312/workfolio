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
